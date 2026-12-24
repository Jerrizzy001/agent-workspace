import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Archive,
  ArrowRight,
  Ellipsis,
  GitBranch,
  GitFork,
  History,
  ImagePlus,
  Link2,
  LoaderCircle,
  Pencil,
  Play,
  Sparkles,
  Square,
  Zap,
} from "lucide-react";
import {
  AssistNameDialog,
  assistAvailable,
  loadAssistProvider,
  openAssistSettings,
} from "./assist";
import type { Project, Session } from "../shared/contracts";
import { TerminalView } from "./TerminalView";
import { providerName, sessionLocation, sessionState } from "./sessions";
import { StatusBadge } from "./ui";
import { DictationToolbar } from "./DictationControl";
import { dictationAvailable, isDictationShortcut } from "./dictation";
import { AgentControlButton } from "./AgentControl";
import { profileLabel, profilesAvailable, useProfiles } from "./ProfilesPanel";
import { TranscriptLinksPanel } from "./TranscriptLinksPanel";
import { createId } from "./id";
import { endSession } from "./session-actions";

/** One session: identity, state and controls above its terminal. */
export function SessionView({
  session,
  focusRequest = 0,
  project,
  title,
  onResume,
  onRestart,
  onEnded,
  report,
  sessions = [],
  titleOf,
  onOpen,
  handoffDraft,
  clearHandoff,
  host,
  branch: gitBranch = "",
  terminalShown = true,
  before,
  tabs,
  notice,
  busy = false,
  next = "",
  onNext,
  onFolder,
  onAskForChanges,
  onArchive,
}: {
  /** Label of the SSH host it runs on. */
  host?: string;
  /** Git branch of the folder or worktree it works in. */
  branch?: string;
  /** False while another tab covers the terminal, which stays connected. */
  terminalShown?: boolean;
  /** Controls before the title, and the page's tabs below it. */
  before?: ReactNode;
  tabs?: ReactNode;
  notice?: ReactNode;
  busy?: boolean;
  /** Title of another session that is waiting for the owner. */
  next?: string;
  onNext?: () => void;
  onFolder?: () => void;
  /** While reviewing: go back to the agent to say what to change. */
  onAskForChanges?: () => void;
  onArchive?: (session: Session, hidden: boolean) => void;
  session: Session;
  /** Raised when the owner explicitly opens this session. */
  focusRequest?: number;
  project?: Project;
  title: string;
  onResume: (session: Session) => void;
  onRestart: (session: Session) => void;
  onEnded: (session: Session) => void;
  report: (error: unknown) => void;
  /** All sessions, for branch lineage and link recipients (desktop). */
  sessions?: Session[];
  titleOf?: (session: Session) => string;
  /** Shows another session, for example a new branch. */
  onOpen?: (session: Session, draft?: string) => void;
  handoffDraft?: string;
  clearHandoff?: () => void;
}) {
  const profiles = useProfiles();
  const [linksOpen, setLinksOpen] = useState(false);
  const [branching, setBranching] = useState(false);
  // Branches and transcript links are desktop-owner features on this computer.
  const ownerLocal = profilesAvailable() && !session.hostId;
  const claudeIdle =
    session.status === "exited" ||
    (session.status === "running" &&
      !!session.activityTracking &&
      (session.activity === "done" ||
        session.activity === "error" ||
        !session.activity));
  const canBranch =
    ownerLocal &&
    session.provider === "claude" &&
    !!session.conversationId &&
    !session.profileSetup;
  const branch = async () => {
    if (branching) return;
    setBranching(true);
    try {
      const result = await window.workspace.invoke<{ session: Session }>(
        "conversation.fork",
        {
          sessionId: session.id,
          generation: session.generation,
          idempotencyKey: createId(),
        },
      );
      onOpen?.(result.session);
    } catch (error) {
      report(error);
    } finally {
      setBranching(false);
    }
  };
  const parent = session.forkedFrom
    ? sessions.find((s) => s.id === session.forkedFrom!.sessionId)
    : undefined;
  const profileName = profileLabel(session.profileId, profiles);
  const [viewerId, setViewerId] = useState<string | null>(null);
  const [handoffPaste, setHandoffPaste] = useState<{
    request: number;
    text: string;
  }>();
  const [imagePasteRequest, setImagePasteRequest] = useState(0);
  const [dictationToggle, setDictationToggle] = useState(0);
  // The shortcut also works while focus is outside the terminal (a focused
  // terminal handles it itself).
  useEffect(() => {
    if (!dictationAvailable() || session.status !== "running") return;
    const onKey = (event: KeyboardEvent) => {
      if (!isDictationShortcut(event) || event.repeat || event.defaultPrevented)
        return;
      const target = event.target as Element | null;
      if (
        target?.closest?.(
          '.xterm, input, textarea, [contenteditable], [role="dialog"], [inert]',
        )
      )
        return;
      event.preventDefault();
      setDictationToggle((value) => value + 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [session.status]);
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  /** False once Escape or "Suggest name" gave up the typed name. */
  const renamingRef = useRef(false);
  const startRename = () => {
    renamingRef.current = true;
    setDraft(session.title || title);
    setRenaming(true);
  };
  const rename = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await window.workspace.invoke("session.rename", {
        ...identity,
        title: draft,
        titleRevision: session.titleRevision ?? 0,
      });
      renamingRef.current = false;
      setRenaming(false);
    } catch (error) {
      report(error);
    } finally {
      setSaving(false);
    }
  };
  const [naming, setNaming] = useState(false);
  const suggestName = async () => {
    renamingRef.current = false;
    setRenaming(false);
    const provider = await loadAssistProvider().catch(() => "");
    if (provider) setNaming(true);
    else
      openAssistSettings(
        "AI suggestions are off. Choose a provider to suggest session names; nothing is sent until you preview and click Generate.",
      );
  };
  const state = sessionState(session);
  const more = useRef<HTMLDetailsElement>(null);
  // The menu's items stay mounted (some own a dialog); clicking elsewhere,
  // choosing one or Escape folds it away.
  useEffect(() => {
    const fold = (event: MouseEvent) => {
      const menu = more.current;
      if (!menu?.open) return;
      const target = event.target as Element;
      if (menu.contains(target) && !target.closest(".session-more-menu button"))
        return;
      menu.open = false;
    };
    const key = (event: KeyboardEvent) => {
      const menu = more.current;
      if (event.key !== "Escape" || !menu?.open) return;
      menu.open = false;
      menu.querySelector("summary")?.focus();
    };
    window.addEventListener("click", fold);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("click", fold);
      window.removeEventListener("keydown", key);
    };
  }, []);
  const identity = {
    sessionId: session.id,
    generation: session.generation,
  };
  const name = providerName(session.provider);
  const end = (viewer: string | null) => endSession(session, viewer);
  // A CLI that failed at startup has nothing to resume; offer a fresh start instead.
  const resumable =
    session.status === "exited" &&
    !session.exitCode &&
    ["claude", "codex"].includes(session.provider) &&
    !!session.conversationId;
  const location = sessionLocation(session, project);
  const canConnect = ownerLocal && !!titleOf;
  return (
    <section
      className={
        "session-view tone-" + state.tone + (terminalShown ? "" : " covered")
      }
      aria-label={`${name} session`}
      inert={busy}
      aria-busy={busy}
    >
      <header className="page-head">
        <div className="page-row">
          {before}
          <div className="page-identity session-identity">
            {renaming ? (
              <span className="session-rename-row">
                <input
                  className="session-rename"
                  aria-label="Session name"
                  autoFocus
                  maxLength={80}
                  value={draft}
                  disabled={saving}
                  placeholder={name}
                  onChange={(event) => setDraft(event.target.value)}
                  onFocus={(event) => event.target.select()}
                  // Leaving the field keeps the new name, as in the sidebar.
                  onBlur={() => {
                    if (saving || !renamingRef.current) return;
                    if (draft.trim() === (session.title || title))
                      setRenaming(false);
                    else void rename();
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      void rename();
                    } else if (event.key === "Escape") {
                      event.preventDefault();
                      renamingRef.current = false;
                      setRenaming(false);
                    }
                  }}
                />
                {assistAvailable() ? (
                  <button
                    className="button ghost small"
                    title="Suggest a name with AI from context you choose"
                    // Keep focus in the field until the click opens the dialog.
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => void suggestName()}
                  >
                    <Sparkles size={12} />
                    Suggest name
                  </button>
                ) : null}
              </span>
            ) : (
              <h1>
                <span
                  className="session-title"
                  title="Double-click to rename"
                  onDoubleClick={startRename}
                >
                  {title}
                </span>
                <button
                  className="icon-button session-rename-button"
                  aria-label="Rename session"
                  title="Rename session (empty restores the default name)"
                  onClick={startRename}
                >
                  <Pencil size={12} />
                </button>
              </h1>
            )}
            <p className="page-meta session-meta">
              <StatusBadge session={session} />
              <span title={session.cwd}>
                {onFolder ? (
                  <button
                    className="text-button"
                    title={`Open ${project?.name || "folder"}`}
                    onClick={onFolder}
                  >
                    {project?.name || session.cwd}
                  </button>
                ) : (
                  project?.name || session.cwd
                )}
                {location === "/" ? "" : "/" + location}
              </span>
              {host ? <span>on {host}</span> : null}
              {gitBranch ? (
                <span className="page-branch">
                  <GitBranch size={13} />
                  {gitBranch}
                </span>
              ) : null}
              <span>
                {name}
                {session.model ? ` ${session.model}` : ""}
              </span>
              {session.resumedFrom ? <span>Resumed</span> : null}
              {session.provider === "claude" &&
              ownerLocal &&
              (profileName || session.profileSetup || profiles.profiles.length) ? (
                <span
                  className="profile-chip"
                  title={
                    profileName
                      ? `Claude profile: ${profileName}`
                      : "Your usual Claude sign-in"
                  }
                >
                  {session.profileSetup ? "Sign-in, " : ""}
                  {profileName ?? "Default sign-in"}
                </span>
              ) : null}
              {session.forkedFrom ? (
                <span
                  className={
                    "profile-chip lineage-chip" +
                    (session.conversationState === "unknown" ? " unknown" : "")
                  }
                  title={
                    `Branch of ${parent && titleOf ? titleOf(parent) : "an earlier session"}. ` +
                    (session.conversationState === "unknown"
                      ? "Claude did not report this branch's conversation, so it is unknown. It cannot be resumed or branched."
                      : session.conversationState === "pending"
                        ? "Waiting for Claude to report this branch's conversation."
                        : "A separate conversation copied from the original; the original is unchanged.")
                  }
                >
                  <GitFork size={10} aria-hidden="true" />
                  Branch
                  {session.conversationState === "unknown"
                    ? ", unknown"
                    : session.conversationState === "pending"
                      ? "…"
                      : ""}
                </span>
              ) : null}
            </p>
          </div>
        <div className="session-actions">
          {onAskForChanges &&
          session.status === "running" &&
          session.provider !== "shell" ? (
            <button className="button" onClick={onAskForChanges}>
              Ask for changes
            </button>
          ) : null}
          {session.status === "running" && terminalShown ? (
              <button
                className="button"
                title="Send Ctrl+C to the running program"
                disabled={!viewerId}
                onClick={() =>
                  void window.workspace
                    .invoke("session.input", {
                      ...identity,
                      viewerId,
                      data: "\u0003",
                    })
                    .catch(report)
                }
              >
                <Zap size={13} />
                <span className="action-label">Interrupt</span>
              </button>
          ) : null}
          {session.status === "exited" ? (
            <>
              {resumable ? (
                <button
                  className="button"
                  onClick={() => onResume(session)}
                  title={
                    session.provider === "claude"
                      ? "Continue this Claude conversation in a new session"
                      : "Continue this Codex conversation in a new session"
                  }
                >
                  <History size={13} />
                  {session.provider === "claude"
                    ? "Resume conversation"
                    : "Resume…"}
                </button>
              ) : null}
              <button
                className="button primary"
                onClick={() => onRestart(session)}
              >
                <Play size={12} />
                New {name} here
              </button>
              {onArchive ? (
                <button
                  className="button"
                  title={
                    session.canvasHidden
                      ? "Put it back in the inbox's Ended list"
                      : "Take it out of the inbox; its history is kept"
                  }
                  onClick={() => onArchive(session, !session.canvasHidden)}
                >
                  <Archive size={14} />
                  <span className="action-label">
                    {session.canvasHidden ? "Restore" : "Archive"}
                  </span>
                </button>
              ) : null}
            </>
          ) : null}
          {canConnect || session.status === "running" || canBranch ? (
            <details className="session-more" ref={more}>
              <summary aria-label="More actions" title="More actions">
                <Ellipsis size={17} aria-hidden="true" />
              </summary>
              <div className="session-more-menu">
                {canConnect ? (
                  <button
                    className="button ghost small"
                    title="Share a reviewed copy of a Claude conversation with another session, or revoke links"
                    onClick={() => setLinksOpen(true)}
                  >
                    <Link2 size={14} />
                    Connect agents
                  </button>
                ) : null}
                {canBranch ? (
                  <button
                    className="button ghost small"
                    disabled={!claudeIdle || branching}
                    title={
                      claudeIdle
                        ? "Branch: a new session continuing a copy of this conversation (same profile and folder). This one is not changed."
                        : "Branch when Claude has finished its turn"
                    }
                    onClick={() => void branch()}
                  >
                    {branching ? (
                      <LoaderCircle size={13} className="spin" />
                    ) : (
                      <GitFork size={13} />
                    )}
                    Branch
                  </button>
                ) : null}
                {ownerLocal ? (
                  <AgentControlButton session={session} report={report} />
                ) : null}
                {ownerLocal &&
                session.activityTracking &&
                (session.activity === "running" ||
                  session.activity === "stale") ? (
                  <button
                    className="button ghost small"
                    onClick={() => {
                      if (
                        confirm(
                          `Is ${name} back at its prompt and no longer working? Only confirm after inspecting the terminal. This marks the turn idle; it does not interrupt a running request.`,
                        )
                      )
                        void window.workspace
                          .invoke("session.confirmIdle", {
                            sessionId: session.id,
                            generation: session.generation,
                          })
                          .catch(report);
                    }}
                  >
                    Mark turn idle…
                  </button>
                ) : null}
                {session.status === "running" ? (
              <button
                className="button danger small"
                title="End this session"
                onClick={() => {
                  if (
                    confirm(
                      `End this ${name} session? Its process stops and its final screen is saved. The folder and files are unchanged.`,
                    )
                  ) {
                    onEnded(session);
                    void end(viewerId).catch(report);
                  }
                }}
              >
                <Square size={11} />
                <span className="action-label">End session</span>
              </button>
                ) : null}
              </div>
            </details>
          ) : null}
        </div>
        </div>
        {tabs}
      </header>
      {notice}
      <div className="session-body">
      {session.activity === "error" ? (
        <span role="status" className="session-recovery">
          Turn failed. Read the error below, then retry or use /model to choose
          an available model. Billing is unchanged.
        </span>
      ) : null}
      {session.status === "exited" ? (
        <div className="session-ended" role="status">
          {session.exitCode && session.exitCode !== 0
            ? `${name} exited with status ${session.exitCode}.`
            : `This ${name} session has ended.`}{" "}
          {session.transcript
            ? "Its last screen is below — check it for an error message (for example a sign-in or model problem)."
            : "No final screen was saved for it."}
        </div>
      ) : null}
      {handoffDraft ? (
        <section
          className="handoff-draft"
          aria-label="Shared context instructions"
        >
          <strong>Ready to read the shared snapshot</strong>
          <p>
            Insert these instructions into this session. Nothing is submitted
            until you press Enter.
          </p>
          <pre>{handoffDraft}</pre>
          <button
            className="button primary small"
            disabled={!viewerId || session.status !== "running"}
            onClick={() =>
              setHandoffPaste((p) => ({
                request: (p?.request ?? 0) + 1,
                text: handoffDraft,
              }))
            }
          >
            Insert instructions
          </button>
          <button className="button small" onClick={clearHandoff}>
            Dismiss
          </button>
        </section>
      ) : null}
      {linksOpen ? (
        <TranscriptLinksPanel
          session={session}
          sessions={sessions}
          titleOf={titleOf ?? (() => title)}
          onClose={() => setLinksOpen(false)}
          onOpenSession={onOpen}
        />
      ) : null}
      {naming ? (
        <AssistNameDialog
          session={session}
          onClose={() => setNaming(false)}
          report={report}
        />
      ) : null}
      <div className="session-terminal">
        <TerminalView
          key={session.id}
          session={session}
          label={title}
          focusRequest={focusRequest}
          onViewer={setViewerId}
          endedNotice={false}
          imagePasteRequest={imagePasteRequest}
          handoffPaste={handoffPaste}
          onHandoffInserted={clearHandoff}
          dictationToggle={dictationToggle}
        />
      </div>
      {session.status === "running" || (next && onNext) ? (
        <footer className="session-foot">
          {dictationAvailable() && session.status === "running" ? (
            <DictationToolbar
              viewerId={viewerId}
              onToggle={() => setDictationToggle((value) => value + 1)}
            />
          ) : (
            <span className="page-spacer" />
          )}
          {session.status === "running" ? (
            <>
              {/* Pasted images stay on this computer. */}
              {window.workspace.clipboardImage && !session.hostId ? (
                <button
                  className="button"
                  title="Save the clipboard image privately and type its path (no Enter)"
                  disabled={!viewerId}
                  onClick={() => setImagePasteRequest((value) => value + 1)}
                >
                  <ImagePlus size={13} />
                  <span className="action-label">Paste image</span>
                </button>
              ) : null}
            </>
          ) : null}
          {next && onNext ? (
            <button
              className="button primary next-waiting"
              title={`${next} is waiting for you`}
              onClick={onNext}
            >
              <span>Next: {next}</span>
              <ArrowRight size={15} />
            </button>
          ) : null}
        </footer>
      ) : null}
      </div>
    </section>
  );
}
