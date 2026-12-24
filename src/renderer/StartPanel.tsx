import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, LoaderCircle } from "lucide-react";
import type {
  Capability,
  Project,
  Provider,
  Session,
  Worktree,
} from "../shared/contracts";
import {
  ageText,
  capability,
  providerHint,
  providerName,
  providers,
  sessionLine,
  sessionTime,
} from "./sessions";
import { ProviderGlyph } from "./ui";
import { profilesAvailable, useProfiles } from "./ProfilesPanel";

export interface LaunchChoices {
  models: { claude: string; codex: string };
  prompt: string;
  worktreePath: string;
  /** Claude profile for new Claude sessions; "" is the default sign-in. */
  profileId: string;
}
const modelsKey = "workspace.launch.models";
export function savedModels(): LaunchChoices["models"] {
  try {
    const value = JSON.parse(localStorage.getItem(modelsKey) || "{}");
    return {
      claude: typeof value.claude === "string" ? value.claude : "",
      codex: typeof value.codex === "string" ? value.codex : "",
    };
  } catch {
    return { claude: "", codex: "" };
  }
}
const lastKey = "workspace.launch.last";
function savedLast(): Provider {
  try {
    const value = localStorage.getItem(lastKey);
    if (value && (providers as string[]).includes(value))
      return value as Provider;
  } catch {}
  return "claude";
}

