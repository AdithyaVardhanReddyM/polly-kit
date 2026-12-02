// One conversation. CopilotKit's agent for it (a private proxy to the runtime's "acp" agent,
// pinned to this conversation's thread) holds the AG-UI messages: the snapshot from the server
// when it opens, then whatever each run streams. The chat reads them back as blocks.

import type { CustomEvent } from "@ag-ui/core";
import { useAgent, UseAgentUpdate, useCopilotKit } from "@copilotkit/react-core/v2/headless";
import {
  AGENT_OPTIONS,
  APPROVAL_REQUESTED,
  APPROVAL_RESOLVED,
  type Approval,
  type ConfigOption,
  type Conversation,
  chatBlocks,
  latestPlan,
} from "@polly-kit/agui";
import type { Message } from "@ag-ui/core";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { HarnessStatus } from "../app/App.tsx";
import { api, eventsSocket } from "../app/api.ts";
import { reportState } from "../app/devHook.ts";
import { useHotkeys } from "../app/hotkeys.ts";
import { appStarters } from "../app/slots.ts";
import { DitherField, DitherMark } from "../ui/Dither.tsx";
import { HarnessLogo, harnessName } from "../ui/HarnessLogo.tsx";
import { IconPanel } from "../ui/icons.tsx";
import { ApprovalCard } from "./ApprovalCard.tsx";
import { Composer } from "./Composer.tsx";
import { RUNTIME_AGENT } from "./copilot.tsx";
import { Markdown } from "./Markdown.tsx";
import { PlanStrip } from "./PlanStrip.tsx";
import { StepsGroup } from "./Steps.tsx";

interface Props {
  conversation: Conversation;
  /** The conversation's agent, when the app knows it (not in the notch). */
  harness?: HarnessStatus | null;
  onActivity(): void;
  onOptions(options: ConfigOption[]): void;
  panelOpen?: boolean;
  onTogglePanel?(): void;
}

/** What the practice agent can show, one scripted turn each. */
const PRACTICE_STARTERS = [
  { label: "Take the tour", prompt: "Tour: show me every part of a turn", note: "Plan, steps, an approval and a diff in one turn" },
  { label: "Make a plan", prompt: "Plan a small change", note: "A plan that moves" },
  { label: "Run a command", prompt: "Tool: list the files here", note: "A step with output" },
  { label: "Write a file", prompt: "Write notes.md", note: "Asks before it writes" },
];

/** An answered ask, kept as a one-line receipt until the turn ends. */
interface Receipt {
  id: string;
  title: string;
  answer: string;
  allowed: boolean;
}

const NEAR_BOTTOM = 48;

