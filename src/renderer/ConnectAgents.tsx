import { useState } from "react";
import { X } from "lucide-react";
import type { Session } from "../shared/contracts";
import { TranscriptLinksPanel } from "./TranscriptLinksPanel";
import { ProviderGlyph } from "./ui";

/** Picks the Claude conversation to share when no session is open. */
export function ConnectAgents({
  sessions,
  titleOf,
  onClose,
  onOpenSession,
}: {
  /** Sessions of one folder; context never leaves it. */
  sessions: Session[];
  titleOf: (session: Session) => string;
  onClose: () => void;
  onOpenSession: (session: Session, draft?: string) => void;
}) {
  const [sourceId, setSourceId] = useState("");
  const source = sessions.find((s) => s.id === sourceId);
  if (source)
    return (
      <TranscriptLinksPanel
        session={source}
        sessions={sessions}
        titleOf={titleOf}
        onClose={onClose}
        onOpenSession={onOpenSession}
      />
    );
  const shareable = sessions.filter(
    (s) => s.provider === "claude" && s.conversationId && !s.hostId,
  );
  return (
    <div className="modal-backdrop">
      <section
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label="Choose source agent"
      >
        <header>
          <h2>Connect agents</h2>
          <button className="icon-button" aria-label="Close" onClick={onClose}>
            <X size={16} />
          </button>
        </header>
        <p>
          Choose the Claude conversation to share. You review its text and pick
          who can read it before anything is shared.
        </p>
        {shareable.map((s) => (
          <button
            key={s.id}
            className="button"
            onClick={() => setSourceId(s.id)}
          >
            <ProviderGlyph provider="claude" />
            {titleOf(s)}
          </button>
        ))}
        {!shareable.length ? (
          <p className="muted">
            No Claude conversation to share in this folder yet. Start Claude and
            exchange a message first. Codex and shells can receive context.
          </p>
        ) : null}
      </section>
    </div>
  );
}
