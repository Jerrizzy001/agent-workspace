import { useCallback, useEffect, useRef, useState } from "react";
import { Archive, Plus } from "lucide-react";
import type { Note } from "../shared/contracts";
import { registerLeaveGuard } from "./leaveWorkspace";

function NoteBody(props: {
  note: Note;
  saveNote: (note: Note, body: string) => Promise<Note>;
  onFlushReady?: (flush: (() => Promise<void>) | null) => void;
}) {
  const [loaded, setLoaded] = useState<Note | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const { note } = props;
  useEffect(() => {
    if (note.bodyLoaded !== false) {
      setLoaded(note);
      return;
    }
    let active = true;
    void window.workspace
      .invoke<Note>("note.read", { noteId: note.id })
      .then((full) => {
        if (active) {
          setLoaded(full);
          setError("");
        }
      })
      .catch((e) => {
        if (active) setError(String(e.message || e));
      });
    return () => {
      active = false;
    };
  }, [note.id, note.revision, note.bodyLoaded, retry]);
  if (!loaded || loaded.id !== note.id)
    return error ? (
      <button onClick={() => setRetry((n) => n + 1)}>
        Could not load note. Retry
      </button>
    ) : (
      <span role="status">Loading note…</span>
    );
  return (
    <>
      {error && <span role="alert">{error}</span>}
      <NoteEditor
        {...props}
        note={loaded}
        saveNote={async (current, body) => {
          const updated = await props.saveNote(current, body);
          setLoaded(updated);
          return updated;
        }}
      />
    </>
  );
}
function NoteEditor({
  note,
  saveNote,
  onFlushReady,
}: {
  note: Note;
  saveNote: (note: Note, body: string) => Promise<Note>;
  onFlushReady?: (flush: (() => Promise<void>) | null) => void;
}) {
  const [body, setBody] = useState(note.body);
  const draft = useRef(note.body);
  const saved = useRef(note.body);
  const currentNote = useRef(note);
  const acceptedVersion = useRef(note);
  const newer = (a: Note, b: Note) =>
    (a.revision ?? 1) !== (b.revision ?? 1)
      ? (a.revision ?? 1) > (b.revision ?? 1)
      : a.updatedAt > b.updatedAt;
  currentNote.current = note;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saving = useRef<Promise<void> | null>(null);
  const save = useRef(saveNote);
  save.current = saveNote;
  const flush = useCallback((): Promise<void> => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (saving.current) return saving.current.then(flush);
    if (draft.current === saved.current) return Promise.resolve();
    const body = draft.current;
    const operation = save
      .current(currentNote.current, body)
      .then((updated) => {
        saved.current = body;
        if (newer(updated, acceptedVersion.current))
          acceptedVersion.current = updated;
        const latest = currentNote.current;
        if (draft.current === body && newer(latest, acceptedVersion.current)) {
          acceptedVersion.current = latest;
          draft.current = latest.body;
          saved.current = latest.body;
          setBody(latest.body);
        }
      });
    saving.current = operation;
    return operation
      .finally(() => {
        saving.current = null;
      })
      .then(() => (draft.current === saved.current ? undefined : flush()));
  }, [note.id]);
  useEffect(() => {
    onFlushReady?.(flush);
    return () => onFlushReady?.(null);
  }, [flush, onFlushReady]);
  useEffect(() => {
    // A snapshot may arrive before the save acknowledgement. Keep the local
    // draft authoritative until that write settles, and never apply an older
    // snapshot over an acknowledged edit. Clean notes still follow newer edits
    // made in another browser.
    if (
      saving.current ||
      draft.current !== saved.current ||
      !newer(note, acceptedVersion.current)
    )
      return;
    acceptedVersion.current = note;
    draft.current = note.body;
    saved.current = note.body;
    setBody(note.body);
  }, [note.body, note.updatedAt, note.revision]);
  useEffect(
    () =>
      registerLeaveGuard(async () => {
        await flush();
        return true;
      }),
    [flush],
  );
  useEffect(() => {
    const preventUnsavedClose = (event: BeforeUnloadEvent) => {
      if (draft.current === saved.current && !saving.current) return;
      void flush().catch(() => {});
      event.preventDefault();
      event.returnValue = "Unsaved note";
    };
    window.addEventListener("beforeunload", preventUnsavedClose);
    return () => {
      window.removeEventListener("beforeunload", preventUnsavedClose);
      void flush().catch(() => {});
    };
  }, [flush]);
  return (
    <textarea
      aria-label={`Text of ${note.title}`}
      placeholder="Write a note…"
      value={body}
      onChange={(event) => {
        draft.current = event.target.value;
        setBody(event.target.value);
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => void flush().catch(() => {}), 200);
      }}
      onBlur={() => void flush().catch(() => {})}
    />
  );
}

