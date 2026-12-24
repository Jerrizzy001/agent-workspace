import { useEffect, useState, type MouseEvent, type RefObject } from "react";
import {
  ChevronDown,
  Folder,
  FolderPlus,
  PanelLeftClose,
  Plus,
  Search,
  Server,
  Settings as SettingsIcon,
} from "lucide-react";
import type {
  ExecutionHostView,
  Project,
  Session,
  Snapshot,
} from "../shared/contracts";
import {
  ageText,
  inboxGroup,
  inboxGroups,
  isOpen,
  providerName,
  sessionLine,
  sessionLocation,
  sessionState,
  sessionTime,
} from "./sessions";
import { hostStateLabel } from "./SSHProjectsPanel";
import { profileLabel, useProfiles } from "./ProfilesPanel";
import { isRemoteBrowser } from "./remote";

const remembered = (key: string, fallback: boolean) => {
  try {
    const value = localStorage.getItem("workspace.inbox." + key);
    return value === null ? fallback : value === "1";
  } catch {
    return fallback;
  }
};
const remember = (key: string, value: boolean) => {
  try {
    localStorage.setItem("workspace.inbox." + key, value ? "1" : "0");
  } catch {}
};
const endedShown = 20;

/** Every session from every folder, ordered by who needs you, then folders. */
export function Inbox({
  snapshot,
  sessions,
  projects,
  hosts,
  titleOf,
  selectedSession,
  selectedFolder,
  modKey,
  connection,
  onOpen,
  onNew,
  onSearch,
  onSettings,
  onFolder,
  onBrowse,
  onCollapse,
  collapseRef,
  onSessionMenu,
  onFolderMenu,
  renamingId,
  onRename,
}: {
  snapshot: Snapshot;
  /** All sessions, most urgent first. */
  sessions: Session[];
  projects: Project[];
  hosts: ExecutionHostView[];
  titleOf: (session: Session) => string;
  selectedSession: string;
  selectedFolder: string;
  modKey: string;
  /** Empty while everything is connected. */
  connection: string;
  onOpen: (session: Session) => void;
  onNew: () => void;
  onSearch: () => void;
  onSettings: () => void;
  onFolder: (id: string) => void;
  onBrowse?: () => void;
  onCollapse: () => void;
  collapseRef: RefObject<HTMLButtonElement | null>;
  onSessionMenu: (event: MouseEvent, session: Session) => void;
  onFolderMenu: (event: MouseEvent, project: Project) => void;
  renamingId: string;
  /** `null` gives up the typed name. */
  onRename: (session: Session, title: string | null) => void;
}) {
  const profiles = useProfiles();
  const [showEnded, setShowEnded] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [showFolders, setShowFolders] = useState(() =>
    remembered("folders", true),
  );
  // Ages move on their own, without any change arriving.
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const open = sessions.filter(isOpen);
  const byTime = (a: Session, b: Session) => sessionTime(b) - sessionTime(a);
  const groups = inboxGroups
    .map((group) => ({
      ...group,
      // Whoever has waited longest for you comes first.
      items: open
        .filter((s) => inboxGroup(s) === group.id)
        .sort((a, b) =>
          group.id === "needs" ? sessionTime(a) - sessionTime(b) : byTime(a, b),
        ),
    }))
    .filter((group) => group.items.length);
  const ended = sessions
    .filter((s) => !isOpen(s) && !s.canvasHidden)
    .sort(byTime);
  const archived = sessions
    .filter((s) => !isOpen(s) && s.canvasHidden)
    .sort(byTime);
  const hostOf = (p: Project) => hosts.find((h) => h.id === p.hostId);
  const row = (s: Session) => {
    const project = snapshot.projects.find((p) => p.id === s.projectId);
    const state = sessionState(s);
    if (renamingId === s.id)
      return (
        <form
          key={s.id}
          className="session-row renaming"
          onSubmit={(event) => {
            event.preventDefault();
            onRename(
              s,
              new FormData(event.currentTarget).get("title") as string,
            );
          }}
        >
          <input
            name="title"
            aria-label={`Rename ${titleOf(s)}`}
            defaultValue={titleOf(s)}
            maxLength={120}
            autoFocus
            onFocus={(event) => event.currentTarget.select()}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                onRename(s, null);
              }
            }}
            onBlur={(event) => onRename(s, event.currentTarget.value)}
          />
        </form>
      );
    const location = sessionLocation(s, project);
    const profile = s.profileId ? profileLabel(s.profileId, profiles) : "";
    return (
      <button
        key={s.id}
        className={
          "session-row tone-" +
          state.tone +
          (s.id === selectedSession ? " selected" : "")
        }
        aria-current={s.id === selectedSession ? "true" : undefined}
        aria-label={[titleOf(s), project?.name || "Folder", state.label].join(
          ", ",
        )}
        title={state.detail}
        onClick={() => onOpen(s)}
        onContextMenu={(event) => onSessionMenu(event, s)}
      >
        <span className="status-light" aria-hidden="true" />
        <strong>{titleOf(s)}</strong>
        <time>{ageText(sessionTime(s), now)}</time>
        <span className="session-row-state">{sessionLine(s)}</span>
        <span className="session-row-place">
          {project?.name || "Folder"}
          {location === "/" ? "" : "/" + location}, {providerName(s.provider)}
          {profile ? ` (${profile})` : ""}
        </span>
      </button>
    );
  };
  return (
    <aside className="sidebar" aria-label="Inbox and folders">
      <div className="sidebar-head">
        <button
          ref={collapseRef}
          className="icon-button desktop-only"
          aria-label="Hide inbox"
          title="Hide inbox"
          onClick={onCollapse}
        >
          <PanelLeftClose size={17} />
        </button>
      </div>
      <div className="sidebar-top">
        <button
          className="command-button"
          aria-label="Search and commands"
          aria-keyshortcuts={modKey === "⌘" ? "Meta+K" : "Control+K"}
          onClick={onSearch}
        >
          <Search size={15} />
          <span>Search</span>
          <kbd aria-hidden="true">{modKey}K</kbd>
        </button>
        {projects.length ? (
          <button
            className="button primary"
            aria-label="New session"
            title={`Start something new (${modKey}N)`}
            onClick={onNew}
          >
            <Plus size={16} />
            New
          </button>
        ) : null}
      </div>
      <div className="session-list">
        {groups.map((group) => (
          <section key={group.id} aria-labelledby={"inbox-" + group.id}>
            <h2 id={"inbox-" + group.id} className="group-label">
              {group.label} <span>{group.items.length}</span>
            </h2>
            {group.items.map(row)}
          </section>
        ))}
        {!open.length ? (
          <p className="sidebar-empty">
            {projects.length
              ? "Nothing is running. Choose New to start Claude, Codex or a shell."
              : "Sessions from every folder show up here."}
          </p>
        ) : null}
        {ended.length || archived.length ? (
          <section>
            <button
              className="group-toggle"
              aria-expanded={showEnded}
              onClick={() => setShowEnded((v) => !v)}
            >
              Ended <span>{ended.length}</span>
              <ChevronDown size={14} className={showEnded ? "flipped" : ""} />
            </button>
            {showEnded ? (
              <>
                {ended.slice(0, endedShown).map(row)}
                {ended.length > endedShown ? (
                  <p className="sidebar-empty">
                    The {endedShown} most recent are shown. Search finds the
                    rest.
                  </p>
                ) : null}
                {archived.length ? (
                  <button
                    className="group-toggle"
                    aria-expanded={showArchived}
                    onClick={() => setShowArchived((v) => !v)}
                  >
                    Archived <span>{archived.length}</span>
                    <ChevronDown
                      size={14}
                      className={showArchived ? "flipped" : ""}
                    />
                  </button>
                ) : null}
                {showArchived ? archived.map(row) : null}
              </>
            ) : null}
          </section>
        ) : null}
      </div>
      <section className="folders" aria-label="Folders">
        <header>
          <button
            className="group-toggle"
            aria-expanded={showFolders}
            onClick={() => {
              remember("folders", !showFolders);
              setShowFolders(!showFolders);
            }}
          >
            Folders <span>{projects.length}</span>
            <ChevronDown size={14} className={showFolders ? "flipped" : ""} />
          </button>
          {onBrowse ? (
            <button
              className="icon-button"
              aria-label="Open folder"
              title={`Open a folder (${modKey}O)`}
              onClick={onBrowse}
            >
              <FolderPlus size={16} />
            </button>
          ) : null}
        </header>
        {showFolders ? (
          <nav className="folder-list" aria-label="Folders">
            {projects.map((p) => {
              const mine = open.filter((s) => s.projectId === p.id);
              const waiting = mine.some((s) => inboxGroup(s) === "needs");
              const host = hostOf(p);
              return (
                <button
                  key={p.id}
                  className={
                    "folder-row" + (p.id === selectedFolder ? " selected" : "")
                  }
                  aria-current={p.id === selectedFolder ? "true" : undefined}
                  title={
                    p.hostId ? `${host?.label || "SSH"}:${p.path}` : p.path
                  }
                  aria-label={[
                    p.name,
                    ...(p.hostId ? [`on ${host?.label || "SSH"}`] : []),
                    ...(waiting ? ["needs you"] : []),
                    ...(mine.length
                      ? [
                          `${mine.length} open ${mine.length === 1 ? "session" : "sessions"}`,
                        ]
                      : []),
                  ].join(", ")}
                  onClick={() => onFolder(p.id)}
                  onContextMenu={(event) => onFolderMenu(event, p)}
                >
                  {p.hostId ? <Server size={15} /> : <Folder size={15} />}
                  <span>{p.name}</span>
                  {p.hostId ? (
                    <span
                      className="host-badge"
                      title={`On SSH host ${host?.label || "removed host"}: ${hostStateLabel(host?.state || "disconnected")}`}
                    >
                      <span
                        className={"ssh-dot " + (host?.state || "disconnected")}
                        aria-hidden="true"
                      />
                      {host?.label || "SSH"}
                    </span>
                  ) : null}
                  {mine.length ? (
                    <span className="folder-count">{mine.length}</span>
                  ) : null}
                </button>
              );
            })}
            {!projects.length && isRemoteBrowser ? (
              <p className="sidebar-empty">
                No folders are shared yet. The host owner registers folders on
                the host computer.
              </p>
            ) : null}
          </nav>
        ) : null}
      </section>
      <footer className="sidebar-foot">
        <div role="status">
          {connection ? <span className="connection">{connection}</span> : null}
          {hosts
            .filter((h) => h.state !== "connected")
            .map((h) => (
              <span key={h.id} className="connection">
                {h.label}: {hostStateLabel(h.state).toLowerCase()}
              </span>
            ))}
        </div>
        <button
          className="icon-button"
          onClick={onSettings}
          aria-label="Settings and connections"
          title="Settings and connections"
        >
          <SettingsIcon size={17} />
        </button>
      </footer>
    </aside>
  );
}
