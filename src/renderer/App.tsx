import { WorkspaceDataPanel } from "./WorkspaceDataPanel";
import { createId } from "./id";
import { endSession } from "./session-actions";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ArrowLeft,
  Database,
  Ellipsis,
  GitBranch,
  KeyRound,
  Mic,
  Moon,
  PanelLeft,
  RefreshCw,
  Search,
  Server,
  Smartphone,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import type {
  ExecutionHostView,
  MenuAction,
  PowerStatus,
  Project,
  Provider,
  Session,
  Snapshot,
  Task,
  TaskStatus,
} from "../shared/contracts";
import { ReviewPanel, type ReviewSummary } from "./ReviewPanel";
import { ErrorBoundary } from "./ErrorBoundary";
import { Notes } from "./Notes";
import { ConnectAgents } from "./ConnectAgents";
import { Inbox } from "./Inbox";
import { Tabs, folderTabs, sessionTabs, type Tab } from "./Tabs";
import { RemoteAccessPanel } from "./RemoteAccessPanel";
import { SSHProjectsPanel } from "./SSHProjectsPanel";
import { TeamPanel } from "./TeamPanel";
import { FolderBrowser } from "./FolderBrowser";
import { StartPanel, savedModels, type LaunchChoices } from "./StartPanel";
import { SessionView } from "./SessionView";
import {
  ProfilesPanel,
  profilesAvailable,
  refreshProfiles,
  useProfiles,
} from "./ProfilesPanel";
import { AttemptModal, Board, TaskModal, statusLabel } from "./Board";
import { isRemoteBrowser } from "./remote";
import { DictationNotices, DictationSettings } from "./DictationControl";
import { AssistSettings, assistAvailable, openAssistSettings } from "./assist";
import { dictationAvailable, openDictationSettings } from "./dictation";
import { registerLeaveGuard } from "./leaveWorkspace";
import { mergeSnapshot } from "./snapshot";
import { useMenu } from "./menu";
import { NARROW } from "./layout";
import { paletteMatches } from "./palette-search";
import { FirstRunChecklist, installHints } from "./FirstRunChecklist";
import {
  SettingsGroup,
  SettingsRow,
  hostsState,
  useProfilesState,
  useSettingsStates,
} from "./settings-state";
import {
  capability,
  errorText,
  launchUncertain,
  isOpen,
  orderSessions,
  providerName,
  providers,
  inboxGroup,
  sessionLocation,
  sessionState,
  sessionTime,
  sessionTitle,
} from "./sessions";
import { BrandMark } from "./ui";
import { AppearanceSettings } from "./AppearanceSettings";

const initial: Snapshot = {
  projects: [],
  tasks: [],
  attempts: [],
  sessions: [],
  notes: [],
  layouts: [],
  boardLanes: [],
  capabilities: [],
};
const isMac = /Mac|iPhone|iPad/i.test(
  navigator.platform || navigator.userAgent,
);
const modKey = isMac ? "⌘" : "Ctrl";
function stored(key: string, fallback = "") {
  try {
    return localStorage.getItem("workspace.selection." + key) ?? fallback;
  } catch {
    return fallback;
  }
}
function store(key: string, value: string) {
  try {
    localStorage.setItem("workspace.selection." + key, value);
  } catch {
    /* Selection persistence is optional; credentials are never stored here. */
  }
}
type LaunchDraft = Pick<LaunchChoices, "prompt" | "worktreePath">;
const emptyDraft: LaunchDraft = { prompt: "", worktreePath: "" };
type LaunchProblem = {
  provider: Provider;
  message: string;
  kind: "missing" | "uncertain" | "error";
  retry?: { key: string; payload: Record<string, unknown> };
};
type Toast = {
  id: string;
  sessionId: string;
  title: string;
  detail: string;
  tone: string;
};

