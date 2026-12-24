import { lazy, Suspense, useEffect, useRef, useState } from "react";
import {
  File,
  Folder,
  RefreshCw,
  Save,
  GitCommitHorizontal,
  Check,
  Minus,
  PanelRightClose,
  Maximize2,
  Minimize2,
  Sparkles,
} from "lucide-react";
import {
  AssistCommitDialog,
  assistAvailable,
  loadAssistProvider,
  openAssistSettings,
  useAssist,
} from "./assist";
import type {
  FileContent,
  FileEntry,
  GitStatus,
  Project,
  Worktree,
} from "../shared/contracts";
import { isRemoteBrowser } from "./remote";
const Editor = lazy(() => import("./editor"));

export interface ReviewSummary {
  branch: string;
  changes: number;
  available: boolean;
  message?: string;
}
type Props = {
  collapsed?: boolean;
  onCollapse?: () => void;
  project: Project;
  worktreePath?: string;
  report: (e: unknown) => void;
  onDirtyChange?: (dirty: boolean) => void;
  refreshRevision?: number;
  /** When provided, the caller remembers the Files location. */
  directory?: string;
  onDirectoryChange?: (directory: string) => void;
  /** Where new sessions open; browsing here never changes it by itself. */
  launchDirectory?: string;
  onLaunchDirectory?: (directory: string) => void;
  /** Changes when a session in this folder finishes a turn or ends. */
  activity?: string;
  onSummary?: (summary: ReviewSummary) => void;
  onOpenWorktree?: (
    tree: Worktree,
    provider?: "claude" | "codex" | "shell",
  ) => void;
};
/** Keeps the old object when nothing changed, so a quiet read redraws nothing. */
const unchanged = <T,>(current: T, next: T) =>
  JSON.stringify(current) === JSON.stringify(next) ? current : next;
