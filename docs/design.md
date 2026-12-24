# Interface design: the inbox

The interface answers one question first: which session needs you? The left side is an inbox of every session in every folder, sorted by that. The right side is one page: the session or folder you picked.

## Layout

| Part | What it holds | Code |
| --- | --- | --- |
| Inbox | Search, **New**, then sessions under **Needs you**, **Working**, **Ready for you** and **Open**; **Ended** and **Archived** are folded away. Folders and settings sit at the bottom. | `Inbox.tsx`, `sessions.ts` |
| Session page | Terminal, Changes, Files, Notes. The terminal stays attached while another tab covers it. | `SessionView.tsx`, `ReviewPanel.tsx`, `Notes.tsx` |
| Folder page | Start, Tasks, Changes, Files, Worktrees, Notes. | `StartPanel.tsx`, `Board.tsx`, `ReviewPanel.tsx`, `Notes.tsx` |
| Phone | The inbox or the page, one at a time, with a back button. | `inbox.css` |

`App.tsx` keeps the selection (a session or a folder) and the open tab. `Tabs.tsx` names the tabs.

## Rules

- **Orange means a session needs you.** Nothing else uses it. Blue is working and green is finished. A label always says the same thing in words.
- **Ink marks what you press and what is selected.** One filled button per view.
- **The page is the only raised surface.** The inbox sits on the ground colour. Group with space first and a hairline second; no boxes inside boxes.
- **Say it once.** No sentences explaining what a screen is for. Put help beside the control it is about.
- **Labels match.** The name a screen reader or voice control hears contains the words on the button.
- **Touch targets are 44 px** on touch screens, and nothing scrolls sideways at 320 px.
- **Reduced motion** turns off movement.

Colours, type sizes, spacing and radii are tokens in `tokens.css`, once for dark and once for light. Use the semantic names (`--status-attention`, `--row-selected`), never raw values. Type is Schibsted Grotesk, bundled in `src/renderer/fonts` under the SIL Open Font License, with the system font as the fallback. Code and terminals use the system monospace font.

## Keys

`⌘N` new session, `⌘J` next session that needs you, `⌘K` search and commands, `⌘O` open a folder, `⌘S` save. Use `Ctrl` elsewhere.

## What this replaced

The Canvas, the session board with lanes, the launch bar and the right-hand files panel are gone. Canvas notes are in each folder's **Notes**. Connections between agents are in a session's **More actions → Connect agents**.

The stored card positions and lanes are untouched, and `session.place`, `layout.save` and `awctl canvas place` still exist in the core, but nothing shows them. The app no longer offers permission to move cards.
