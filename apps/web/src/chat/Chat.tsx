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
import { api, eventsSocket } from "../app/api.ts";
import { reportState } from "../app/devHook.ts";
import { ApprovalCard } from "./ApprovalCard.tsx";
import { Composer } from "./Composer.tsx";
import { RUNTIME_AGENT } from "./copilot.tsx";
import { Markdown } from "./Markdown.tsx";
import { PlanStrip } from "./PlanStrip.tsx";
import { StepsGroup } from "./Steps.tsx";

interface Props {
  conversation: Conversation;
  onActivity(): void;
  onOptions(options: ConfigOption[]): void;
}

const NEAR_BOTTOM = 48;

export function Chat({ conversation, onActivity, onOptions }: Props) {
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
      if (e.conversationId === id && e.type === "turn.start" && !agent.isRunning) setServerBusy(true);
    };
    return () => ws.close();
  }, [agent, id]);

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
  const answer = useCallback(async (approvalId: string, decision: string) => {
    await api(`/api/approvals/${approvalId}`, { method: "POST", body: JSON.stringify({ decision }) });
    setApprovals((list) => list.filter((a) => a.id !== approvalId));
  }, []);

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

  return (
    <main className="pk-chat" aria-label="Chat">
      <header className="pk-chat-head">
        <h1>{conversation.title}</h1>
      </header>
      <div className="pk-scroll" ref={scroller} onScroll={onScroll}>
        <div className="pk-thread">
          {loaded && blocks.length === 0 && !working && (
            <div className="pk-empty">
              <h2>What should the agent do?</h2>
              <p>It can read and change files in your project, run commands, and use this app's actions. It asks before anything risky.</p>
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
          {approvals.map((a) => (
            <ApprovalCard key={a.id} approval={a} answer={(d) => answer(a.id, d)} />
          ))}
          {error && (
            <div className="pk-error" role="alert">
              {error}
            </div>
          )}
        </div>
      </div>
      <footer className="pk-chat-foot">
        {plan && <PlanStrip plan={plan} />}
        <Composer working={working} onSend={(t) => void send(t)} onStop={stop} />
      </footer>
    </main>
  );
}