/** Explains why Git review is unavailable for a folder, and what would enable it. */
function gitProblem(reason: unknown) {
  const text = String(reason instanceof Error ? reason.message : reason);
  if (/not a git repository/i.test(text))
    return "This folder isn't a Git repository. Files and terminals work normally; run git init in a Shell here to review changes.";
  if (/repository root/i.test(text))
    return "This folder is inside a Git repository but isn't its root. Open the repository's top folder to review its changes.";
  if (/ENOENT|spawn git/i.test(text))
    return "Git isn't installed on this host. Files and terminals still work.";
  return "Git review is unavailable for this folder: " + text;
}
export function ReviewPanel({
  collapsed = false,
  onCollapse,
  project,
  worktreePath,
  report,
  onDirtyChange,
  refreshRevision = 0,
  directory: controlledDirectory,
  onDirectoryChange,
  launchDirectory = "",
  onLaunchDirectory,
  activity = "",
  onSummary,
  onOpenWorktree,
}: Props) {
  const request = useRef(0);
  const refreshTicket = useRef(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [tab, setTab] = useState<"changes" | "files" | "worktrees">("files");
  const [status, setStatus] = useState<GitStatus>({ branch: "", files: [] });
  const [files, setFiles] = useState<FileEntry[]>([]);
  const [ownDirectory, setOwnDirectory] = useState("");
  const controlled = controlledDirectory !== undefined && !!onDirectoryChange;
  const directory = controlled ? controlledDirectory : ownDirectory;
  const setDirectory = (value: string) =>
    controlled ? onDirectoryChange!(value) : setOwnDirectory(value);
  const summary = useRef(onSummary);
  summary.current = onSummary;
  const [selected, setSelected] = useState<FileContent | null>(null);
  const [content, setContent] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [diff, setDiff] = useState("");
  /** What the open diff shows, to read it again when files change. */
  const [diffOf, setDiffOf] = useState({ path: "", staged: false });
  const diffRef = useRef({ path: "", staged: false, text: "" });
  diffRef.current = { ...diffOf, text: diff };
  /** A new editor per opened or reloaded file, never per save. */
  const [opened, setOpened] = useState(0);
  const [message, setMessage] = useState("");
  const [worktrees, setWorktrees] = useState<Worktree[]>([]);
  const [branch, setBranch] = useState("");
  const [treeLocation, setTreeLocation] = useState("");
  const [removingTree, setRemovingTree] = useState("");
  const scope = { projectId: project.id, worktreePath };
  // AI draft: the staged fingerprint it was generated from, to flag staleness.
  const assist = useAssist();
  const [suggesting, setSuggesting] = useState(false);
  const [draftSource, setDraftSource] = useState<string | null>(null);
  const [draftStale, setDraftStale] = useState(false);
  const draftRef = useRef<string | null>(null);
  draftRef.current = draftSource;
  async function checkDraft() {
    const source = draftRef.current;
    if (!source || !window.workspace.assist) return;
    try {
      const { stagedHash } = await window.workspace.assist.stagedHash(scope);
      if (draftRef.current === source) setDraftStale(stagedHash !== source);
    } catch {
      if (draftRef.current === source) setDraftStale(true);
    }
  }
  async function suggestMessage() {
    const provider =
      assist.provider ?? (await loadAssistProvider().catch(() => ""));
    if (!provider)
      openAssistSettings(
        "AI suggestions are off. Choose a provider to draft commit messages; nothing is sent until you preview and click Generate.",
      );
    else setSuggesting(true);
  }
  useEffect(() => {
    onDirtyChange?.(Boolean(selected && content !== selected.content));
  }, [selected, content, onDirtyChange]);
  useEffect(
    () => () => {
      onDirtyChange?.(false);
      request.current++;
      refreshTicket.current++;
    },
    [onDirtyChange],
  );
  const readDiff = async (path: string, staged: boolean) => {
    const value = await window.workspace.invoke<string | { diff: string }>(
      "git.diff",
      { ...scope, path, staged },
    );
    return (
      (typeof value === "string" ? value : value.diff) ||
      "No differences in this selection."
    );
  };
  const reading = useRef(0);
  /** `quiet` keeps what is shown until the new state is known. */
  async function refresh(quiet = false) {
    if (quiet && reading.current) return;
    const ticket = ++refreshTicket.current;
    reading.current++;
    if (!quiet) {
      setLoading(true);
      setLoadError("");
    }
    try {
      const [git, entries, trees] = await Promise.allSettled([
        window.workspace.invoke<GitStatus>("git.status", scope),
        window.workspace.invoke<FileEntry[]>("files.list", {
          ...scope,
          path: directory,
        }),
        window.workspace.invoke<Worktree[]>("worktree.list", scope),
      ]);
      if (ticket !== refreshTicket.current) return;
      // The core is restarting or the host is away: keep the last known state.
      if (quiet && entries.status === "rejected" && git.status === "rejected")
        return;
      if (entries.status === "fulfilled")
        setFiles((current) => unchanged(current, entries.value));
      else {
        setFiles([]);
        // A location that vanished returns the Files view to the folder root.
        if (directory && controlled) setDirectory("");
        else if (!quiet) report(entries.reason);
      }
      if (git.status === "fulfilled") {
        setStatus((current) => unchanged(current, git.value));
        setLoadError("");
        void checkDraft();
        const open = diffRef.current;
        if (quiet && open.text && open.path)
          void readDiff(open.path, open.staged)
            .then((text) => {
              const now = diffRef.current;
              if (now.path === open.path && now.staged === open.staged)
                if (now.text) setDiff(text);
            })
            .catch(() => {});
        summary.current?.({
          branch: git.value.branch,
          changes: git.value.files.length,
          available: true,
        });
      } else {
        const message = gitProblem(git.reason);
        setStatus({ branch: "", files: [] });
        setLoadError(message);
        summary.current?.({
          branch: "",
          changes: 0,
          available: false,
          message,
        });
      }
      const list = trees.status === "fulfilled" ? trees.value : [];
      setWorktrees((current) => unchanged(current, list));
    } catch (e) {
      if (ticket === refreshTicket.current) {
        setLoadError(gitProblem(e));
        report(e);
      }
    } finally {
      reading.current--;
      if (ticket === refreshTicket.current) setLoading(false);
    }
  }
  const quietRefresh = useRef(() => Promise.resolve());
  quietRefresh.current = () => refresh(true);
  useEffect(() => {
    request.current++;
    setSelected(null);
    setDiff("");
    if (!controlled) setOwnDirectory("");
    // The caller remounts this panel per folder; a controlled location is kept.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id, worktreePath]);
  useEffect(() => {
    void refresh();
  }, [project.id, worktreePath, directory, refreshRevision]);
  // Agents and other programs change files: read again when a turn or process
  // ends, when the window comes back, and now and then while it is visible.
  const firstActivity = useRef(true);
  useEffect(() => {
    if (firstActivity.current) firstActivity.current = false;
    else void quietRefresh.current();
  }, [activity]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const slow = collapsed || !!project.hostId || isRemoteBrowser;
    const next = (took: number) => {
      if (stopped) return;
      clearTimeout(timer);
      // A slow repository is read less often: at most a twentieth of the time.
      timer = setTimeout(read, Math.max(slow ? 15_000 : 4_000, took * 20));
    };
    const read = async () => {
      const start = performance.now();
      if (!document.hidden) await quietRefresh.current();
      next(performance.now() - start);
    };
    const back = () => {
      if (!document.hidden) void read();
    };
    next(0);
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    return () => {
      stopped = true;
      clearTimeout(timer);
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", back);
    };
  }, [collapsed, project.hostId]);
  function canDiscard() {
    return (
      !selected ||
      content === selected.content ||
      confirm("Discard unsaved changes?")
    );
  }
  async function open(entry: FileEntry) {
    if (!canDiscard()) return;
    const ticket = ++request.current;
    if (entry.type === "directory") {
      setDirectory(entry.path);
      return;
    }
    try {
      const file = await window.workspace.invoke<FileContent>("files.read", {
        ...scope,
        path: entry.path,
      });
      if (ticket !== request.current) return;
      setSelected(file);
      setContent(file.content);
      setOpened((n) => n + 1);
      setDiff("");
    } catch (e) {
      report(e);
    }
  }
  async function showDiff(path: string, staged = false, untracked = false) {
    if (!canDiscard()) return;
    const ticket = ++request.current;
    try {
      if (untracked) {
        await open({ name: path, path, type: "file" });
        return;
      }
      const text = await readDiff(path, staged);
      if (ticket !== request.current) return;
      setDiffOf({ path, staged });
      setDiff(text);
      setSelected(null);
    } catch (e) {
      report(e);
    }
  }
  async function stage(path: string, staged: boolean) {
    try {
      await window.workspace.invoke(staged ? "git.unstage" : "git.stage", {
        ...scope,
        paths: [path],
      });
      await refresh();
    } catch (e) {
      report(e);
    }
  }
  async function commit() {
    try {
      if (draftRef.current && window.workspace.assist) {
        const { stagedHash } = await window.workspace.assist.stagedHash(scope);
        if (stagedHash !== draftRef.current) {
          setDraftStale(true);
          if (
            !confirm(
              "The staged changes are different from when the AI draft was made. Commit with this message anyway?",
            )
          )
            return;
        }
      }
      await window.workspace.invoke("git.commit", { ...scope, message });
      setMessage("");
      setDraftSource(null);
      setDraftStale(false);
      await refresh();
    } catch (e) {
      report(e);
    }
  }
  async function save() {
    if (!selected) return;
    try {
      const saved = await window.workspace.invoke<FileContent>("files.write", {
        ...scope,
        path: selected.path,
        content,
        expectedHash: selected.hash,
      });
      setSelected(saved);
      await refresh();
    } catch (e) {
      report(e);
    }
  }
  const stagedCount = status.files.filter(
    (f) => f.index !== " " && f.index !== "?",
  ).length;
  const shownPath = selected?.path || diffOf.path;
  return (
    <aside
      className={"review-panel" + (collapsed ? " panel-collapsed" : "")}
      aria-label="Files and changes"
    >
      <div className="panel-tabs">
        {(["files", "changes", "worktrees"] as const).map((t) => (
          <button
            key={t}
            className={tab === t ? "active" : ""}
            aria-pressed={tab === t}
            aria-label={
              t === "changes" && status.files.length
                ? `Changes, ${status.files.length} changed`
                : undefined
            }
            onClick={() => setTab(t)}
          >
            {t === "files"
              ? "Files"
              : t === "changes"
                ? "Changes"
                : "Worktrees"}
            {t === "changes" && status.files.length ? (
              <span className="tab-count">{status.files.length}</span>
            ) : null}
          </button>
        ))}
        <button
          className="icon-button"
          onClick={() => void refresh()}
          aria-label="Refresh files and git"
        >
          <RefreshCw size={14} />
        </button>
        {onCollapse && !selected && !diff ? (
          <button
            className="icon-button panel-collapse"
            aria-label="Collapse files panel"
            title="Collapse files panel"
            onClick={onCollapse}
          >
            <PanelRightClose size={16} />
          </button>
        ) : null}
      </div>
      <div className="branch-line">
        <span className={"tiny-dot" + (loadError ? " neutral" : "")} />
        {loadError ? "No Git review" : status.branch || "Repository"}
        {loadError ? null : (
          <span className="muted">{status.files.length} changed</span>
        )}
      </div>
      {tab === "changes" ? (
        <>
          <div className="file-list">
            {loading || loadError ? (
              <div className="quiet-empty">
                {loading ? "Reading working tree…" : loadError}
              </div>
            ) : status.files.length === 0 ? (
              <div className="quiet-empty">
                <Check size={20} />
                <p>Working tree is clean</p>
              </div>
            ) : (
              status.files.map((file) => {
                const staged = file.index !== " " && file.index !== "?";
                return (
                  <div className="file-row" key={file.path}>
                    <button
                      onClick={() =>
                        void showDiff(
                          file.path,
                          staged,
                          file.index === "?" || file.working === "?",
                        )
                      }
                    >
                      <span className={"git-code " + (staged ? "staged" : "")}>
                        {staged ? file.index : file.working}
                      </span>
                      <span>{file.path}</span>
                    </button>
                    {staged && file.working !== " " ? (
                      <button
                        className="icon-button"
                        title="View unstaged changes"
                        onClick={() => void showDiff(file.path, false)}
                      >
                        W
                      </button>
                    ) : null}
                    <button
                      className="icon-button"
                      aria-label={(staged ? "Unstage " : "Stage ") + file.path}
                      onClick={() => void stage(file.path, staged)}
                    >
                      {staged ? <Minus size={13} /> : <Check size={13} />}
                    </button>
                  </div>
                );
              })
            )}
          </div>
          <div className="commit-box">
            <textarea
              aria-label="Commit message"
              value={message}
              onChange={(e) => {
                setMessage(e.target.value);
                if (!e.target.value.trim()) {
                  setDraftSource(null);
                  setDraftStale(false);
                }
              }}
              placeholder="Describe these changes…"
            />
            {draftSource ? (
              <p
                className={"assist-draft-note" + (draftStale ? " stale" : "")}
                role="status"
              >
                {draftStale
                  ? "The staged changes are different from when this draft was made. Review it, or suggest again."
                  : "AI draft from the staged changes. Edit it before committing."}
              </p>
            ) : null}
            {assistAvailable() ? (
              <button
                className="button ghost small assist-suggest"
                disabled={!stagedCount}
                title="Preview the staged diff, then generate an editable draft"
                onClick={() => void suggestMessage()}
              >
                <Sparkles size={13} />
                Suggest message
              </button>
            ) : null}
            <button
              className="secondary full"
              disabled={!message.trim() || !stagedCount}
              title={
                stagedCount
                  ? undefined
                  : "Stage a file first: use the check mark beside it"
              }
              onClick={() => void commit()}
            >
              <GitCommitHorizontal size={14} />
              Commit staged changes
            </button>
          </div>
        </>
      ) : null}
      {tab === "files" ? (
        <>
          <div className="directory-line">
            <button
              aria-label="Up one folder"
              onClick={() => {
                if (canDiscard())
                  setDirectory(directory.split("/").slice(0, -1).join("/"));
              }}
              disabled={!directory}
            >
              ↑
            </button>
            <span title={directory || "/"}>
              {project.name}
              {directory ? "/" + directory : ""}
            </span>
          </div>
          {onLaunchDirectory &&
          !worktreePath &&
          directory !== launchDirectory ? (
            <div className="files-hint files-launch">
              <span>
                New sessions open in {launchDirectory || project.name}.
              </span>
              <button
                className="button small"
                onClick={() => onLaunchDirectory(directory)}
              >
                Open them here
              </button>
            </div>
          ) : null}
          <div className="file-list">
            {!loading && !files.length ? (
              <div className="quiet-empty">This folder is empty.</div>
            ) : null}
            {files.map((file) => (
              <button
                className="tree-entry"
                key={file.path}
                onClick={() => void open(file)}
              >
                {file.type === "directory" ? (
                  <Folder size={14} />
                ) : (
                  <File size={14} />
                )}
                <span>{file.name}</span>
              </button>
            ))}
            {files.length >= 2000 ? (
              <p className="files-hint">
                Only the first 2,000 items are shown. Use a Shell here to see
                the rest.
              </p>
            ) : null}
          </div>
        </>
      ) : null}
      {tab === "worktrees" ? (
        <>
          <p className="files-hint">
            Worktrees give each agent an isolated copy of this repository.
            Choose where to open files or start an agent below.
          </p>
          <div className="worktree-list">
            {worktrees.map((tree) => (
              <div className="worktree-card" key={tree.path}>
                <strong>{tree.branch || "Detached HEAD"}</strong>
                <span>{tree.path}</span>
                <code>{tree.head.slice(0, 8)}</code>
                {window.workspace.profiles &&
                !project.hostId &&
                tree.path !== project.path ? (
                  <button
                    className="button ghost small"
                    disabled={!!removingTree}
                    onClick={async () => {
                      if (
                        selected &&
                        content !== selected.content &&
                        worktreePath === tree.path
                      ) {
                        report(
                          new Error(
                            "Save or discard the open file before removing its worktree",
                          ),
                        );
                        return;
                      }
                      if (
                        !confirm(
                          `Remove the clean worktree at ${tree.path}? Its branch is kept. Dirty files and running sessions prevent removal.`,
                        )
                      )
                        return;
                      setRemovingTree(tree.path);
                      try {
                        await window.workspace.invoke("worktree.remove", {
                          projectId: project.id,
                          path: tree.path,
                        });
                        if (worktreePath === tree.path)
                          onOpenWorktree?.({
                            path: project.path,
                            branch: "",
                            head: "",
                          });
                        await refresh();
                      } catch (error) {
                        report(error);
                      } finally {
                        setRemovingTree("");
                      }
                    }}
                  >
                    {removingTree === tree.path
                      ? "Removing…"
                      : "Remove worktree…"}
                  </button>
                ) : null}
                {onOpenWorktree ? (
                  <div className="worktree-actions">
                    <button
                      className="button small"
                      onClick={() => onOpenWorktree(tree)}
                    >
                      Open files here
                    </button>
                    {(["claude", "codex", "shell"] as const).map((p) => (
                      <button
                        className="button small"
                        key={p}
                        onClick={() => onOpenWorktree(tree, p)}
                      >
                        Open{" "}
                        {p === "claude"
                          ? "Claude"
                          : p === "codex"
                            ? "Codex"
                            : "Shell"}{" "}
                        here
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
          <form
            className="commit-box"
            onSubmit={(e) => {
              e.preventDefault();
              void window.workspace
                .invoke("worktree.create", {
                  projectId: project.id,
                  branch,
                  ...(treeLocation.trim() ? { path: treeLocation.trim() } : {}),
                })
                .then(() => {
                  setBranch("");
                  setTreeLocation("");
                  return refresh();
                })
                .catch(report);
            }}
          >
            <label>
              New worktree branch
              <input
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                placeholder="feature/my-change"
                required
              />
            </label>
            {window.workspace.profiles && !project.hostId ? (
              <label>
                Worktree location (optional)
                <input
                  value={treeLocation}
                  onChange={(event) => setTreeLocation(event.target.value)}
                  placeholder={`${project.path}-worktree`}
                />
                <span className="hint">
                  Use an absolute path beside your project, or leave blank for
                  app storage.
                </span>
              </label>
            ) : null}
            <button className="secondary full">Create worktree</button>
          </form>
        </>
      ) : null}
      {suggesting ? (
        <AssistCommitDialog
          scope={scope}
          onClose={() => setSuggesting(false)}
          onDraft={(draft) => {
            if (
              message.trim() &&
              message !== draft.message &&
              !confirm(
                "Replace the commit message you typed with the AI draft?",
              )
            )
              return;
            setMessage(draft.message);
            setDraftSource(draft.stagedHash);
            setDraftStale(false);
            setSuggesting(false);
          }}
        />
      ) : null}
      {selected || diff ? (
        <div
          className={"editor-overlay" + (expanded ? " editor-expanded" : "")}
        >
          <header>
            <span title={shownPath}>
              <span className="editor-file-name">
                {shownPath.split("/").pop()}
              </span>
              {shownPath.includes("/") ? (
                <span className="editor-file-dir">
                  {shownPath.split("/").slice(0, -1).join("/")}
                </span>
              ) : null}
              {!selected ? (
                <small>{diffOf.staged ? " · Staged" : " · Not staged"}</small>
              ) : null}
              {selected ? (
                <small role="status">
                  {content === selected.content ? " · Saved" : " · Unsaved"}
                </small>
              ) : null}
            </span>
            <div>
              {onCollapse ? (
                <button
                  className="icon-button"
                  aria-label="Collapse files panel"
                  title="Collapse files panel"
                  onClick={onCollapse}
                >
                  <PanelRightClose size={16} />
                </button>
              ) : null}
              <button
                className="icon-button"
                onClick={() => setExpanded((v) => !v)}
                aria-label={expanded ? "Restore editor panel" : "Expand editor"}
                title={expanded ? "Restore editor panel" : "Expand editor"}
              >
                {expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
              </button>
              {selected ? (
                <button
                  className="secondary"
                  disabled={content === selected.content}
                  onClick={() => void save()}
                >
                  <Save size={14} />
                  Save
                </button>
              ) : null}
              {selected ? (
                <button
                  className="icon-button"
                  aria-label="Reload file from disk"
                  title="Reload file from disk"
                  onClick={() =>
                    void open({
                      name: selected.path,
                      path: selected.path,
                      type: "file",
                    })
                  }
                >
                  <RefreshCw size={15} />
                </button>
              ) : null}
              <button
                className="icon-button"
                onClick={() => {
                  if (canDiscard()) {
                    request.current++;
                    setSelected(null);
                    setDiff("");
                  }
                }}
                aria-label="Close editor"
              >
                ×
              </button>
            </div>
          </header>
          <Suspense fallback={<p className="muted">Loading editor…</p>}>
            <Editor
              onSave={() => {
                if (selected && content !== selected.content) void save();
              }}
              key={selected ? `${opened}:${selected.path}` : "diff"}
              content={selected ? content : diff}
              path={selected?.path || "changes.diff"}
              readOnly={!selected}
              onChange={setContent}
            />
          </Suspense>
        </div>
      ) : null}
    </aside>
  );
}
