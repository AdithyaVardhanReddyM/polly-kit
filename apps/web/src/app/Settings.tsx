// Settings: which agent new chats use (Kiro first), model and effort from what the agent
// reports, and keys per capability. A key is never sent back; only whether it is set and where
// it comes from. A capability without its keys runs on its stand-in, said here in words only.

import type { ConfigOption, Conversation } from "@polly-kit/agui";
import { useCallback, useEffect, useState } from "react";
import { api, capApi } from "./api.ts";
import { slots } from "./slots.ts";

interface HarnessStatus {
  id: string;
  name: string;
  installed: boolean;
  path?: string;
  command: string[];
  install: string;
  signIn: string;
  keyEnv: string[];
  isDefault: boolean;
}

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
  capabilities: CapabilitySettings[];
}

const SOURCE: Record<KeyState["source"], string> = { env: "Set in the environment", settings: "Saved", none: "Not set" };

interface Props {
  conversation: Conversation | null;
  options: ConfigOption[];
  onOptions(options: ConfigOption[]): void;
}

export function Settings({ conversation, options, onOptions }: Props) {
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
        <div className="pk-settings-body">
          {error && (
            <div className="pk-error" role="alert">
              {error}
            </div>
          )}
          <section className="pk-card" aria-labelledby="set-agent">
            <h2 id="set-agent">Agent</h2>
            <p className="pk-muted">New chats use this agent. It runs on this computer with its own sign-in; the app never sees your account.</p>
            <ul className="pk-rows">
              {(harnesses ?? []).map((h) => (
                <AgentRow key={h.id} h={h} chosen={view?.harness === h.id} onChoose={() => void save({ harness: h.id })} />
              ))}
            </ul>
          </section>

          <ModelAndEffort conversation={conversation} options={options} onOptions={onOptions} view={view} save={save} />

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
        </div>
      </div>
    </main>
  );
}

function AgentRow({ h, chosen, onChoose }: { h: HarnessStatus; chosen: boolean; onChoose(): void }) {
  const name = h.id === "fake" ? "Practice agent" : h.name;
  return (
    <li className="pk-row" data-chosen={chosen || undefined}>
      <label className="pk-row-main">
        <input type="radio" name="harness" checked={chosen} disabled={!h.installed} onChange={onChoose} />
        <span className="pk-row-title">{name}</span>
        {h.id === "fake" && <span className="pk-muted">Scripted replies, no model. For trying the app.</span>}
      </label>
      {h.installed
        ? h.signIn && (
            <span className="pk-muted pk-row-note">
              Sign in once with <code>{h.signIn}</code>
            </span>
          )
        : (
            <span className="pk-row-note">
              <span className="pk-muted">Not installed. Install with </span>
              <code>{h.install}</code>
            </span>
          )}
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