export function Chat({ conversation, harness = null, onActivity, onOptions, panelOpen = true, onTogglePanel }: Props) {
  const id = conversation.id;
  const { copilotkit } = useCopilotKit();
  const { agent, isReady } = useAgent({
    agentId: `chat-${id}`,
    runtimeAgentId: RUNTIME_AGENT,
    threadId: id,
    updates: [UseAgentUpdate.OnMessagesChanged, UseAgentUpdate.OnRunStatusChanged],
  });
  const [loaded, setLoaded] = useState(false);
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [error, setError] = useState<string | null>(conversation.state === "stuck" ? (conversation.error ?? null) : null);
  const [serverBusy, setServerBusy] = useState(conversation.state === "working" || conversation.state === "needs_you");
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [queued, setQueued] = useState<string[]>([]);

  // The snapshot: what the server has for this conversation, and the asks still waiting.
  useEffect(() => {
    if (!isReady) return;
    let live = true;
    void Promise.all([api<{ messages: Message[] }>(`/api/conversations/${id}`), api<Approval[]>("/api/approvals")]).then(
      ([snap, waiting]) => {
        if (!live) return;
        if (!agent.isRunning) agent.setMessages(snap.messages);
        setApprovals(waiting.filter((a) => a.conversationId === id));
        setLoaded(true);
      },
      (e: unknown) => live && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
  }, [agent, id, isReady]);

  // Approvals, options and errors arrive as AG-UI events during a run.
  useEffect(() => {
    const sub = agent.subscribe({
      onCustomEvent: ({ event }: { event: CustomEvent }) => {
        if (event.name === APPROVAL_REQUESTED || event.name === APPROVAL_RESOLVED) {
          const a = event.value as Approval;
          setApprovals((list) => [...list.filter((x) => x.id !== a.id), ...(a.status === "waiting" ? [a] : [])]);
        } else if (event.name === AGENT_OPTIONS) onOptions(event.value as ConfigOption[]);
      },
      onRunErrorEvent: ({ event }) => setError(event.message),
      onRunInitialized: () => setError(null),
      onRunFinalized: () => {
        setServerBusy(false);
        setReceipts([]);
        onActivity();
      },
    });
    return () => sub.unsubscribe();
  }, [agent, id, onActivity, onOptions]);

  // A turn this page did not start (a voice message, another window): the events socket says it
  // began, then the store is followed until it ends.
  useEffect(() => {
    const ws = eventsSocket();
    ws.onmessage = (m) => {
      const e = JSON.parse(String(m.data)) as { type: string; conversationId?: string };
      if (e.conversationId !== id || e.type !== "turn.start") return;
      onActivity(); // the server has the new title and state now
      if (!agent.isRunning) setServerBusy(true);
    };
    return () => ws.close();
  }, [agent, id, onActivity]);

  // shortcut: following a turn polls the store every 1.5 s; stream it from the socket if that is too slow.
  useEffect(() => {
    if (!serverBusy || agent.isRunning) return;
    const t = setInterval(() => {
      void api<{ conversation: Conversation; messages: Message[] }>(`/api/conversations/${id}`).then((snap) => {
        if (agent.isRunning) return;
        agent.setMessages(snap.messages);
        if (snap.conversation.state !== "working" && snap.conversation.state !== "needs_you") setServerBusy(false);
      });
    }, 1500);
    return () => clearInterval(t);
  }, [agent, id, serverBusy]);

  const working = agent.isRunning || serverBusy;
  const messages = agent.messages;
  const blocks = useMemo(() => chatBlocks(messages, { busy: working }), [messages, working]);
  const plan = useMemo(() => latestPlan(messages), [messages]);

  useEffect(() => reportState({ conversationId: id, items: messages.length, approvals: approvals.length }), [id, messages.length, approvals.length]);

  const send = useCallback(
    async (text: string) => {
      setError(null);
      agent.addMessage({ id: crypto.randomUUID(), role: "user", content: text });
      onActivity();
      try {
        await copilotkit.runAgent({ agent });
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    },
    [agent, copilotkit, onActivity],
  );
  const stop = useCallback(() => void api(`/api/conversations/${id}/cancel`, { method: "POST" }).catch(() => {}), [id]);
  const answer = useCallback(async (approval: Approval, decision: string) => {
    await api(`/api/approvals/${approval.id}`, { method: "POST", body: JSON.stringify({ decision }) });
    setApprovals((list) => list.filter((a) => a.id !== approval.id));
    const option = approval.options.find((o) => o.id === decision);
    setReceipts((list) => [...list, { id: approval.id, title: approval.title, answer: option?.label ?? decision, allowed: !!option?.kind.startsWith("allow") }]);
  }, []);

  // Messages written while the agent works wait here and go as one follow-up when it stops.
  const queue = useCallback((text: string) => setQueued((q) => [...q, text]), []);
  useEffect(() => {
    if (working || queued.length === 0) return;
    const text = queued.join("\n\n");
    setQueued([]);
    void send(text);
  }, [working, queued, send]);

  useHotkeys({ stop: () => (working ? stop() : false) });

  // Keep the newest output in view unless the reader scrolled up.
  const scroller = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && follow.current) el.scrollTop = el.scrollHeight;
  }, [blocks, approvals]);
  const onScroll = () => {
    const el = scroller.current;
    if (el) follow.current = el.scrollHeight - el.clientHeight - el.scrollTop <= NEAR_BOTTOM;
  };

  const practice = conversation.harness === "fake";
  const starters = practice ? PRACTICE_STARTERS : appStarters.map((s) => ({ ...s, note: "" }));
  const model = conversation.options.find((o) => o.category === "model");
  const modelName = model ? (model.choices.find((c) => c.value === model.value)?.name ?? model.value) : null;
  const agentName = harnessName(conversation.harness);
  const missing = harness && !harness.installed ? harness : null;
  const empty = loaded && blocks.length === 0 && !working;

  return (
    <main className="pk-chat" aria-label="Chat">
      <header className="pk-chat-head">
        <h1>{conversation.title}</h1>
        <div className="pk-chat-tools">
          <span className="pk-agent-chip" title={`${agentName}${modelName ? ` · ${modelName}` : ""}`}>
            <HarnessLogo id={conversation.harness} name={agentName} size={16} />
            <span>{agentName}</span>
            {modelName && <span className="pk-agent-chip-model">{modelName}</span>}
          </span>
          {onTogglePanel && !panelOpen && (
            <button type="button" className="pk-icon-button" aria-label="Show the side panel" title="Show the side panel" onClick={onTogglePanel}>
              <IconPanel />
            </button>
          )}
        </div>
      </header>
      <div className="pk-scroll" ref={scroller} onScroll={onScroll}>
        <div className="pk-thread">
          {empty && (
            <div className="pk-empty">
              <div className="pk-empty-art">
                <DitherField cell={5} live />
                <span className="pk-empty-mark">
                  <DitherMark size={56} cell={4} />
                </span>
              </div>
              <h2>What should the agent do?</h2>
              <p>
                {practice
                  ? "This is the practice agent: scripted turns, no model, nothing leaves your computer. Pick one to see each part of the chat."
                  : `${agentName} can read and change files in its workspace folder, run commands, and use this app's actions. It asks before anything risky.`}
              </p>
              {starters.length > 0 && (
                <ul className="pk-starters">
                  {starters.map((st) => (
                    <li key={st.label}>
                      <button type="button" className="pk-starter" onClick={() => void send(st.prompt)} disabled={!!missing}>
                        <strong>{st.label}</strong>
                        {st.note && <span>{st.note}</span>}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {blocks.map((b) =>
            b.kind === "user" ? (
              <div key={b.id} className="pk-user">
                <p>{b.text}</p>
              </div>
            ) : b.kind === "reply" ? (
              <div key={b.id} className="pk-reply">
                <Markdown text={b.text} />
              </div>
            ) : (
              <StepsGroup key={b.id} block={b} />
            ),
          )}
          {receipts.map((r) => (
            <div key={r.id} className="pk-receipt" data-allowed={r.allowed || undefined}>
              <span className="pk-receipt-answer">{r.answer}</span>
              <span className="pk-receipt-title">{r.title}</span>
            </div>
          ))}
          {approvals.map((a) => (
            <ApprovalCard key={a.id} approval={a} answer={(d) => answer(a, d)} />
          ))}
          {error && (
            <div className="pk-error" role="alert">
              {error}
            </div>
          )}
        </div>
      </div>
      <footer className="pk-chat-foot">
        {missing && (
          <div className="pk-notice" role="status">
            <HarnessLogo id={missing.id} name={agentName} size={20} />
            <div>
              <strong>{agentName} is not installed on this computer.</strong>
              <span>
                Install it with <code>{missing.install}</code>
                {missing.signIn && (
                  <>
                    , sign in with <code>{missing.signIn}</code>
                  </>
                )}
                , then start a new chat. Or pick another agent in Settings.
              </span>
            </div>
          </div>
        )}
        {plan && <PlanStrip plan={plan} />}
        <Composer
          working={working}
          waiting={approvals.length > 0}
          queued={queued}
          onUnqueue={(i) => setQueued((q) => q.filter((_, k) => k !== i))}
          onSend={(t) => void send(t)}
          onQueue={queue}
          onStop={stop}
          disabled={!!missing}
        />
      </footer>
    </main>
  );
}
