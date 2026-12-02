// Settings: which agent new chats use (Kiro first), model and effort from what the agent
// reports, and keys per capability. A key is never sent back; only whether it is set and where
// it comes from. A capability without its keys runs on its stand-in, said here in words only.

import type { ConfigOption, Conversation } from "@polly-kit/agui";
import { useCallback, useEffect, useState } from "react";
import { HarnessLogo, harnessName } from "../ui/HarnessLogo.tsx";
import { IconCheck } from "../ui/icons.tsx";
import type { HarnessStatus } from "./App.tsx";
import { api, capApi } from "./api.ts";
import { HOTKEYS, keysOf } from "./hotkeys.ts";
import { slots } from "./slots.ts";

interface KeyState {
  name: string;
  hasKey: boolean;
  source: "env" | "settings" | "none";
}

interface CapabilitySettings {
  id: string;
  name: string;
  on: boolean;
  provider: string;
  problem?: string;
  providers: { id: string; name: string; keys: KeyState[] }[];
}

interface SettingsView {
  harness: string;
  model: string | null;
  effort: string | null;
  /** Ask before every app action that changes something, not only the risky ones. */
  askWrites?: boolean;
  capabilities: CapabilitySettings[];
}

const SOURCE: Record<KeyState["source"], string> = { env: "Set in the environment", settings: "Saved", none: "Not set" };

interface Props {
  conversation: Conversation | null;
  options: ConfigOption[];
  onOptions(options: ConfigOption[]): void;
  /** Settings changed what the rest of the app shows (the default agent). */
  onChanged?(): void;
}

const SECTIONS = [
  { id: "set-agent", name: "Agent" },
  { id: "set-model", name: "Model and effort" },
  { id: "set-safety", name: "Safety" },
  { id: "set-keys", name: "Capabilities and keys" },
  { id: "set-keyboard", name: "Keyboard" },
];

