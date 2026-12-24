/**
 * The queue a command waits in. Commands in one lane run one at a time, in
 * order; lanes never wait for each other, so a slow commit or a huge status in
 * one folder cannot hold up typing, tasks or another folder. The core and the
 * gateway (per paired browser) use the same lanes.
 */
export function commandLane(command: unknown, payload: unknown): string {
  const p = (payload && typeof payload === "object" ? payload : {}) as Record<
    string,
    unknown
  >;
  const name = String(command);
  if (name.startsWith("session.")) return "session:" + String(p.sessionId);
  const folder = `${String(p.projectId)}\0${String(p.worktreePath ?? "")}`;
  switch (name) {
    // These start or stop processes and must see each other's results.
    case "attempt.start":
    case "terminal.open":
    case "conversation.fork":
    case "worktree.remove":
    case "task.delete":
      return "launch";
    // One index per folder: staging and committing follow each other.
    case "git.stage":
    case "git.unstage":
    case "git.commit":
      return "git:" + folder;
    // Reads, writes and worktrees only wait for the same command in the same
    // folder. File writes are checked against the hash the editor loaded.
    case "git.status":
    case "git.diff":
    case "files.list":
    case "files.read":
    case "files.write":
    case "worktree.list":
    case "worktree.create":
      return name + ":" + folder;
    // Everything else only touches the workspace database.
    default:
      return "mutations";
  }
}