export default function App() {
  const [snapshot, setSnapshot] = useState(initial);
  const [core, setCore] = useState("starting");
  const [error, setError] = useState("");
  const [projectId, setProjectId] = useState(() => stored("project"));
  const [sessionId, setSessionId] = useState(() => stored("session"));
  const [taskId, setTaskId] = useState("");
  const [modalTask, setModalTask] = useState<Task | undefined>();
  const [taskColumn, setTaskColumn] = useState<TaskStatus>("backlog");
  /** The open part of the page; a session and a folder offer different ones. */
  const [tab, setTab] = useState<Tab>(() =>
    stored("session") ? "terminal" : "start",
  );
  /** Narrow layouts show the inbox or the page, never both. */
  const [listOpen, setListOpen] = useState(true);
  const [browsing, setBrowsing] = useState(false);
  /** Where new sessions open, and where the Files panel is, per folder. */
  const [targets, setTargets] = useState<Record<string, string>>({});
  const [browsed, setBrowsed] = useState<Record<string, string>>({});
  const [defaults, setDefaults] = useState<
    Pick<LaunchChoices, "models" | "profileId">
  >(() => ({ models: savedModels(), profileId: "" }));
  // A first message and worktree belong to the folder they were entered for;
  // another folder's sessions never receive them.
  const [drafts, setDrafts] = useState<Record<string, LaunchDraft>>({});
  const setDraft = (id: string, patch: Partial<LaunchDraft>) =>
    setDrafts((current) => ({
      ...current,
      [id]: { ...emptyDraft, ...current[id], ...patch },
    }));
  const choices: LaunchChoices = {
    ...defaults,
    ...(drafts[projectId] ?? emptyDraft),
  };
  const profiles = useProfiles();
  const [profilesPanel, setProfilesPanel] = useState(false);
  useEffect(() => {
    if (profilesAvailable()) void refreshProfiles();
  }, [snapshot.sessions.length]);
  const [launching, setLaunching] = useState<Provider | null>(null);
  const [problem, setProblem] = useState<LaunchProblem | null>(null);
  const [git, setGit] = useState<ReviewSummary | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    () => stored("sidebar") === "collapsed",
  );
  const sidebarRestore = useRef<HTMLButtonElement>(null);
  const sidebarCollapse = useRef<HTMLButtonElement>(null);
  const toggleSidebar = (collapsed: boolean) => {
    setSidebarCollapsed(collapsed);
    requestAnimationFrame(() =>
      (collapsed ? sidebarRestore : sidebarCollapse).current?.focus(),
    );
  };
  const [modal, setModal] = useState<
    "task" | "edit-task" | "attempt" | "palette" | null
  >(null);
  const [settingsPanel, setSettingsPanel] = useState(false);
  const [dataPanel, setDataPanel] = useState(false);
  const [handoffDraft, setHandoffDraft] = useState<{
    sessionId: string;
    generation: number;
    text: string;
  } | null>(null);
  const [connecting, setConnecting] = useState(false);
  /** Raised when the first message should take the keyboard. */
  const [startRequest, setStartRequest] = useState(0);
  const [remotePanel, setRemotePanel] = useState(false);
  const [sshPanel, setSSHPanel] = useState(false);
  const [teamPanel, setTeamPanel] = useState(false);
  const [folderMenu, setFolderMenu] = useState(false);
  const folderMenuPanel = useRef<HTMLDivElement>(null);
  useMenu(folderMenuPanel, folderMenu, () => setFolderMenu(false));
  /** Asks the shown terminal to take the keyboard after an explicit open. */
  const [focusRequest, setFocusRequest] = useState({ sessionId: "", count: 0 });
  const focusTerminal = (sessionId: string) =>
    setFocusRequest(({ count }) => ({ sessionId, count: count + 1 }));
  const [backupDismissed, setBackupDismissed] = useState("");
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [reviewOverride, setReviewOverride] = useState<string | null>(null);
  const [reviewRefresh, setReviewRefresh] = useState(0);
  const [editorDirty, setEditorDirty] = useState(false);
  const canNavigate = useCallback(
    () => !editorDirty || confirm("Discard unsaved editor changes?"),
    [editorDirty],
  );
  useEffect(() => registerLeaveGuard(canNavigate), [canNavigate]);
  const report = useCallback((e: unknown) => setError(errorText(e)), []);
  const [power, setPower] = useState<PowerStatus | null>(null);
  const [powerBusy, setPowerBusy] = useState(false);
  useEffect(() => {
    const api = window.workspace.power;
    if (!api || isRemoteBrowser) return;
    let live = true;
    const off = api.onStatus((status) => setPower(status));
    void api
      .status()
      .then((status) => live && setPower(status))
      .catch(() => {});
    return () => {
      live = false;
      off();
    };
  }, []);
  const togglePower = async (enabled: boolean) => {
    if (!window.workspace.power) return;
    setPowerBusy(true);
    try {
      setPower(await window.workspace.power.setEnabled(enabled));
    } catch (e) {
      report(e);
    } finally {
      setPowerBusy(false);
    }
  };
  const reload = useCallback(
    () =>
      window.workspace
        .invoke<Snapshot>("snapshot")
        .then((value) => {
          setSnapshot((current) => mergeSnapshot(current, value));
          setCore("ready");
        })
        .catch(report),
    [report],
  );
  useEffect(() => {
    void reload();
    return window.workspace.subscribe((event) => {
      if (event.type === "snapshot")
        setSnapshot((current) => mergeSnapshot(current, event.snapshot));
      if (event.type === "core.status") {
        setCore(event.status);
        if (event.message) setError(event.message);
        if (event.status === "ready") {
          setError((current) =>
            current.startsWith("Connection lost.") ? "" : current,
          );
          void reload();
        }
      }
    });
  }, [reload]);

  const projects = snapshot.projects.filter((p) => !p.hidden);
  useEffect(() => {
    if (!projects.length || projects.some((p) => p.id === projectId)) return;
    setProjectId(projects[0]!.id);
  }, [projects, projectId]);
  useEffect(() => store("project", projectId), [projectId]);
  useEffect(() => store("session", sessionId), [sessionId]);
  useEffect(
    () => store("sidebar", sidebarCollapsed ? "collapsed" : "open"),
    [sidebarCollapsed],
  );

  const project = projects.find((p) => p.id === projectId);
  const hosts = snapshot.hosts || [];
  const hostOf = (p?: Project) =>
    p?.hostId ? hosts.find((h) => h.id === p.hostId) : undefined;
  // An SSH folder's tools are the ones its host reported, never this computer's.
  const projectHost = hostOf(project);
  const projectCapabilities = project?.hostId
    ? projectHost?.capabilities || []
    : snapshot.capabilities;
  const session = snapshot.sessions.find(
    (s) => s.id === sessionId && s.projectId === projectId,
  );
  const target = targets[projectId] || "";
  const folderSessions = useMemo(
    () =>
      orderSessions(snapshot.sessions.filter((s) => s.projectId === projectId)),
    [snapshot.sessions, projectId],
  );
  const tasks = snapshot.tasks.filter((t) => t.projectId === projectId);
  const attempts = snapshot.attempts.filter((a) => a.projectId === projectId);
  const attempt = session?.attemptId
    ? snapshot.attempts.find((a) => a.id === session.attemptId)
    : undefined;
  // Files follow a task attempt's isolated worktree when one is selected.
  const reviewTree =
    reviewOverride !== null
      ? reviewOverride || undefined
      : session?.worktreePath ||
        (attempt && project && attempt.worktreePath !== project.path
          ? attempt.worktreePath
          : undefined);
  // Changes when any of this folder's sessions ends a turn or a process, so
  // Changes can be read again without asking.
  const folderActivity = folderSessions
    .map((s) => `${s.id}:${s.status}:${s.activity ?? ""}`)
    .join();
  const allSessions = useMemo(
    () => orderSessions(snapshot.sessions),
    [snapshot.sessions],
  );
  // Whoever has waited longest is next.
  const needsYou = allSessions
    .filter((s) => isOpen(s) && inboxGroup(s) === "needs")
    .sort((a, b) => sessionTime(a) - sessionTime(b));
  const nextUp = needsYou.find((s) => s.id !== session?.id);
  const projectName = (id: string) =>
    snapshot.projects.find((p) => p.id === id)?.name || "Folder";
  const titleOf = (s: Session) =>
    sessionTitle(s, snapshot.attempts, snapshot.tasks);
  const coreReason =
    core === "ready" || (core === "starting" && snapshot.projects.length)
      ? ""
      : core === "failed"
        ? "The workspace core stopped. Reopen the app."
        : "Reconnecting to the workspace…";
  const disabledReason =
    coreReason ||
    (project?.hostId && projectHost?.state !== "connected"
      ? `${projectHost?.label || "This SSH host"} is not connected. Connect it from SSH hosts; its sessions keep running there.`
      : "");

  // ---- Notifications: needs-you, finished turns and unexpected exits.
  const previous = useRef(
    new Map<string, Pick<Session, "status" | "activity">>(),
  );
  const endedByUser = useRef(new Set<string>());
  const [renamingId, setRenamingId] = useState("");
  const renaming = useRef("");
  renaming.current = renamingId;
  const visibleSession = useRef("");
  const pageTabs = session ? sessionTabs : folderTabs;
  const shown: Tab = pageTabs.includes(tab) ? tab : pageTabs[0]!;
  const reviewing =
    shown === "changes" || shown === "files" || shown === "worktrees";
  visibleSession.current =
    shown === "terminal" &&
    !browsing &&
    !(listOpen && window.matchMedia(NARROW).matches)
      ? session?.id || ""
      : "";
  // A notification can be clicked long after it appeared: it must see the
  // folder, session and unsaved edits of that moment.
  const openById = useRef((_id: string) => {});
  openById.current = (id) => {
    const latest = snapshot.sessions.find((x) => x.id === id);
    if (latest) openSession(latest);
  };
  const inboxHidden = useRef(false);
  inboxHidden.current = window.matchMedia(NARROW).matches
    ? !listOpen
    : sidebarCollapsed;
  const dismissToast = (id: string) =>
    setToasts((current) => current.filter((t) => t.id !== id));
  useEffect(() => {
    const before = previous.current;
    const next = new Map<string, Pick<Session, "status" | "activity">>();
    for (const s of snapshot.sessions) {
      next.set(s.id, { status: s.status, activity: s.activity });
      const was = before.get(s.id);
      if (!was) continue;
      let message = "";
      if (
        s.status === "running" &&
        s.activity === "needs" &&
        was.activity !== "needs"
      )
        message = "needs you";
      else if (s.activity === "error" && was.activity !== "error")
        message = "could not finish its turn";
      else if (s.activity === "done" && was.activity === "running")
        message = "finished its turn";
      else if (
        s.status === "exited" &&
        was.status !== "exited" &&
        !endedByUser.current.has(s.id)
      )
        message =
          s.exitCode && s.exitCode !== 0
            ? `exited with status ${s.exitCode}`
            : "ended";
      if (!message) continue;
      const title = `${providerName(s.provider)} ${message}`;
      const detail = `${titleOf(s)}, ${projectName(s.projectId)}`;
      const away = document.hidden || !document.hasFocus();
      if (
        away &&
        "Notification" in window &&
        Notification.permission === "granted"
      ) {
        try {
          const note = new Notification(title, { body: detail, tag: s.id });
          note.onclick = () => {
            window.focus();
            openById.current(s.id);
          };
        } catch {}
      }
      // The inbox already shows it, unless it is hidden or this is a phone page.
      if (visibleSession.current !== s.id && inboxHidden.current) {
        const toast = {
          id: createId(),
          sessionId: s.id,
          title,
          detail,
          tone: sessionState(s).tone,
        };
        setToasts((current) => [toast, ...current].slice(0, 3));
        setTimeout(() => dismissToast(toast.id), 9000);
      }
    }
    previous.current = next;
    // Clicks go through openById, which always sees the latest state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot.sessions]);
  useEffect(() => {
    document.title = needsYou.length
      ? `(${needsYou.length}) Agent Workspace`
      : "Agent Workspace";
  }, [needsYou.length]);

  // ---- Navigation
  /** Shows a folder's own page, on the part asked for. */
  // Counts the user's moves, so something slow never pulls them back.
  const moves = useRef(0);
  function chooseProject(id: string, next: Tab = "start") {
    if ((id !== projectId || (session && reviewTree)) && !canNavigate())
      return false;
    moves.current++;
    setBrowsing(false);
    setProblem(null);
    setFolderMenu(false);
    setListOpen(false);
    setSessionId("");
    setTab(next);
    setReviewOverride(null);
    if (id === projectId) return true;
    setProjectId(id);
    setTaskId("");
    setGit(null);
    return true;
  }
  /** Opens the start page, ready to type. */
  function newSession() {
    if (!project) return browse();
    if (chooseProject(project.id)) setStartRequest((n) => n + 1);
  }
  function openSession(s: Session, draft?: string) {
    const sessionAttempt = s.attemptId
      ? snapshot.attempts.find((a) => a.id === s.attemptId)
      : undefined;
    const sessionProject = snapshot.projects.find((p) => p.id === s.projectId);
    const tree =
      s.worktreePath ||
      (sessionAttempt &&
      sessionProject &&
      sessionAttempt.worktreePath !== sessionProject.path
        ? sessionAttempt.worktreePath
        : undefined);
    if (sessionProject?.hidden) {
      setError(
        "This session's folder was removed from the list. Open the folder again to see it.",
      );
      return;
    }
    if ((s.projectId !== projectId || tree !== reviewTree) && !canNavigate())
      return;
    if (s.projectId !== projectId) {
      setProjectId(s.projectId);
      setTaskId("");
      setGit(null);
    }
    setReviewOverride(null);
    setHandoffDraft(
      draft ? { sessionId: s.id, generation: s.generation, text: draft } : null,
    );
    moves.current++;
    setSessionId(s.id);
    focusTerminal(s.id);
    setBrowsing(false);
    setTab("terminal");
    setListOpen(false);
  }
  /** The files stay open behind the other tabs, unsaved changes included. */
  function selectTab(next: Tab) {
    moves.current++;
    setTab(next);
    setListOpen(false);
    if (next === "terminal" && session) focusTerminal(session.id);
    if (next === "changes" || next === "files")
      setReviewRefresh((value) => value + 1);
  }
  /** A folder's tab, from the menu or palette: leaves the session if needed. */
  function showFolderTab(next: Tab) {
    if (!project) return;
    if (session && !sessionTabs.includes(next)) chooseProject(project.id, next);
    else selectTab(next);
  }
  const browse = useCallback(() => {
    if (!canNavigate()) return;
    setListOpen(false);
    setFolderMenu(false);
    if (window.workspace.browseDirectory) setBrowsing(true);
  }, [canNavigate]);
  const openFolder = useCallback(
    async (path: string) => {
      try {
        const added = await window.workspace.invoke<Project>("project.add", {
          path,
        });
        setBrowsing(false);
        setProjectId(added.id);
        setTaskId("");
        setGit(null);
        setReviewOverride(null);
        setTab("start");
        setListOpen(false);
        setSessionId("");
        await reload();
      } catch (e) {
        report(e);
      }
    },
    [reload, report],
  );
  const systemPicker = useCallback(async () => {
    if (!canNavigate()) return;
    try {
      const path = await window.workspace.chooseDirectory();
      if (path) await openFolder(path);
    } catch (e) {
      report(e);
    }
  }, [canNavigate, openFolder, report]);

  // ---- Launching
  async function invokeLaunch(
    provider: Provider,
    key: string,
    payload: Record<string, unknown>,
  ) {
    const here = moves.current;
    setLaunching(provider);
    setProblem(null);
    try {
      const result = await window.workspace.invoke<{ session: Session }>(
        "terminal.open",
        { ...payload, idempotencyKey: key },
      );
      // Someone who moved on meanwhile finds it in the inbox instead.
      if (here === moves.current) {
        setSessionId(result.session.id);
        focusTerminal(result.session.id);
        setTab("terminal");
        setListOpen(false);
      }
      if (payload.prompt) {
        // Only the message that was just sent, and only in its own folder.
        const folder = String(payload.projectId);
        setDrafts((current) =>
          current[folder]?.prompt === payload.prompt
            ? { ...current, [folder]: { ...current[folder], prompt: "" } }
            : current,
        );
      }
      return result.session;
    } catch (e) {
      const message = errorText(e);
      setProblem({
        provider,
        message,
        kind: /not installed/.test(message)
          ? "missing"
          : launchUncertain(message)
            ? "uncertain"
            : "error",
        retry: { key, payload },
      });
      return undefined;
    } finally {
      setLaunching(null);
    }
  }
  async function launch(provider: Provider) {
    if (!project) return;
    if ("Notification" in window && Notification.permission === "default")
      void Notification.requestPermission().catch(() => {});
    const cap = capability(projectCapabilities, provider);
    if (cap && !cap.available) {
      setProblem({ provider, message: cap.detail, kind: "missing" });
      return undefined;
    }
    // The Files panel follows the new session, so a different worktree would
    // drop the editor's unsaved changes.
    if (
      reviewOverride === null &&
      (choices.worktreePath || undefined) !== reviewTree &&
      !canNavigate()
    )
      return undefined;
    const model = provider === "shell" ? "" : choices.models[provider].trim();
    const prompt = provider === "shell" ? "" : choices.prompt;
    return invokeLaunch(
      provider,
      createId(),
      {
        projectId: project.id,
        provider,
        ...(choices.worktreePath
          ? { worktreePath: choices.worktreePath }
          : target
            ? { path: target }
            : {}),
        ...(model ? { model } : {}),
        ...(prompt.trim() ? { prompt } : {}),
        // A profile only for a new Claude session in a folder on this computer.
        ...(provider === "claude" &&
        !project.hostId &&
        profiles.profiles.some((p) => p.id === choices.profileId)
          ? { profileId: choices.profileId }
          : {}),
      }
    );
  }
  function resume(s: Session) {
    return invokeLaunch(
      s.provider,
      createId(),
      {
        projectId: s.projectId,
        provider: s.provider,
        resumeSessionId: s.id,
      }
    );
  }
  function restart(s: Session) {
    const sessionProject = snapshot.projects.find((p) => p.id === s.projectId);
    const relative =
      sessionProject && s.cwd.startsWith(sessionProject.path + "/")
        ? s.cwd.slice(sessionProject.path.length + 1)
        : "";
    const tree = s.attemptId
      ? snapshot.attempts.find((a) => a.id === s.attemptId)?.worktreePath
      : undefined;
    return invokeLaunch(
      s.provider,
      createId(),
      {
        projectId: s.projectId,
        provider: s.provider,
        ...(tree && sessionProject && tree !== sessionProject.path
          ? { worktreePath: tree }
          : relative
            ? { path: relative }
            : {}),
        ...(s.model ? { model: s.model } : {}),
      }
    );
  }
  async function hideProject(target = project) {
    if (!target) return;
    setFolderMenu(false);
    if (
      !confirm(
        `Remove ${target.name} from your folders? Files on disk are not touched, and opening the folder again brings back its history.`,
      ) ||
      (target.id === projectId && !canNavigate())
    )
      return;
    try {
      await window.workspace.invoke("project.hide", { projectId: target.id });
      if (target.id === projectId) setSessionId("");
    } catch (e) {
      report(e);
    }
  }

  /** Opens the new-task form; an open form keeps what was typed in it. */
  const newTask = useCallback((status: TaskStatus = "backlog") => {
    setTaskColumn(status);
    setModal((m) => {
      if (m && m !== "palette") return m;
      return "task";
    });
  }, []);

  // ---- Keyboard
  const menuRef = useRef<(action: MenuAction) => void>(() => {});
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setModal((m) => (m === "palette" ? null : m));
        setFolderMenu(false);
        return;
      }
      const mod = isMac ? e.metaKey : e.ctrlKey;
      if (!mod || e.altKey || e.shiftKey) return;
      // Off macOS, Ctrl shortcuts inside a terminal belong to the terminal.
      if (!isMac && (e.target as HTMLElement | null)?.closest?.(".xterm"))
        return;
      const k = e.key.toLowerCase();
      if (k === "k") {
        e.preventDefault();
        // An open form keeps what was typed in it.
        setModal((m) => (m === "palette" ? null : (m ?? "palette")));
      } else if (k === "o" && window.workspace.browseDirectory) {
        e.preventDefault();
        browse();
      } else if (k === "n") {
        e.preventDefault();
        // Never away from a form that is being filled in.
        if (!document.querySelector('[role="dialog"][aria-modal="true"]'))
          menuRef.current("new-session");
      } else if (k === "j") {
        e.preventDefault();
        menuRef.current("next-waiting");
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [browse]);
  // ---- Application menu (desktop): the same actions as the shortcuts.
  menuRef.current = (action) => {
    if (action === "settings") setSettingsPanel(true);
    else if (action === "palette") setModal((m) => m ?? "palette");
    else if (action === "open-folder") browse();
    else if (action === "new-task" && projectId) newTask();
    else if (action === "new-session") newSession();
    else if (action === "next-waiting") {
      if (nextUp) openSession(nextUp);
    } else if (action === "toggle-sidebar") toggleSidebar(!sidebarCollapsed);
    else if (!project) return;
    else if (action === "view-terminal") {
      const latest = session ?? folderSessions.find(isOpen);
      if (latest) openSession(latest);
    } else if (action === "view-changes") selectTab("changes");
    else if (action === "view-files") selectTab("files");
    else if (action === "view-tasks") showFolderTab("tasks");
    else if (action === "view-notes") selectTab("notes");
  };
  useEffect(
    () => window.workspace.onMenu?.((action) => menuRef.current(action)),
    [],
  );
  useEffect(() => {
    if (!editorDirty) return;
    function preventUnsavedClose(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "Unsaved editor changes";
      setError(
        "Save your editor changes or close the editor and discard them before closing this window.",
      );
    }
    window.addEventListener("beforeunload", preventUnsavedClose);
    return () =>
      window.removeEventListener("beforeunload", preventUnsavedClose);
  }, [editorDirty]);

  const showBrowser =
    !isRemoteBrowser &&
    !!window.workspace.browseDirectory &&
    (browsing || !project);
  // Enter, Escape and blur can all end one rename; only the first counts.
  async function renameSession(s: Session, title: string | null) {
    if (renaming.current !== s.id) return;
    renaming.current = "";
    setRenamingId("");
    if (title === null) return;
    title = title.trim();
    if (!title || title === titleOf(s)) return;
    try {
      await window.workspace.invoke("session.rename", {
        sessionId: s.id,
        generation: s.generation,
        title,
        titleRevision: s.titleRevision ?? 0,
      });
    } catch (e) {
      report(e);
    }
  }
  // Right-click menus use native menus on the desktop; the remote browser
  // keeps its own default menu.
  async function sessionMenu(event: React.MouseEvent, s: Session) {
    const menu = window.workspace.contextMenu;
    if (!menu) return;
    event.preventDefault();
    const sessionProject = snapshot.projects.find((p) => p.id === s.projectId);
    const running = s.status === "running";
    const choice = await menu([
      { id: "open", label: "Open" },
      { id: "rename", label: "Rename…" },
      { type: "separator" },
      ...(sessionProject
        ? [{ id: "copy-path", label: "Copy folder path" }]
        : []),
      { type: "separator" },
      running
        ? { id: "end", label: "End session…" }
        : { id: "archive", label: "Archive" },
    ]);
    if (choice === "open") openSession(s);
    else if (choice === "rename") setRenamingId(s.id);
    else if (choice === "copy-path" && sessionProject)
      void navigator.clipboard
        ?.writeText(s.worktreePath || sessionProject.path)
        .catch(() => {});
    else if (choice === "end") {
      if (
        !confirm(
          `End ${titleOf(s)}? Its process stops and its final screen is saved. The folder and files are unchanged.`,
        )
      )
        return;
      endedByUser.current.add(s.id);
      await endSession(s).catch(report);
    } else if (choice === "archive")
      await archiveSession(s, true);
  }
  async function folderMenuAt(event: React.MouseEvent, p: Project) {
    const menu = window.workspace.contextMenu;
    if (!menu) return;
    event.preventDefault();
    const choice = await menu([
      { id: "open", label: "Open" },
      { id: "new-task", label: "New task…" },
      { id: "copy-path", label: "Copy folder path" },
      { type: "separator" },
      { id: "remove", label: "Remove from list…" },
    ]);
    if (choice === "open") chooseProject(p.id);
    else if (choice === "new-task") {
      if (chooseProject(p.id)) newTask();
    } else if (choice === "copy-path")
      void navigator.clipboard?.writeText(p.path).catch(() => {});
    else if (choice === "remove") void hideProject(p);
  }
  const launchNotice = problem && project ? (
    <LaunchNotice
      hostLabel={projectHost?.label}
      problem={problem}
      target={target}
      onDismiss={() => setProblem(null)}
      onRetry={() =>
        problem.retry
          ? void invokeLaunch(
              problem.provider,
              problem.kind === "uncertain"
                ? problem.retry.key
                : createId(),
              problem.retry.payload,
            )
          : void launch(problem.provider)
      }
      onCheckAgain={async () => {
        await reload();
        setProblem(null);
        const fresh = await window.workspace
          .invoke<Snapshot>("snapshot")
          .catch(() => null);
        const freshHost = fresh?.hosts?.find(
          (h) => h.id === project.hostId,
        );
        const cap = (
          project.hostId
            ? freshHost?.capabilities
            : fresh?.capabilities
        )?.find((c) => c.name === problem.provider);
        if (cap && !cap.available)
          setProblem({ ...problem, message: cap.detail });
      }}
      onShell={() => void launch("shell")}
      onRoot={() =>
        setTargets((current) => ({ ...current, [project.id]: "" }))
      }
    />
  ) : null;
  async function archiveSession(s: Session, hidden: boolean) {
    await window.workspace
      .invoke("session.canvas", {
        sessionId: s.id,
        generation: s.generation,
        hidden,
      })
      .catch(report);
  }
  const narrowBack = (
    <button
      className="back-button"
      aria-label={
        needsYou.length ? `Inbox, ${needsYou.length} need you` : "Inbox"
      }
      onClick={() => setListOpen(true)}
    >
      <ArrowLeft size={18} />
      Inbox
      {needsYou.length ? (
        <span className="needs-count">{needsYou.length}</span>
      ) : null}
    </button>
  );
  const restoreInbox = sidebarCollapsed ? (
    <button
      ref={sidebarRestore}
      className="icon-button desktop-only restore-inbox"
      aria-label="Show inbox"
      title="Show inbox"
      onClick={() => toggleSidebar(false)}
    >
      <PanelLeft size={18} />
      {needsYou.length ? <span className="needs-dot" /> : null}
    </button>
  ) : null;
  const folderNotes = snapshot.notes.filter((n) => n.projectId === projectId);
  const tabsBar = (
    <Tabs
      tabs={pageTabs}
      current={shown}
      counts={{
        changes: git?.available ? git.changes : 0,
        tasks: tasks.filter((t) => t.status !== "done").length,
        notes: folderNotes.filter((n) => !n.archived).length,
      }}
      onSelect={selectTab}
    />
  );
  const gitLabel = git?.available ? git.branch || "detached" : "";
  return (
    <div
      className={
        "app-shell " +
        (sidebarCollapsed ? "sidebar-collapsed " : "") +
        (listOpen ? "show-inbox" : "show-page")
      }
    >
      <Inbox
        snapshot={snapshot}
        sessions={allSessions}
        projects={projects}
        hosts={hosts}
        titleOf={titleOf}
        selectedSession={showBrowser ? "" : session?.id || ""}
        selectedFolder={showBrowser || session ? "" : projectId}
        modKey={modKey}
        connection={
          core === "failed" ? "Stopped" : coreReason ? "Reconnecting…" : ""
        }
        onOpen={openSession}
        onNew={newSession}
        onSearch={() => setModal("palette")}
        onSettings={() => setSettingsPanel(true)}
        onFolder={(id) => chooseProject(id)}
        onBrowse={window.workspace.browseDirectory ? browse : undefined}
        onCollapse={() => toggleSidebar(true)}
        collapseRef={sidebarCollapse}
        onSessionMenu={(event, s) => void sessionMenu(event, s)}
        onFolderMenu={(event, p) => void folderMenuAt(event, p)}
        renamingId={renamingId}
        onRename={(s, title) => void renameSession(s, title)}
      />
      <main className="main">
        {error ? (
          <div className="error-banner" role="alert">
            <span>{error}</span>
            <button aria-label="Dismiss error" onClick={() => setError("")}>
              <X size={15} />
            </button>
          </div>
        ) : null}
        {snapshot.backupProblem &&
        snapshot.backupProblem !== backupDismissed ? (
          <div className="error-banner notice-banner" role="status">
            <span>{snapshot.backupProblem}</span>
            <button
              aria-label="Dismiss backup notice"
              onClick={() => setBackupDismissed(snapshot.backupProblem!)}
            >
              <X size={15} />
            </button>
          </div>
        ) : null}
        {showBrowser ? (
          <>
            <header className="page-head bare">
              <div className="page-row">
                {restoreInbox}
                {narrowBack}
                <span className="page-spacer" />
                {project ? (
                  <button
                    className="button"
                    onClick={() => setBrowsing(false)}
                  >
                    Back to {session ? titleOf(session) : project.name}
                  </button>
                ) : null}
              </div>
            </header>
            <div className="browser-with-setup">
              {/* Until the core has answered, nothing is known about the tools. */}
              {coreReason || !snapshot.capabilities.length ? (
                <p className="core-waiting" role="status">
                  {coreReason || "Starting the workspace…"}
                </p>
              ) : !snapshot.projects.length ||
                snapshot.capabilities.some(
                  (c) => c.name === "tmux" && !c.available,
                ) ? (
                <FirstRunChecklist
                  capabilities={snapshot.capabilities}
                  onCheckAgain={reload}
                />
              ) : null}
              <FolderBrowser
                projects={snapshot.projects}
                sessions={snapshot.sessions}
                onOpenFolder={openFolder}
                onSelectProject={chooseProject}
                onSystemPicker={() => void systemPicker()}
              />
            </div>
          </>
        ) : !project ? (
          <>
            <header className="page-head bare">
              <div className="page-row">
                {restoreInbox}
                {narrowBack}
              </div>
            </header>
            <div className="empty-state">
              <BrandMark size={44} />
              <h2>No folders are shared with this browser yet</h2>
              <p>
                Folders live on the host computer. Open the folder in the
                desktop app there, then turn Remote access off and on again. Or
                start the server with <code>--project /path/to/folder</code>.
              </p>
            </div>
          </>
        ) : (
          <div className="workspace">
            {session ? (
              <ErrorBoundary area="This session" resetKey={session.id}>
                <SessionView
                  key={session.id}
                  focusRequest={
                    focusRequest.sessionId === session.id
                      ? focusRequest.count
                      : 0
                  }
                  session={session}
                  project={project}
                  host={projectHost?.label}
                  branch={gitLabel}
                  title={titleOf(session)}
                  terminalShown={shown === "terminal"}
                  before={
                    <>
                      {restoreInbox}
                      {narrowBack}
                    </>
                  }
                  tabs={tabsBar}
                  notice={launchNotice}
                  busy={!!launching}
                  next={nextUp ? titleOf(nextUp) : ""}
                  onNext={() => nextUp && openSession(nextUp)}
                  onFolder={() => chooseProject(project.id)}
                  onAskForChanges={
                    shown === "changes" ? () => selectTab("terminal") : undefined
                  }
                  onResume={(s) => void resume(s)}
                  onRestart={(s) => void restart(s)}
                  onArchive={(s, hidden) => void archiveSession(s, hidden)}
                  onEnded={(s) => endedByUser.current.add(s.id)}
                  report={report}
                  sessions={snapshot.sessions}
                  titleOf={titleOf}
                  onOpen={openSession}
                  handoffDraft={
                    handoffDraft?.sessionId === session.id &&
                    handoffDraft.generation === session.generation
                      ? handoffDraft.text
                      : undefined
                  }
                  clearHandoff={() => setHandoffDraft(null)}
                />
              </ErrorBoundary>
            ) : (
              <>
                <header className="page-head">
                  <div className="page-row">
                    {restoreInbox}
                    {narrowBack}
                    <div className="page-identity">
                      <h1 title={project.path}>{project.name}</h1>
                      <p className="page-meta">
                        {projectHost ? (
                          <span
                            title={`Runs on ${projectHost.label} (${projectHost.alias})`}
                          >
                            <span
                              className={"ssh-dot " + projectHost.state}
                              aria-hidden="true"
                            />
                            {projectHost.label}
                          </span>
                        ) : null}
                        {gitLabel ? (
                          <span className="page-branch">
                            <GitBranch size={13} />
                            {gitLabel}
                          </span>
                        ) : git ? (
                          <span title={git.message}>Not a Git repository</span>
                        ) : null}
                        {reviewTree ? (
                          <span>
                            Showing a worktree.{" "}
                            <button
                              className="text-button"
                              onClick={() => {
                                if (canNavigate()) setReviewOverride(null);
                              }}
                            >
                              Back to the main folder
                            </button>
                          </span>
                        ) : (
                          <span className="page-path">{project.path}</span>
                        )}
                      </p>
                    </div>
                    <div className="menu-anchor">
                      <button
                        className="button icon-only"
                        aria-label="Folder actions"
                        aria-haspopup="menu"
                        aria-expanded={folderMenu}
                        onClick={() => setFolderMenu((open) => !open)}
                      >
                        <Ellipsis size={17} />
                      </button>
                      {folderMenu ? (
                        <div
                          ref={folderMenuPanel}
                          className="popover menu"
                          role="menu"
                          aria-label="Folder actions"
                        >
                          <button
                            role="menuitem"
                            onClick={() => {
                              setFolderMenu(false);
                              void navigator.clipboard
                                ?.writeText(project.path)
                                .catch(() => {});
                            }}
                          >
                            Copy folder path
                          </button>
                          <button
                            role="menuitem"
                            onClick={() => {
                              setFolderMenu(false);
                              newTask();
                            }}
                          >
                            New task
                          </button>
                          {window.workspace.browseDirectory ? (
                            <button
                              role="menuitem"
                              onClick={() => void hideProject(project)}
                            >
                              Remove from list…
                            </button>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  </div>
                  {tabsBar}
                </header>
                {launchNotice}
              </>
            )}
            {/* Read-only parts redraw per tab; the terminal and the file
                panel stay mounted so nothing typed in them is lost. */}
            {!reviewing && shown !== "terminal" ? (
              <div className="page-body" inert={!!launching}>
                <ErrorBoundary area="This view" resetKey={shown + projectId}>
                  {shown === "start" ? (
                    <StartPanel
                      key={projectId}
                      project={project}
                      projects={projects}
                      onProject={(id) => {
                        const { prompt } = choices;
                        if (!chooseProject(id)) return;
                        if (!prompt) return;
                        setDraft(project.id, { prompt: "" });
                        setDraft(id, { prompt });
                      }}
                      target={target}
                      onTarget={(path) =>
                        setTargets((current) => ({
                          ...current,
                          [project.id]: path,
                        }))
                      }
                      capabilities={projectCapabilities}
                      choices={choices}
                      onChoices={(next) => {
                        setDefaults({
                          models: next.models,
                          profileId: next.profileId,
                        });
                        setDraft(project.id, {
                          prompt: next.prompt,
                          worktreePath: next.worktreePath,
                        });
                        try {
                          localStorage.setItem(
                            "workspace.launch.models",
                            JSON.stringify(next.models),
                          );
                        } catch {}
                      }}
                      onLaunch={(provider) => void launch(provider)}
                      launching={launching}
                      disabledReason={disabledReason}
                      onManageProfiles={() => setProfilesPanel(true)}
                      offline={
                        project.hostId && projectHost?.state !== "connected" ? (
                          <HostOfflineNotice
                            host={projectHost}
                            onOpenHosts={() => setSSHPanel(true)}
                          />
                        ) : undefined
                      }
                      recent={folderSessions
                        .filter((s) => !isOpen(s) && !s.canvasHidden)
                        .slice(0, 6)}
                      titleOf={titleOf}
                      onOpen={openSession}
                      onResume={(s) => void resume(s)}
                      focusRequest={startRequest}
                    />
                  ) : null}
                  {shown === "tasks" ? (
                    <Board
                      projectId={project.hostId ? undefined : project.id}
                      tasks={tasks}
                      attempts={attempts}
                      sessions={snapshot.sessions}
                      selectedTaskId={taskId}
                      onSelectTask={setTaskId}
                      onNewTask={newTask}
                      onEditTask={(t) => {
                        setModalTask(t);
                        setModal("edit-task");
                      }}
                      onStartAttempt={(t) => {
                        setModalTask(t);
                        setModal("attempt");
                      }}
                      onOpenSession={(id) => {
                        const s = snapshot.sessions.find((x) => x.id === id);
                        if (s) openSession(s);
                      }}
                      report={report}
                    />
                  ) : null}
                  {shown === "notes" ? (
                    <Notes
                      key={projectId}
                      projectId={projectId}
                      projectName={project.name}
                      notes={folderNotes}
                      report={report}
                    />
                  ) : null}
                </ErrorBoundary>
              </div>
            ) : null}
            <ErrorBoundary
              area="Files"
              resetKey={projectId + (reviewTree || "")}
            >
              <ReviewPanel
                key={projectId + (reviewTree || "")}
                tab={reviewing ? shown : null}
                project={project}
                worktreePath={reviewTree}
                report={report}
                onDirtyChange={setEditorDirty}
                refreshRevision={reviewRefresh}
                directory={
                  reviewTree ? undefined : (browsed[projectId] ?? target)
                }
                onDirectoryChange={
                  reviewTree
                    ? undefined
                    : (path) =>
                        setBrowsed((current) => ({
                          ...current,
                          [project.id]: path,
                        }))
                }
                launchDirectory={target}
                onLaunchDirectory={(path) =>
                  setTargets((current) => ({ ...current, [project.id]: path }))
                }
                activity={folderActivity}
                onOpenWorktree={(tree, provider) => {
                  if (!canNavigate()) return;
                  const location = tree.path === project.path ? "" : tree.path;
                  setReviewOverride(location || null);
                  setDraft(project.id, { worktreePath: location });
                  if (provider)
                    void invokeLaunch(provider, createId(), {
                      projectId: project.id,
                      provider,
                      ...(location ? { worktreePath: location } : {}),
                      ...(provider === "claude" &&
                      !project.hostId &&
                      choices.profileId
                        ? { profileId: choices.profileId }
                        : {}),
                    });
                  else setTab("files");
                }}
                onSummary={setGit}
              />
            </ErrorBoundary>
          </div>
        )}
      </main>
      {toasts.length ? (
        <div className="toasts" aria-live="polite">
          {toasts.map((toast) => (
            <div
              key={toast.id}
              className={"toast tone-" + toast.tone}
              role="status"
            >
              <span className="status-light" />
              <div>
                <strong>{toast.title}</strong>
                <small>{toast.detail}</small>
              </div>
              <button
                className="button small"
                onClick={() => {
                  dismissToast(toast.id);
                  const s = snapshot.sessions.find(
                    (x) => x.id === toast.sessionId,
                  );
                  if (s) openSession(s);
                }}
              >
                Open
              </button>
              <button
                className="icon-button"
                aria-label="Dismiss notification"
                onClick={() => dismissToast(toast.id)}
              >
                <X size={13} />
              </button>
            </div>
          ))}
        </div>
      ) : null}
      {dataPanel && !isRemoteBrowser ? (
        <WorkspaceDataPanel
          snapshot={snapshot}
          onClose={() => setDataPanel(false)}
        />
      ) : null}
      {settingsPanel ? (
        <div className="modal-backdrop">
          <section
            className="modal settings-panel"
            role="dialog"
            aria-modal="true"
            aria-label="Settings and connections"
          >
            <header>
              <h2>Settings</h2>
              <button
                className="icon-button"
                aria-label="Close settings"
                onClick={() => setSettingsPanel(false)}
              >
                <X size={16} />
              </button>
            </header>
            <SettingsRows
              hosts={hosts}
              open={settingsPanel}
              close={() => setSettingsPanel(false)}
              power={power}
              powerBusy={powerBusy}
              togglePower={(on) => void togglePower(on)}
              openData={() => setDataPanel(true)}
              openProfiles={() => setProfilesPanel(true)}
              openSSH={() => setSSHPanel(true)}
              openTeam={() => setTeamPanel(true)}
              openRemote={() => setRemotePanel(true)}
            />
          </section>
        </div>
      ) : null}
      {dictationAvailable() && !isRemoteBrowser ? (
        <>
          <DictationSettings />
          <DictationNotices />
        </>
      ) : null}
      {assistAvailable() && !isRemoteBrowser ? <AssistSettings /> : null}
      {connecting ? (
        <ConnectAgents
          sessions={snapshot.sessions.filter((s) => s.projectId === projectId)}
          titleOf={titleOf}
          onClose={() => setConnecting(false)}
          onOpenSession={(s, draft) => {
            setConnecting(false);
            openSession(s, draft);
          }}
        />
      ) : null}
      {profilesPanel ? (
        <ProfilesPanel
          project={project}
          onClose={() => setProfilesPanel(false)}
          onOpened={(s) => openSession(s)}
        />
      ) : null}
      {remotePanel ? (
        <RemoteAccessPanel onClose={() => setRemotePanel(false)} />
      ) : null}
      {teamPanel && window.workspace.team ? (
        <TeamPanel
          projectId={project && !project.hostId ? project.id : ""}
          projectName={project && !project.hostId ? project.name : ""}
          onClose={() => setTeamPanel(false)}
        />
      ) : null}
      {sshPanel && window.workspace.ssh ? (
        <SSHProjectsPanel
          hosts={hosts}
          onClose={() => setSSHPanel(false)}
          onOpenProject={(added) => {
            setSSHPanel(false);
            void reload();
            if (!canNavigate()) return;
            setBrowsing(false);
            setProjectId(added.id);
            setTaskId("");
            setGit(null);
            setTab("start");
            setListOpen(false);
            setReviewOverride(null);
            setSessionId("");
          }}
        />
      ) : null}
      {(modal === "task" || modal === "edit-task") && project ? (
        <TaskModal
          existing={modal === "edit-task" ? modalTask : undefined}
          projectId={project.id}
          status={taskColumn}
          close={() => setModal(null)}
          created={(id) => {
            setTaskId(id);
            setModal(null);
            // The task is saved either way; leaving the session may ask first.
            chooseProject(project.id, "tasks");
          }}
        />
      ) : null}
      {modal === "attempt" && modalTask ? (
        <AttemptModal
          task={modalTask}
          capabilities={projectCapabilities}
          close={() => setModal(null)}
          created={(result) => {
            setModal(null);
            openSession(result.session);
          }}
        />
      ) : null}
      {modal === "palette" ? (
        <Palette
          close={() => setModal(null)}
          items={[
            ...(project
              ? [
                  {
                    id: "new",
                    label: "New session…",
                    hint: `${modKey} N`,
                    run: newSession,
                  },
                  ...(nextUp
                    ? [
                        {
                          id: "next",
                          label: `Next that needs you: ${titleOf(nextUp)}`,
                          hint: `${modKey} J`,
                          run: () => openSession(nextUp),
                        },
                      ]
                    : []),
                ]
              : []),
            ...(window.workspace.browseDirectory
              ? [
                  {
                    id: "open",
                    label: "Open folder…",
                    hint: `${modKey} O`,
                    run: browse,
                  },
                ]
              : []),
            ...(project
              ? providers.map((p) => ({
                  id: "launch-" + p,
                  label: `New ${providerName(p)} in ${[project.name, target].filter(Boolean).join("/")}`,
                  run: () => void launch(p),
                }))
              : []),
            ...(project
              ? [
                  {
                    id: "view-changes",
                    label: "Show changes",
                    keywords: "git diff review commit",
                    run: () => selectTab("changes"),
                  },
                  {
                    id: "view-files",
                    label: "Show files",
                    run: () => selectTab("files"),
                  },
                  {
                    id: "view-tasks",
                    label: `Show tasks in ${project.name}`,
                    keywords: "board",
                    run: () => showFolderTab("tasks"),
                  },
                  {
                    id: "view-worktrees",
                    label: `Show worktrees in ${project.name}`,
                    keywords: "branch git",
                    run: () => showFolderTab("worktrees"),
                  },
                  {
                    id: "view-notes",
                    label: `Show notes in ${project.name}`,
                    run: () => selectTab("notes"),
                  },
                  {
                    id: "task",
                    label: "Create task",
                    run: () => newTask(),
                  },
                ]
              : []),
            ...projects.map((p) => ({
              id: "folder-" + p.id,
              label: p.name,
              hint: "Folder",
              run: () => chooseProject(p.id),
            })),
            ...allSessions.slice(0, 30).map((s) => ({
              id: "session-" + s.id,
              label: `${titleOf(s)}, ${projectName(s.projectId)}/${sessionLocation(
                s,
                snapshot.projects.find((p) => p.id === s.projectId),
              )}`,
              hint: sessionState(s).label,
              run: () => openSession(s),
            })),
            ...tasks.map((t) => ({
              id: "task-" + t.id,
              label: t.title,
              hint: statusLabel(t.status) || "Task",
              run: () => {
                setTaskId(t.id);
                showFolderTab("tasks");
              },
            })),
            {
              id: "appearance",
              label: "Appearance: light, dark or system",
              keywords: "theme colour color white mode",
              run: () => setSettingsPanel(true),
            },
            {
              id: "sidebar",
              label: sidebarCollapsed
                ? "Show inbox"
                : "Hide inbox",
              run: () => toggleSidebar(!sidebarCollapsed),
            },
            {
              id: "settings",
              label: "Settings and connections",
              keywords: "preferences options keep awake",
              run: () => setSettingsPanel(true),
            },
            ...(project && profilesAvailable() && !project.hostId
              ? [
                  {
                    id: "connect",
                    label: "Connect agents, share a conversation",
                    keywords: "transcript handoff link context",
                    run: () => setConnecting(true),
                  },
                ]
              : []),
            ...(dictationAvailable()
              ? [
                  {
                    id: "voice",
                    label: "Voice dictation and microphone settings",
                    keywords: "speech typing mic",
                    run: () => openDictationSettings(),
                  },
                ]
              : []),
            ...(assistAvailable()
              ? [
                  {
                    id: "assist",
                    label: "AI suggestions settings",
                    keywords: "assist model name",
                    run: () => openAssistSettings(),
                  },
                ]
              : []),
            ...(profilesAvailable()
              ? [
                  {
                    id: "accounts",
                    label: "Claude accounts and profiles",
                    keywords: "account login sign in",
                    run: () => setProfilesPanel(true),
                  },
                ]
              : []),
            ...(window.workspace.remote
              ? [
                  {
                    id: "phone",
                    label: "Connect a phone, remote access",
                    keywords: "pair pairing qr mobile browser",
                    run: () => setRemotePanel(true),
                  },
                ]
              : []),
            ...(window.workspace.ssh
              ? [
                  {
                    id: "ssh",
                    label: "Connect SSH computer",
                    keywords: "ssh hosts remote machine server",
                    run: () => setSSHPanel(true),
                  },
                ]
              : []),
            ...(window.workspace.team
              ? [
                  {
                    id: "team",
                    label: "Join or set up a team",
                    keywords: "team share collaborate",
                    run: () => setTeamPanel(true),
                  },
                ]
              : []),
          ]}
        />
      ) : null}
    </div>
  );
}

function HostOfflineNotice({
  host,
  onOpenHosts,
}: {
  host?: ExecutionHostView;
  onOpenHosts: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const ssh = window.workspace.ssh;
  const label = host?.label || "This SSH host";
  const pending =
    busy || host?.state === "connecting" || host?.state === "reconnecting";
  return (
    <div className="host-offline" role="status">
      <h2>
        {!host
          ? "This folder's SSH host was removed"
          : pending
            ? `Connecting to ${label}…`
            : `${label} is not connected`}
      </h2>
      <p className="muted">
        {host
          ? "Sessions on this host keep running there. Connect to start new ones or reopen them."
          : "Add the host again in SSH hosts to use this folder."}
      </p>
      {host?.problem && !pending ? (
        <p className="notice notice-error">{host.problem.message}</p>
      ) : null}
      {error ? <p className="notice notice-error">{error}</p> : null}
      <div className="host-offline-actions">
        {host && ssh ? (
          <button
            className="button primary"
            disabled={pending}
            onClick={async () => {
              setBusy(true);
              setError("");
              try {
                await ssh.connect(host.id);
              } catch (e) {
                setError(e instanceof Error ? e.message : String(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            {pending ? <RefreshCw size={14} className="spin" /> : null}
            {pending ? "Connecting…" : "Reconnect"}
          </button>
        ) : null}
        {ssh ? (
          <button className="button" onClick={onOpenHosts}>
            SSH hosts…
          </button>
        ) : (
          <p className="muted">Connect it from the desktop app.</p>
        )}
      </div>
    </div>
  );
}

function LaunchNotice({
  hostLabel,
  problem,
  target,
  onDismiss,
  onRetry,
  onCheckAgain,
  onShell,
  onRoot,
}: {
  hostLabel?: string;
  problem: LaunchProblem;
  target: string;
  onDismiss: () => void;
  onRetry: () => void;
  onCheckAgain: () => void;
  onShell: () => void;
  onRoot: () => void;
}) {
  const name = providerName(problem.provider);
  return (
    <div className="notice notice-error launch-notice" role="alert">
      <div>
        <strong>
          {problem.kind === "missing"
            ? `${name} isn't available on ${hostLabel || "this host"}`
            : problem.kind === "uncertain"
              ? `${name} may or may not have started`
              : `${name} couldn't open`}
        </strong>
        <p>{problem.message}</p>
        {problem.kind === "missing" && installHints[problem.provider] ? (
          <p className="hint">
            To install it{hostLabel ? ` on ${hostLabel}` : ""}, run{" "}
            <code>{installHints[problem.provider]}</code> in a Shell{" "}
            {hostLabel ? `on ${hostLabel} ` : ""}(the shell opens there), then
            run <code>{problem.provider}</code> once to sign in. If it's already
            installed, make sure your login shell's PATH includes it.
          </p>
        ) : null}
        {problem.kind === "uncertain" ? (
          <p className="hint">
            Checking again asks about the same launch. It never starts a second
            process.
          </p>
        ) : null}
      </div>
      <div className="notice-actions">
        {problem.kind === "missing" ? (
          <>
            <button className="button small" onClick={onCheckAgain}>
              <RefreshCw size={13} />
              Check again
            </button>
            <button className="button ghost small" onClick={onShell}>
              Open a Shell here
            </button>
          </>
        ) : (
          <button className="button small" onClick={onRetry}>
            <RefreshCw size={13} />
            {problem.kind === "uncertain"
              ? "Check the same launch"
              : "Try again"}
          </button>
        )}
        {target && /no longer exists|permission/i.test(problem.message) ? (
          <button className="button ghost small" onClick={onRoot}>
            Use the folder root
          </button>
        ) : null}
        <button
          className="icon-button"
          aria-label="Dismiss launch problem"
          onClick={onDismiss}
        >
          <X size={14} />
        </button>
      </div>
    </div>
  );
}

function SettingsRows({
  hosts,
  open,
  close,
  power,
  powerBusy,
  togglePower,
  openData,
  openProfiles,
  openSSH,
  openTeam,
  openRemote,
}: {
  hosts: ExecutionHostView[];
  open: boolean;
  close: () => void;
  power: PowerStatus | null;
  powerBusy: boolean;
  togglePower: (on: boolean) => void;
  openData: () => void;
  openProfiles: () => void;
  openSSH: () => void;
  openTeam: () => void;
  openRemote: () => void;
}) {
  const states = useSettingsStates(open);
  const profilesState = useProfilesState();
  const go = (next: () => void) => () => {
    close();
    next();
  };
  return (
    <div className="settings-groups">
      <SettingsGroup title="General">
        <AppearanceSettings />
        {power && !isRemoteBrowser ? (
          <label
            className="settings-row keep-awake"
            title={
              "Prevents this computer from sleeping while a local Claude or Codex session reports it is working. " +
              "The display can still sleep. Needs input, done, exit or a quiet turn longer than 20 minutes releases it. " +
              "Codex needs trusted lifecycle hooks; shell sessions never keep it awake."
            }
          >
            <span className="settings-row-icon" aria-hidden="true">
              <Moon size={13} />
            </span>
            <span className="settings-row-text">
              <span className="settings-row-label">
                Keep awake during agent work
              </span>
              <span
                className="settings-row-detail keep-awake-status"
                data-active={power.active}
              >
                {!power.enabled
                  ? "Off"
                  : power.active
                    ? `Keeping awake: ${power.sessions.length} ${power.sessions.length === 1 ? "session" : "sessions"} working`
                    : "On, nothing working"}
              </span>
            </span>
            <input
              type="checkbox"
              role="switch"
              checked={power.enabled}
              disabled={powerBusy}
              aria-label="Keep awake during agent work"
              onChange={(e) => togglePower(e.target.checked)}
            />
          </label>
        ) : null}
      </SettingsGroup>
      <SettingsGroup title="Input">
        {dictationAvailable() && !isRemoteBrowser ? (
          <SettingsRow
            icon={<Mic size={13} />}
            label="Voice dictation"
            name="Voice dictation settings"
            state={states.dictation}
            onOpen={go(openDictationSettings)}
          />
        ) : null}
        {assistAvailable() && !isRemoteBrowser ? (
          <SettingsRow
            icon={<Sparkles size={13} />}
            label="AI suggestions"
            name="AI suggestions settings"
            state={states.assist}
            onOpen={go(openAssistSettings)}
          />
        ) : null}
      </SettingsGroup>
      <SettingsGroup title="Accounts">
        {profilesAvailable() && !isRemoteBrowser ? (
          <SettingsRow
            icon={<KeyRound size={13} />}
            label="Claude profiles"
            state={profilesState}
            onOpen={go(openProfiles)}
          />
        ) : null}
        {window.workspace.team && !isRemoteBrowser ? (
          <SettingsRow
            icon={<Users size={13} />}
            label="Team"
            state={states.team}
            onOpen={go(openTeam)}
          />
        ) : null}
      </SettingsGroup>
      <SettingsGroup title="Connections">
        {window.workspace.ssh && !isRemoteBrowser ? (
          <SettingsRow
            icon={<Server size={13} />}
            label="SSH hosts"
            state={hostsState(hosts)}
            onOpen={go(openSSH)}
          />
        ) : null}
        {window.workspace.remote ? (
          <SettingsRow
            icon={<Smartphone size={13} />}
            label="Remote access"
            name="Remote access settings"
            state={states.remote}
            onOpen={go(openRemote)}
          />
        ) : null}
      </SettingsGroup>
      {!isRemoteBrowser ? (
        <SettingsGroup title="Data">
          <SettingsRow
            icon={<Database size={13} />}
            label="Workspace data"
            state="Backups, export and history"
            onOpen={go(openData)}
          />
        </SettingsGroup>
      ) : null}
    </div>
  );
}

function Palette({
  items,
  close,
}: {
  items: {
    id: string;
    label: string;
    hint?: string;
    keywords?: string;
    run: () => void;
  }[];
  close: () => void;
}) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const listId = useId();
  const current = useRef<HTMLDivElement>(null);
  useEffect(() => {
    current.current?.scrollIntoView({ block: "nearest" });
  }, [active, query]);
  const matches = paletteMatches(items, query).slice(0, 40);
  const run = (index: number) => {
    const item = matches[index];
    if (!item) return;
    close();
    item.run();
  };
  return (
    <div className="modal-backdrop" onMouseDown={close}>
      <section
        className="palette"
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="palette-search">
          <Search size={17} />
          <input
            autoFocus
            placeholder="Search folders, sessions and commands…"
            value={query}
            aria-label="Search folders, sessions and commands"
            role="combobox"
            aria-expanded="true"
            aria-autocomplete="list"
            aria-controls={listId}
            aria-activedescendant={
              matches[active] ? `${listId}-${active}` : undefined
            }
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActive((i) => Math.min(i + 1, matches.length - 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActive((i) => Math.max(i - 1, 0));
              } else if (e.key === "Enter") {
                e.preventDefault();
                run(active);
              }
            }}
          />
          <kbd>esc</kbd>
        </div>
        <div
          className="palette-options"
          id={listId}
          role="listbox"
          aria-label="Results"
        >
          {matches.map((item, index) => (
            <div
              key={item.id}
              id={`${listId}-${index}`}
              ref={index === active ? current : undefined}
              role="option"
              aria-selected={index === active}
              className={"palette-option" + (index === active ? " active" : "")}
              onMouseMove={() => setActive(index)}
              onClick={() => run(index)}
            >
              <span>{item.label}</span>
              {item.hint ? <span className="muted">{item.hint}</span> : null}
            </div>
          ))}
        </div>
        <p
          className={matches.length ? "sr-only" : "palette-empty"}
          role="status"
        >
          {matches.length
            ? `${matches.length} ${matches.length === 1 ? "result" : "results"}`
            : "No matches."}
        </p>
      </section>
    </div>
  );
}