/** A folder's notes: yours and the ones its agents wrote. */
export function Notes({
  projectId,
  projectName,
  notes,
  report,
}: {
  projectId: string;
  projectName: string;
  notes: Note[];
  report: (error: unknown) => void;
}) {
  const [showArchived, setShowArchived] = useState(false);
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const newest = (a: Note, b: Note) => b.createdAt.localeCompare(a.createdAt);
  const open = notes.filter((n) => !n.archived).sort(newest);
  const archived = notes.filter((n) => n.archived).sort(newest);
  // A new note takes the keyboard once it is on the page.
  useEffect(() => {
    if (!added || !open.some((n) => n.id === added)) return;
    list.current
      ?.querySelector<HTMLTextAreaElement>(`[data-note="${added}"] textarea`)
      ?.focus();
    setAdded("");
  }, [added, open]);
  const saveNote = useCallback(
    (note: Note, body: string) =>
      window.workspace
        .invoke<Note>("note.update", {
          noteId: note.id,
          projectId,
          body,
          revision: note.revision ?? 1,
        })
        .catch((error) => {
          report(error);
          throw error;
        }),
    [projectId, report],
  );
  const add = async () => {
    setAdding(true);
    try {
      const note = await window.workspace.invoke<Note>("note.create", {
        projectId,
        title: "Note",
        body: "",
      });
      setAdded(note.id);
    } catch (error) {
      report(error);
    } finally {
      setAdding(false);
    }
  };
  return (
    <section className="notes" aria-label={`Notes in ${projectName}`}>
      <header className="panel-bar">
        <p>
          Notes belong to {projectName}. Agents you allow can read and add them.
        </p>
        <button className="button" disabled={adding} onClick={() => void add()}>
          <Plus size={15} />
          Add note
        </button>
      </header>
      {open.length ? (
        <div className="note-list" ref={list}>
          {open.map((note) => (
            <NoteCard
              key={note.id}
              note={note}
              saveNote={saveNote}
              report={report}
            />
          ))}
        </div>
      ) : (
        <p className="quiet-empty">
          Nothing written down yet. Keep decisions, links or reminders here.
        </p>
      )}
      {archived.length ? (
        <div className="notes-archived">
          <button
            className="group-toggle"
            aria-expanded={showArchived}
            onClick={() => setShowArchived((v) => !v)}
          >
            Archived notes {archived.length}
          </button>
          {showArchived
            ? archived.map((note) => (
                <div className="archived-row" key={note.id}>
                  <span>{note.title}</span>
                  <button
                    className="button small"
                    aria-label={`Restore ${note.title}`}
                    onClick={() =>
                      void window.workspace
                        .invoke("note.archive", {
                          noteId: note.id,
                          revision: note.revision ?? 1,
                          archived: false,
                        })
                        .catch(report)
                    }
                  >
                    Restore
                  </button>
                </div>
              ))
            : null}
        </div>
      ) : null}
    </section>
  );
}

function NoteCard({
  note,
  saveNote,
  report,
}: {
  note: Note;
  saveNote: (note: Note, body: string) => Promise<Note>;
  report: (error: unknown) => void;
}) {
  const [title, setTitle] = useState(note.title);
  useEffect(() => setTitle(note.title), [note.title]);
  const flushNote = useRef<(() => Promise<void>) | null>(null);
  const registerFlush = useCallback((flush: (() => Promise<void>) | null) => {
    flushNote.current = flush;
  }, []);
  // The text saves on its own; title and archive use the revision after that.
  const latest = async () => {
    await flushNote.current?.();
    const current = (
      await window.workspace.invoke<{ notes: Note[] }>("snapshot")
    ).notes.find((n) => n.id === note.id);
    if (!current) throw new Error("This note is no longer available");
    return current;
  };
  const rename = async () => {
    const next = title.trim();
    if (!next || next === note.title) {
      setTitle(note.title);
      return;
    }
    try {
      const current = await latest();
      await window.workspace.invoke("note.update", {
        noteId: note.id,
        title: next,
        revision: current.revision ?? 1,
      });
    } catch (error) {
      setTitle(note.title);
      report(error);
    }
  };
  return (
    <article className="note-card" data-note={note.id}>
      <header>
        <input
          aria-label="Note title"
          value={title}
          maxLength={200}
          onChange={(event) => setTitle(event.target.value)}
          onBlur={() => void rename()}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
          }}
        />
        {note.source === "agent" ? (
          <span className="note-source">From an agent</span>
        ) : null}
        <button
          className="icon-button"
          aria-label={`Archive ${note.title}`}
          title="Archive note"
          onClick={() =>
            void latest()
              .then((current) =>
                window.workspace.invoke("note.archive", {
                  noteId: note.id,
                  revision: current.revision ?? 1,
                  archived: true,
                }),
              )
              .catch(report)
          }
        >
          <Archive size={15} />
        </button>
      </header>
      <NoteBody note={note} saveNote={saveNote} onFlushReady={registerFlush} />
    </article>
  );
}