/** Starts work: an optional first message, where, and one click on who. */
export function StartPanel({
  project,
  projects,
  onProject,
  target,
  onTarget,
  capabilities,
  choices,
  onChoices,
  onLaunch,
  launching,
  disabledReason,
  onManageProfiles,
  offline,
  recent,
  titleOf,
  onOpen,
  onResume,
  focusRequest,
}: {
  project: Project;
  projects: Project[];
  /** Moves to another folder, taking what was typed along. */
  onProject: (id: string) => void;
  /** Folder-relative place where new sessions open; "" is the folder. */
  target: string;
  onTarget: (path: string) => void;
  capabilities: Capability[];
  choices: LaunchChoices;
  onChoices: (choices: LaunchChoices) => void;
  onLaunch: (provider: Provider) => void;
  launching: Provider | null;
  disabledReason: string;
  onManageProfiles: () => void;
  /** Shown in place of the form when the folder's host is away. */
  offline?: ReactNode;
  recent: Session[];
  titleOf: (session: Session) => string;
  onOpen: (session: Session) => void;
  onResume: (session: Session) => void;
  focusRequest: number;
}) {
  const profiles = useProfiles();
  // Profiles are desktop-owner only and local: hidden in browsers and for SSH folders.
  const showProfiles = profilesAvailable() && !project.hostId;
  const profile = showProfiles
    ? profiles.profiles.find((p) => p.id === choices.profileId)
    : undefined;
  const customised =
    !!choices.models.claude.trim() ||
    !!choices.models.codex.trim() ||
    !!profile;
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [last, setLast] = useState<Provider>(savedLast);
  const [trees, setTrees] = useState<Worktree[]>([]);
  const message = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    let active = true;
    setTrees([]);
    void window.workspace
      .invoke<Worktree[]>("worktree.list", { projectId: project.id })
      .then((list) => active && setTrees(list))
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [project.id]);
  useEffect(() => {
    if (focusRequest && !window.matchMedia("(pointer: coarse)").matches)
      message.current?.focus();
  }, [focusRequest]);
  const missing = (provider: Provider) => {
    const cap = capability(capabilities, provider);
    return !!cap && !cap.available;
  };
  const primary = !missing(last)
    ? last
    : providers.find((p) => !missing(p)) || last;
  const start = (provider: Provider) => {
    setLast(provider);
    try {
      localStorage.setItem(lastKey, provider);
    } catch {}
    onLaunch(provider);
  };
  const chip = (provider: Provider) => {
    const model = provider === "shell" ? "" : choices.models[provider].trim();
    return [provider === "claude" ? profile?.label : "", model]
      .filter(Boolean)
      .join(", ");
  };
  const others = trees.filter((t) => t.path !== project.path);
  const place = choices.worktreePath
    ? "tree:" + choices.worktreePath
    : target
      ? "path:" + target
      : "";
  const blocked = !!disabledReason || !!launching;
  return (
    <div className="start">
      {offline || (
        <form
          className="composer"
          onSubmit={(event) => {
            event.preventDefault();
            if (!blocked) start(primary);
          }}
        >
          <label htmlFor="first-message">What needs doing?</label>
          <textarea
            id="first-message"
            aria-label="First message"
            ref={message}
            rows={4}
            value={choices.prompt}
            placeholder="Describe the work, or leave this empty and type in the terminal"
            onChange={(event) =>
              onChoices({ ...choices, prompt: event.target.value })
            }
            onKeyDown={(event) => {
              if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey))
                return;
              event.preventDefault();
              if (!blocked) start(primary);
            }}
          />
          <div className="composer-where">
            <label>
              Folder
              <select
                aria-label="Folder"
                value={project.id}
                onChange={(event) => onProject(event.target.value)}
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Opens in
              <select
                aria-label="Where"
                value={place}
                onChange={(event) => {
                  const value = event.target.value;
                  if (value.startsWith("tree:"))
                    onChoices({ ...choices, worktreePath: value.slice(5) });
                  else {
                    onChoices({ ...choices, worktreePath: "" });
                    onTarget(value.slice(5));
                  }
                }}
              >
                <option value="">Main folder</option>
                {target ? (
                  <option value={"path:" + target}>{target}</option>
                ) : null}
                {choices.worktreePath &&
                !others.some((t) => t.path === choices.worktreePath) ? (
                  <option value={"tree:" + choices.worktreePath}>
                    Worktree {choices.worktreePath.split("/").pop()}
                  </option>
                ) : null}
                {others.map((t) => (
                  <option key={t.path} value={"tree:" + t.path}>
                    Worktree {t.branch || t.path.split("/").pop()}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="button ghost options-button"
              aria-expanded={optionsOpen}
              aria-controls="launch-options"
              onClick={() => setOptionsOpen((v) => !v)}
            >
              {showProfiles ? "Model and profile" : "Model"}
              {customised && !optionsOpen ? (
                <span
                  className="option-set"
                  title="Changed from the defaults"
                />
              ) : null}
              <ChevronDown size={14} className={optionsOpen ? "flipped" : ""} />
            </button>
          </div>
          {optionsOpen ? (
            <div
              id="launch-options"
              className="launch-options"
              role="group"
              aria-label={showProfiles ? "Model and profile" : "Model"}
            >
              <label>
                Claude model
                <input
                  list="claude-models"
                  value={choices.models.claude}
                  placeholder="CLI default"
                  maxLength={150}
                  onChange={(event) =>
                    onChoices({
                      ...choices,
                      models: { ...choices.models, claude: event.target.value },
                    })
                  }
                />
              </label>
              <label>
                Codex model
                <input
                  list="codex-models"
                  value={choices.models.codex}
                  placeholder="CLI default"
                  maxLength={150}
                  onChange={(event) =>
                    onChoices({
                      ...choices,
                      models: { ...choices.models, codex: event.target.value },
                    })
                  }
                />
              </label>
              <datalist id="claude-models">
                <option value="claude-opus-5-6" />
              </datalist>
              <datalist id="codex-models">
                <option value="gpt-6.1-sol" />
              </datalist>
              {showProfiles ? (
                <label>
                  Claude profile
                  <select
                    aria-label="Claude profile"
                    value={profile ? profile.id : ""}
                    onChange={(event) =>
                      onChoices({ ...choices, profileId: event.target.value })
                    }
                  >
                    <option value="">Default (your usual sign-in)</option>
                    {profiles.profiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                        {p.state === "empty" ? " (not set up)" : ""}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              {showProfiles ? (
                <button
                  type="button"
                  className="text-button"
                  onClick={onManageProfiles}
                >
                  Manage profiles…
                </button>
              ) : null}
            </div>
          ) : null}
          <div className="composer-start" role="group" aria-label="Start with">
            {providers.map((provider) => (
              <button
                key={provider}
                type="button"
                className={
                  "button launch-" +
                  provider +
                  (provider === primary ? " primary" : "") +
                  (missing(provider) ? " is-missing" : "")
                }
                title={
                  disabledReason ||
                  (missing(provider)
                    ? `${providerName(provider)} was not found on this host`
                    : providerHint(provider))
                }
                disabled={blocked}
                onClick={() => start(provider)}
              >
                {launching === provider ? (
                  <LoaderCircle size={15} className="spin" />
                ) : (
                  <ProviderGlyph provider={provider} />
                )}
                {provider === "shell"
                  ? "Open a shell"
                  : `Start ${providerName(provider)}`}
                {missing(provider) ? (
                  <small>Not found</small>
                ) : chip(provider) ? (
                  <small>{chip(provider)}</small>
                ) : null}
              </button>
            ))}
          </div>
          {disabledReason ? (
            <p className="hint" role="status">
              {disabledReason}
            </p>
          ) : choices.prompt.trim() ? (
            <p className="hint">
              Claude or Codex gets this message as soon as it opens. A shell
              never does.
            </p>
          ) : null}
        </form>
      )}
      {recent.length ? (
        <section className="recent-sessions" aria-labelledby="recent-heading">
          <h2 id="recent-heading">Ended in {project.name}</h2>
          <ul>
            {recent.map((s) => (
              <li key={s.id} className="recent-session">
                <button className="link-button" onClick={() => onOpen(s)}>
                  {titleOf(s)}
                </button>
                <span>{providerName(s.provider)}</span>
                <span>{sessionLine(s)}</span>
                <span>{ageText(sessionTime(s))}</span>
                {s.provider === "claude" && s.conversationId ? (
                  <button
                    className="button small"
                    aria-label={`Resume ${titleOf(s)}`}
                    disabled={blocked}
                    onClick={() => onResume(s)}
                  >
                    Resume
                  </button>
                ) : (
                  <span />
                )}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
