// The shell: conversation list | chat | side panel, or Settings in place of the chat and panel.
// The side panel shows the conversation's details, plus one tab per capability that has a panel
// (slots.ts). `?surface=notch` draws only the compact notch view (the macOS shell's panel).

import type { ConfigOption, Conversation } from "@polly-kit/agui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Chat } from "../chat/Chat.tsx";
import { api, capApi } from "./api.ts";
import { installDevHook, markReady, reportState } from "./devHook.ts";
import { Notch } from "./Notch.tsx";
import { Settings } from "./Settings.tsx";
import { appName, slots } from "./slots.ts";

const surface = new URLSearchParams(window.location.search).get("surface");

export function App() {
  const [conversations, setConversations] = useState<Conversation[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [options, setOptions] = useState<Record<string, ConfigOption[]>>({});
  const [panel, setPanel] = useState("details");
  const [view, setView] = useState<"chat" | "settings">("chat");
  const [error, setError] = useState<string | null>(null);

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

  const startNew = useCallback(async () => {
    const c = await api<Conversation>("/api/conversations", { method: "POST", body: "{}" });
    setConversations((list) => [c, ...(list ?? [])]);
    setSelected(c.id);
    setView("chat");
  }, []);

  // Once per page load (StrictMode runs effects twice in dev; one empty chat is enough).
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    void refresh().then((list) => {
      if (!list) return;
      if (list[0]) setSelected(list[0].id);
      else void startNew();
    });
  }, [refresh, startNew]);

  useEffect(() => {
    installDevHook((route) => {
      if (route === "new") void startNew();
      else if (route === "settings") setView("settings");
      else if (route === "chat") setView("chat");
      else if (route.startsWith("chat/")) {
        setSelected(route.slice(5));
        setView("chat");
      } else if (route.startsWith("panel/")) setPanel(route.slice(6));
    });
  }, [startNew]);
  useEffect(() => {
    reportState({ route: view, conversationId: selected, panel });
    if (conversations && selected) markReady();
  }, [conversations, selected, panel, view]);

  const current = conversations?.find((c) => c.id === selected) ?? null;
  const onOptions = useCallback((o: ConfigOption[]) => selected && setOptions((m) => ({ ...m, [selected]: o })), [selected]);
  const onActivity = useCallback(() => void refresh(), [refresh]);
  const tabs = useMemo(() => [{ id: "details", name: "Details" }, ...slots.filter((s) => s.ui.panel).map((s) => ({ id: s.id, name: s.name }))], []);
  const Panel = slots.find((s) => s.id === panel)?.ui.panel;
  const currentOptions = current ? (options[current.id] ?? current.options) : [];

  if (surface === "notch") return <Notch conversation={current} onActivity={onActivity} onOptions={onOptions} />;

  return (
    <div className="pk-app" data-view={view}>
      <nav className="pk-side" aria-label="Conversations">
        <div className="pk-brand">{appName}</div>
        <button type="button" className="pk-button is-primary pk-new" onClick={() => void startNew()}>
          New chat
        </button>
        <ul className="pk-convs">
          {(conversations ?? []).map((c) => (
            <li key={c.id}>
              <button
                type="button"
                className="pk-conv"
                aria-current={(view === "chat" && c.id === selected) || undefined}
                onClick={() => {
                  setSelected(c.id);
                  setView("chat");
                }}
              >
                <span className="pk-conv-title">{c.title}</span>
                {c.state === "stuck" && <span className="pk-failed">Stopped with an error</span>}
              </button>
            </li>
          ))}
        </ul>
        <button type="button" className="pk-conv pk-settings-link" aria-current={view === "settings" || undefined} onClick={() => setView("settings")}>
          Settings
        </button>
      </nav>

      {view === "settings" ? (
        <Settings conversation={current} options={currentOptions} onOptions={onOptions} />
      ) : (
        <>
          {current ? (
            <Chat key={current.id} conversation={current} onActivity={onActivity} onOptions={onOptions} />
          ) : (
            <main className="pk-chat pk-chat-blank">{error ? <div className="pk-error">Could not reach the app server: {error}</div> : null}</main>
          )}

          <aside className="pk-panel" aria-label="Side panel">
            {tabs.length > 1 && (
              <div className="pk-tabs" role="tablist">
                {tabs.map((t) => (
                  <button key={t.id} type="button" role="tab" aria-selected={t.id === panel} onClick={() => setPanel(t.id)}>
                    {t.name}
                  </button>
                ))}
              </div>
            )}
            {Panel && current ? <Panel conversationId={current.id} api={capApi(panel)} /> : current && <Details conversation={current} options={currentOptions} />}
          </aside>
        </>
      )}
    </div>
  );
}

const HARNESS_NAMES: Record<string, string> = { fake: "Practice agent", kiro: "Kiro CLI", "claude-code": "Claude Code", codex: "Codex CLI", cursor: "Cursor CLI", gemini: "Gemini CLI", opencode: "OpenCode", goose: "Goose" };
export const harnessName = (id: string): string => HARNESS_NAMES[id] ?? id;

function Details({ conversation, options }: { conversation: Conversation; options: ConfigOption[] }) {
  return (
    <div className="pk-details">
      <h2>Details</h2>
      <dl>
        <dt>Agent</dt>
        <dd>{harnessName(conversation.harness)}</dd>
        {options
          .filter((o) => o.category === "model" || o.category === "thought_level")
          .map((o) => (
            <div key={o.id} className="pk-dl-row">
              <dt>{o.name}</dt>
              <dd>{o.choices.find((c) => c.value === o.value)?.name ?? o.value}</dd>
            </div>
          ))}
        <dt>Started</dt>
        <dd>{new Date(conversation.createdAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}</dd>
      </dl>
      {conversation.state === "stuck" && conversation.error && <p className="pk-error">{conversation.error}</p>}
    </div>
  );
}
