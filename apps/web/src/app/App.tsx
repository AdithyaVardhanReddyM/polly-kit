// The shell: conversation list | chat | side panel, or Settings in place of the chat and panel.
// The side panel shows the conversation's details, plus one tab per capability that has a panel
// (slots.ts). `?surface=notch` draws only the compact notch view (the macOS shell's panel).

import type { ConfigOption, Conversation } from "@polly-kit/agui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Chat } from "../chat/Chat.tsx";
import { DitherMark } from "../ui/Dither.tsx";
import { HarnessLogo, harnessName } from "../ui/HarnessLogo.tsx";
import { IconPanel, IconPlus, IconSettings, IconTrash } from "../ui/icons.tsx";
import { api, capApi } from "./api.ts";
import { installDevHook, markReady, reportState } from "./devHook.ts";
import { HOTKEYS, keysOf, useHotkeys } from "./hotkeys.ts";
import { Notch } from "./Notch.tsx";
import { Settings } from "./Settings.tsx";
import { appName, appTagline, slots } from "./slots.ts";

export { harnessName };

const surface = new URLSearchParams(window.location.search).get("surface");

/** What the app knows about the agents on this computer (GET /api/harnesses). */
export interface HarnessStatus {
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

const STATE_WORD: Record<string, string> = { working: "Working", needs_you: "Needs you", stuck: "Stopped with an error" };

function ago(ms: number): string {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return "Just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(ms).toLocaleDateString([], { month: "short", day: "numeric" });
}

export function App() {
  const [conversations, setConversations] = useState<Conversation[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [options, setOptions] = useState<Record<string, ConfigOption[]>>({});
  const [panel, setPanel] = useState("details");
  const [panelOpen, setPanelOpen] = useState(true);
  const [view, setView] = useState<"chat" | "settings">("chat");
  const [error, setError] = useState<string | null>(null);
  const [harnesses, setHarnesses] = useState<HarnessStatus[]>([]);

  const refresh = useCallback(async () => {
    try {
      const list = await api<Conversation[]>("/api/conversations");
      setConversations(list);
      setError(null);
      return list;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }, []);

  const loadHarnesses = useCallback(() => {
    void api<HarnessStatus[]>("/api/harnesses").then(setHarnesses, () => {});
  }, []);

  const startNew = useCallback(async () => {
    const c = await api<Conversation>("/api/conversations", { method: "POST", body: "{}" });
    setConversations((list) => [c, ...(list ?? [])]);
    setSelected(c.id);
    setView("chat");
  }, []);

  // Deleting asks twice: the first click arms the button for a few seconds.
  const [arming, setArming] = useState<string | null>(null);
  const remove = useCallback(
    async (id: string) => {
      if (arming !== id) {
        setArming(id);
        setTimeout(() => setArming((a) => (a === id ? null : a)), 3000);
        return;
      }
      setArming(null);
      try {
        await api(`/api/conversations/${id}`, { method: "DELETE" });
        const list = (await refresh()) ?? [];
        if (list.length === 0) void startNew();
        else if (id === selected) setSelected(list[0]!.id);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    },
    [arming, refresh, selected, startNew],
  );

  // Once per page load (StrictMode runs effects twice in dev; one empty chat is enough).
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    loadHarnesses();
    void refresh().then((list) => {
      if (!list) return;
      if (list[0]) setSelected(list[0].id);
      else void startNew();
    });
  }, [refresh, startNew, loadHarnesses]);

  useEffect(() => {
    installDevHook((route) => {
      if (route === "new") void startNew();
      else if (route === "settings") setView("settings");
      else if (route === "chat") setView("chat");
      else if (route.startsWith("chat/")) {
        setSelected(route.slice(5));
        setView("chat");
      } else if (route.startsWith("panel/")) {
        setPanel(route.slice(6));
        setPanelOpen(true);
      }
    });
  }, [startNew]);
  useEffect(() => {
    reportState({ route: view, conversationId: selected, panel });
    if (conversations && selected) markReady();
  }, [conversations, selected, panel, view]);

  useHotkeys({
    "new-chat": () => void startNew(),
    settings: () => setView((v) => (v === "settings" ? "chat" : "settings")),
    "toggle-panel": () => {
      if (view !== "chat") return false;
      setPanelOpen((o) => !o);
    },
  });

  const current = conversations?.find((c) => c.id === selected) ?? null;
  const onOptions = useCallback((o: ConfigOption[]) => selected && setOptions((m) => ({ ...m, [selected]: o })), [selected]);
  const onActivity = useCallback(() => void refresh(), [refresh]);
  const tabs = useMemo(() => [{ id: "details", name: "Details" }, ...slots.filter((s) => s.ui.panel).map((s) => ({ id: s.id, name: s.name }))], []);
  const Panel = slots.find((s) => s.id === panel)?.ui.panel;
  const currentOptions = current ? (options[current.id] ?? current.options) : [];
  const anyWorking = (conversations ?? []).some((c) => c.state === "working");
  const defaultHarness = harnesses.find((h) => h.isDefault) ?? null;
  const harnessOf = (id: string | undefined) => harnesses.find((h) => h.id === id) ?? null;
  const newChatKeys = keysOf(HOTKEYS.find((h) => h.id === "new-chat")!);

  if (surface === "notch") return <Notch conversation={current} onActivity={onActivity} onOptions={onOptions} />;

  return (
    <div className="pk-app" data-view={view} data-panel={panelOpen ? "open" : "closed"}>
      <nav className="pk-side" aria-label="Conversations">
        <header className="pk-brand">
          <span className="pk-brand-mark">
            <DitherMark size={28} live={anyWorking} />
          </span>
          <span className="pk-brand-text">
            <strong>{appName}</strong>
            {appTagline && <span>{appTagline}</span>}
          </span>
        </header>

        <button type="button" className="pk-new" onClick={() => void startNew()}>
          <IconPlus />
          <span>New chat</span>
          <kbd className="pk-kbd">{newChatKeys.join("")}</kbd>
        </button>

        <div className="pk-side-label">Chats</div>
        <ul className="pk-convs">
          {(conversations ?? []).map((c) => {
            const word = STATE_WORD[c.state];
            return (
              <li key={c.id} className="pk-conv-row">
                <button
                  type="button"
                  className="pk-conv"
                  data-state={c.state}
                  aria-current={(view === "chat" && c.id === selected) || undefined}
                  onClick={() => {
                    setSelected(c.id);
                    setView("chat");
                  }}
                >
                  <span className="pk-conv-title">{c.title}</span>
                  <span className="pk-conv-sub">
                    <HarnessLogo id={c.harness} name={harnessName(c.harness)} size={12} />
                    <span className={word ? "pk-conv-state" : undefined}>{word ?? ago(c.createdAt)}</span>
                  </span>
                </button>
                <button
                  type="button"
                  className="pk-conv-delete"
                  data-armed={arming === c.id || undefined}
                  aria-label={arming === c.id ? `Click again to delete ${c.title}` : `Delete ${c.title}`}
                  title={arming === c.id ? "Click again to delete" : "Delete"}
                  onClick={() => void remove(c.id)}
                >
                  {arming === c.id ? "Delete?" : <IconTrash size={14} />}
                </button>
              </li>
            );
          })}
        </ul>

        <footer className="pk-side-foot">
          <button type="button" className="pk-conv pk-settings-link" aria-current={view === "settings" || undefined} onClick={() => setView("settings")}>
            <IconSettings />
            <span>Settings</span>
          </button>
          {defaultHarness && (
            <div className="pk-side-agent" title={defaultHarness.installed ? `New chats use ${harnessName(defaultHarness.id)}` : `${harnessName(defaultHarness.id)} is not installed`}>
              <HarnessLogo id={defaultHarness.id} name={harnessName(defaultHarness.id)} size={16} />
              <span>{harnessName(defaultHarness.id)}</span>
              {!defaultHarness.installed && <span className="pk-side-agent-warn">Not installed</span>}
            </div>
          )}
        </footer>
      </nav>

      {view === "settings" ? (
        <Settings conversation={current} options={currentOptions} onOptions={onOptions} onChanged={loadHarnesses} />
      ) : (
        <>
          {current ? (
            <Chat
              key={current.id}
              conversation={current}
              harness={harnessOf(current.harness)}
              onActivity={onActivity}
              onOptions={onOptions}
              panelOpen={panelOpen}
              onTogglePanel={() => setPanelOpen((o) => !o)}
            />
          ) : (
            <main className="pk-chat pk-chat-blank">
              {error ? (
                <div className="pk-offline" role="alert">
                  <DitherMark size={40} />
                  <h2>Can't reach the app server</h2>
                  <p>{error}</p>
                  <p className="pk-muted">
                    Start it with <code>pnpm dev</code>, then reload.
                  </p>
                </div>
              ) : null}
            </main>
          )}

          {panelOpen && (
            <aside className="pk-panel" aria-label="Side panel">
              <div className="pk-panel-head">
                {tabs.length > 1 ? (
                  <div className="pk-tabs" role="tablist">
                    {tabs.map((t) => (
                      <button key={t.id} type="button" role="tab" aria-selected={t.id === panel} onClick={() => setPanel(t.id)}>
                        {t.name}
                      </button>
                    ))}
                  </div>
                ) : (
                  <span className="pk-panel-title">Details</span>
                )}
                <button type="button" className="pk-icon-button" aria-label="Hide the side panel" title="Hide the side panel" onClick={() => setPanelOpen(false)}>
                  <IconPanel />
                </button>
              </div>
              <div className="pk-panel-body">
                {Panel && current ? <Panel conversationId={current.id} api={capApi(panel)} /> : current && <Details conversation={current} options={currentOptions} />}
              </div>
            </aside>
          )}
        </>
      )}
    </div>
  );
}

function Details({ conversation, options }: { conversation: Conversation; options: ConfigOption[] }) {
  const name = harnessName(conversation.harness);
  const shown = options.filter((o) => o.category === "model" || o.category === "thought_level");
  return (
    <div className="pk-details">
      <div className="pk-details-agent">
        <HarnessLogo id={conversation.harness} name={name} size={32} />
        <div>
          <strong>{name}</strong>
          <span>{conversation.harness === "fake" ? "Scripted, no model" : "Runs on this computer over ACP"}</span>
        </div>
      </div>
      <dl className="pk-dl">
        {shown.map((o) => (
          <div key={o.id} className="pk-dl-row">
            <dt>{o.category === "model" ? "Model" : "Effort"}</dt>
            <dd>{o.choices.find((c) => c.value === o.value)?.name ?? o.value}</dd>
          </div>
        ))}
        <div className="pk-dl-row">
          <dt>State</dt>
          <dd>{STATE_WORD[conversation.state] ?? "Ready"}</dd>
        </div>
        <div className="pk-dl-row">
          <dt>Started</dt>
          <dd>{new Date(conversation.createdAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}</dd>
        </div>
      </dl>
      {conversation.state === "stuck" && conversation.error && <p className="pk-error">{conversation.error}</p>}
      <p className="pk-details-note">
        The agent works in its own workspace folder with its own sign-in. Your app's keys stay with the server; anything risky asks you first.
      </p>
    </div>
  );
}
