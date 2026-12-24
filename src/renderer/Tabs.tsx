export type Tab =
  | "start"
  | "terminal"
  | "tasks"
  | "changes"
  | "files"
  | "worktrees"
  | "notes";
export const sessionTabs: Tab[] = ["terminal", "changes", "files", "notes"];
export const folderTabs: Tab[] = [
  "start",
  "tasks",
  "changes",
  "files",
  "worktrees",
  "notes",
];
const labels: Record<Tab, string> = {
  start: "Start",
  terminal: "Terminal",
  tasks: "Tasks",
  changes: "Changes",
  files: "Files",
  worktrees: "Worktrees",
  notes: "Notes",
};

/** The parts of a session or a folder, one shown at a time. */
export function Tabs({
  tabs,
  current,
  counts,
  onSelect,
}: {
  tabs: Tab[];
  current: Tab;
  counts: Partial<Record<Tab, number>>;
  onSelect: (tab: Tab) => void;
}) {
  return (
    <nav className="page-tabs" aria-label="Views">
      {tabs.map((tab) => (
        <button
          key={tab}
          className={tab === current ? "active" : ""}
          aria-pressed={tab === current}
          aria-label={
            counts[tab] ? `${labels[tab]}, ${counts[tab]}` : labels[tab]
          }
          onClick={() => onSelect(tab)}
        >
          {labels[tab]}
          {counts[tab] ? (
            <span className="tab-count">{counts[tab]}</span>
          ) : null}
        </button>
      ))}
    </nav>
  );
}