export function Settings({ conversation, options, onOptions, onChanged }: Props) {
  const [view, setView] = useState<SettingsView | null>(null);
  const [harnesses, setHarnesses] = useState<HarnessStatus[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [s, h] = await Promise.all([api<SettingsView>("/api/settings"), api<HarnessStatus[]>("/api/harnesses")]);
      setView(s);
      setHarnesses(h);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);
  useEffect(() => void load(), [load]);

  const save = async (patch: Record<string, unknown>) => {
    try {
      setView(await api<SettingsView>("/api/settings", { method: "PUT", body: JSON.stringify(patch) }));
      setHarnesses(await api<HarnessStatus[]>("/api/harnesses"));
      setError(null);
      onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <main className="pk-settings" aria-label="Settings">
      <header className="pk-chat-head">
        <h1>Settings</h1>
      </header>
      <div className="pk-scroll">
        <div className="pk-settings-layout">
        <nav className="pk-settings-nav" aria-label="Settings sections">
          {SECTIONS.map((sec) => (
            <a key={sec.id} href={`#${sec.id}`} onClick={(e) => {
              e.preventDefault();
              document.getElementById(sec.id)?.scrollIntoView({ behavior: "smooth", block: "start" });
            }}>
              {sec.name}
            </a>
          ))}
        </nav>
        <div className="pk-settings-body">
          {error && (
            <div className="pk-error" role="alert">
              {error}
            </div>
          )}
          <section className="pk-card" aria-labelledby="set-agent">
            <h2 id="set-agent">Agent</h2>
            <p className="pk-muted">New chats use this agent. It runs on this computer with its own sign-in; the app never sees your account.</p>
            <ul className="pk-agent-list">
              {(harnesses ?? []).map((h) => (
                <AgentRow key={h.id} h={h} chosen={view?.harness === h.id} onChoose={() => void save({ harness: h.id })} />
              ))}
            </ul>
          </section>

          <ModelAndEffort conversation={conversation} options={options} onOptions={onOptions} view={view} save={save} />

          <section className="pk-card" aria-labelledby="set-safety">
            <h2 id="set-safety">Safety</h2>
            <p className="pk-muted">
              The agent always asks before risky actions: placing a call, sending, paying, deleting. The agent CLI asks before its own file edits and commands, by its own rules.
            </p>
            <label className="pk-switch-row">
              <span>
                <strong>Ask before every change</strong>
                <span className="pk-muted">Also ask before app actions that only change something small, like a memory note or a click in the browser.</span>
              </span>
              <input
                type="checkbox"
                role="switch"
                className="pk-switch"
                checked={!!view?.askWrites}
                disabled={!view || view.askWrites === undefined}
                onChange={(e) => void save({ askWrites: e.target.checked })}
              />
            </label>
          </section>

          <section className="pk-card" aria-labelledby="set-keys">
            <h2 id="set-keys">Capabilities and keys</h2>
            <p className="pk-muted">Keys stay on this computer, in a file only you can read. A key set in the environment wins over a saved one. The agent never sees them.</p>
            {(view?.capabilities ?? [])
              .filter((c) => c.on)
              .map((c) => (
                <CapabilityKeys key={c.id} cap={c} onSave={(patch) => save(patch)} />
              ))}
            {(view?.capabilities ?? []).some((c) => !c.on) && (
              <p className="pk-muted pk-off">
                Off: {(view?.capabilities ?? []).filter((c) => !c.on).map((c) => c.name).join(", ")}. Turn one on in <code>app.config.ts</code>.
              </p>
            )}
          </section>

          <section className="pk-card" aria-labelledby="set-keyboard">
            <h2 id="set-keyboard">Keyboard</h2>
            <ul className="pk-keys-list">
              {HOTKEYS.map((h) => (
                <li key={h.id}>
                  <span>{h.label}</span>
                  <span className="pk-kbd-group">
                    {keysOf(h).map((k) => (
                      <kbd key={k} className="pk-kbd">
                        {k}
                      </kbd>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </div>
        </div>
      </div>
    </main>
  );
}

function AgentRow({ h, chosen, onChoose }: { h: HarnessStatus; chosen: boolean; onChoose(): void }) {
  const name = h.id === "fake" ? harnessName("fake") : h.name;
  return (
    <li className="pk-agent-row" data-chosen={chosen || undefined} data-missing={!h.installed || undefined}>
      <label className="pk-agent-main">
        <input type="radio" name="harness" className="pk-visually-hidden" checked={chosen} disabled={!h.installed} onChange={onChoose} />
        <span className="pk-agent-logo">
          <HarnessLogo id={h.id} name={name} size={28} />
        </span>
        <span className="pk-agent-text">
          <span className="pk-agent-name">
            {name}
            {h.id === "kiro" && <span className="pk-tag is-accent">Recommended</span>}
          </span>
          <span className="pk-agent-note" title={h.installed ? h.signIn : h.install}>
            {h.id === "fake" ? (
              "Scripted turns, no model, nothing leaves this computer. For trying the app."
            ) : h.installed ? (
              h.signIn ? (
                <>
                  Installed. Sign in once with <code>{h.signIn}</code>
                </>
              ) : (
                "Installed."
              )
            ) : (
              <>
                Not installed. <code>{h.install}</code>
              </>
            )}
          </span>
        </span>
        <span className="pk-agent-pick" aria-hidden>
          {chosen ? <IconCheck size={14} /> : null}
        </span>
      </label>
    </li>
  );
}

function ModelAndEffort({ conversation, options, onOptions, view, save }: { conversation: Conversation | null; options: ConfigOption[]; onOptions(o: ConfigOption[]): void; view: SettingsView | null; save(p: Record<string, unknown>): Promise<void> }) {
  const [error, setError] = useState<string | null>(null);
  const shown = options.filter((o) => o.category === "model" || o.category === "thought_level");
  const change = async (o: ConfigOption, value: string) => {
    setError(null);
    try {
      if (value && conversation) onOptions(await api<ConfigOption[]>(`/api/conversations/${conversation.id}/options/${encodeURIComponent(o.id)}`, { method: "PUT", body: JSON.stringify({ value }) }));
      // New chats start with the same choice; "Default" leaves the agent's own.
      await save(o.category === "model" ? { model: value || null } : { effort: value || null });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const saved = (o: ConfigOption) => (o.category === "model" ? view?.model : view?.effort) ?? "";
  return (
    <section className="pk-card" aria-labelledby="set-model">
      <h2 id="set-model">Model and effort</h2>
      {shown.length === 0 ? (
        <p className="pk-muted">The agent lists its models when it starts. Send a message in a chat, then come back here.</p>
      ) : (
        <div className="pk-fields">
          {shown.map((o) => (
            <label key={o.id} className="pk-field">
              <span>{o.category === "model" ? "Model" : "Effort"}</span>
              <select value={saved(o)} onChange={(e) => void change(o, e.target.value)}>
                <option value="">Default ({o.choices.find((c) => c.value === o.value)?.name ?? o.value})</option>
                {o.choices.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
      )}
      {error && <p className="pk-step-error">{error}</p>}
    </section>
  );
}

function CapabilityKeys({ cap, onSave }: { cap: CapabilitySettings; onSave(patch: Record<string, unknown>): Promise<void> }) {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const Extra = slots.find((s) => s.id === cap.id)?.ui.settings;
  const keyed = cap.providers.filter((p) => p.keys.length > 0);
  const standin = cap.provider === "standin";
  const saveKeys = async (names: string[]) => {
    const keys = Object.fromEntries(names.filter((n) => drafts[n]).map((n) => [n, drafts[n]!]));
    if (!Object.keys(keys).length) return;
    await onSave({ keys });
    setDrafts({});
  };
  return (
    <div className="pk-cap" aria-label={cap.name}>
      <div className="pk-cap-head">
        <h3>{cap.name}</h3>
        <span className="pk-muted">{standin ? "Runs on its stand-in: no key is set, so nothing real is called." : `Uses ${cap.providers.find((p) => p.id === cap.provider)?.name ?? cap.provider}.`}</span>
      </div>
      {cap.problem && <p className="pk-error">{cap.problem}</p>}
      {keyed.length > 1 && (
        <label className="pk-field pk-field-inline">
          <span>Provider</span>
          <select value={cap.providers.some((p) => p.id === cap.provider) ? cap.provider : ""} onChange={(e) => void onSave({ providers: { [cap.id]: e.target.value || null } })}>
            <option value="">First with a key</option>
            {cap.providers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {keyed.map((p) => (
        <form
          key={p.id}
          className="pk-keys"
          onSubmit={(e) => {
            e.preventDefault();
            void saveKeys(p.keys.map((k) => k.name));
          }}
        >
          <div className="pk-keys-name">{p.name}</div>
          {p.keys.map((k) => (
            <label key={k.name} className="pk-key">
              <code>{k.name}</code>
              <input
                type="password"
                autoComplete="off"
                spellCheck={false}
                placeholder={k.source === "env" ? "From the environment" : k.hasKey ? "Saved, type to replace" : "Paste the key"}
                disabled={k.source === "env"}
                value={drafts[k.name] ?? ""}
                onChange={(e) => setDrafts((d) => ({ ...d, [k.name]: e.target.value }))}
              />
              <span className="pk-muted pk-key-source">{SOURCE[k.source]}</span>
              {k.source === "settings" && (
                <button type="button" className="pk-button pk-button-small" onClick={() => void onSave({ keys: { [k.name]: null } })}>
                  Remove
                </button>
              )}
            </label>
          ))}
          {p.keys.some((k) => drafts[k.name]) && (
            <button type="submit" className="pk-button is-primary pk-button-small">
              Save
            </button>
          )}
        </form>
      ))}
      {Extra && (
        <div className="pk-cap-extra">
          <Extra api={capApi(cap.id, true)} />
        </div>
      )}
    </div>
  );
}
