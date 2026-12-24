import type {
  Attempt,
  Capability,
  Project,
  Provider,
  Session,
  Task,
} from "../shared/contracts";

export const providers: Provider[] = ["claude", "codex", "shell"];
export const providerName = (provider: Provider) =>
  provider === "claude" ? "Claude" : provider === "codex" ? "Codex" : "Shell";
export const providerHint = (provider: Provider) =>
  provider === "claude"
    ? "Claude Code, interactive"
    : provider === "codex"
      ? "Codex CLI, interactive"
      : "Your login shell";

export type Tone = "working" | "needs" | "done" | "idle" | "ended" | "unknown";
/** What a person needs to know about a session at a glance. */
export function sessionState(session: Session): {
  label: string;
  tone: Tone;
  detail: string;
} {
  if (session.status === "exited")
    return {
      label:
        session.exitCode && session.exitCode !== 0
          ? `Exited ${session.exitCode}`
          : "Ended",
      tone: "ended",
      detail: "The process has ended.",
    };
  if (session.status === "unknown")
    return {
      label: "Unknown",
      tone: "unknown",
      detail: "The session backend could not be reached. Reconnect to check.",
    };
  if (!session.activityTracking)
    return {
      label: "Running",
      tone: "idle",
      detail:
        session.provider === "shell"
          ? "Shell is running."
          : "Running. This CLI does not report when it needs you.",
    };
  if (session.activity === "error")
    return {
      label: "Turn failed",
      tone: "needs",
      detail:
        "The provider could not complete this turn. Read the terminal error, then retry or choose an available model.",
    };
  if (
    session.activity === "stale" ||
    (session.activity === "running" &&
      (!session.activityAt || Date.now() - session.activityAt > 20 * 60_000))
  )
    return {
      label: "Check terminal",
      tone: "unknown",
      detail:
        "No recent activity report. Inspect the terminal before taking action.",
    };
  if (session.activity === "needs")
    return {
      label: "Needs you",
      tone: "needs",
      detail: "Waiting for your answer or permission in the terminal.",
    };
  if (session.activity === "running")
    return { label: "Working", tone: "working", detail: "Working on a turn." };
  if (session.activity === "done")
    return {
      label: "Ready",
      tone: "done",
      detail: "Finished its turn. Waiting for your next message.",
    };
  return {
    label: "Ready",
    tone: "idle",
    detail: "Waiting for your first message.",
  };
}

/** Folder-relative location of a session, e.g. "src/lib" or "/" for the folder itself. */
export function sessionLocation(session: Session, project?: Project) {
  if (project && session.cwd === project.path) return "/";
  if (project && session.cwd.startsWith(project.path + "/"))
    return session.cwd.slice(project.path.length + 1);
  const parts = session.cwd.split("/").filter(Boolean);
  return parts.slice(-2).join("/") || session.cwd;
}

export function sessionTitle(
  session: Session,
  attempts: Attempt[],
  tasks: Task[],
) {
  if (session.title) return session.title;
  const attempt = session.attemptId
    ? attempts.find((a) => a.id === session.attemptId)
    : undefined;
  const task = attempt ? tasks.find((t) => t.id === attempt.taskId) : undefined;
  return task ? task.title : providerName(session.provider);
}

export const isOpen = (session: Session) => session.status !== "exited";
/** Open sessions first (needs-you on top), then the most recent ended ones. */
export function orderSessions(sessions: Session[]) {
  const rank = (s: Session) =>
    s.status === "exited"
      ? 3
      : s.activity === "needs" || s.activity === "error"
        ? 0
        : s.status === "unknown"
          ? 2
          : 1;
  return [...sessions].sort(
    (a, b) => rank(a) - rank(b) || b.createdAt.localeCompare(a.createdAt),
  );
}

export type InboxGroup = "needs" | "working" | "ready" | "open";
export const inboxGroups: { id: InboxGroup; label: string }[] = [
  { id: "needs", label: "Needs you" },
  { id: "working", label: "Working" },
  { id: "ready", label: "Ready for you" },
  { id: "open", label: "Open" },
];
/** Where an open session belongs in the inbox. */
export function inboxGroup(session: Session): InboxGroup {
  const { tone } = sessionState(session);
  return tone === "needs"
    ? "needs"
    : tone === "working"
      ? "working"
      : tone === "done"
        ? "ready"
        : "open";
}
/** One line saying what a session is doing, for its inbox row. */
export function sessionLine(session: Session) {
  const state = sessionState(session);
  if (state.label === "Needs you") return "Waiting for your answer";
  if (state.label === "Ready")
    return state.tone === "done" ? "Finished its turn" : "Ready for a message";
  if (state.label === "Working") return "Working on a turn";
  return state.label;
}
/** When a session last changed state, in epoch ms. */
export const sessionTime = (session: Session) =>
  session.status === "exited"
    ? Date.parse(session.endedAt || session.createdAt)
    : (session.activityAt ?? Date.parse(session.createdAt));
/** A short age such as "4 min"; empty when the time is unknown. */
export function ageText(time: number, now = Date.now()) {
  if (!Number.isFinite(time)) return "";
  const minutes = Math.floor(Math.max(0, now - time) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hr`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "1 day" : `${days} days`;
}

export function capability(capabilities: Capability[], provider: Provider) {
  if (provider === "shell") return capabilities.find((c) => c.name === "tmux");
  return capabilities.find((c) => c.name === provider);
}

export function shortPath(full: string, home?: string) {
  return home && (full === home || full.startsWith(home + "/"))
    ? "~" + full.slice(home.length)
    : full;
}

/** Whether a failed launch may have started anyway, so a retry must reuse its key. */
export const launchUncertain = (message: string) =>
  /uncertain|outcome unknown|outcome is unknown|outcome may be unknown|timed out|interrupted|reconnect|connection (was )?(lost|closed)|disconnected|shutting down|core stopped/i.test(
    message,
  );
/** The message itself, without Electron's or JavaScript's wrapping. */
export function errorText(error: unknown) {
  return (error instanceof Error ? error.message : String(error))
    .replace(/^(Error: )?Error invoking remote method '[^']+': /, "")
    .replace(/^Error: /, "");
}
