// The self-hosted CopilotKit runtime, mounted in this server. It hosts one AG-UI agent, "acp",
// whose runs stream a conversation's session events as AG-UI events. The thread id is the
// conversation id. Nothing hosted is involved.

import { AbstractAgent, type BaseEvent, type Message, type RunAgentInput } from "@ag-ui/client";
import { CopilotRuntime, InMemoryAgentRunner } from "@copilotkit/runtime/v2";
import { createCopilotHonoHandler } from "@copilotkit/runtime/v2/hono";
import { createAgUiState, toAgUiEvents } from "@polly-kit/agui";
import { Observable } from "rxjs";
import type { Hub } from "./hub.ts";

export const AGENT_ID = "acp";
export const COPILOT_PATH = "/api/copilotkit";

const textOf = (m: Message | undefined): string => {
  if (!m || m.role !== "user") return "";
  if (typeof m.content === "string") return m.content;
  return m.content.map((p) => (p.type === "text" ? p.text : "")).join("");
};

export class AcpAgent extends AbstractAgent {
  hub: Hub;

  constructor(hub: Hub) {
    super({ agentId: AGENT_ID, description: "The coding agent this app talks to over ACP" });
    this.hub = hub;
  }

  run(input: RunAgentInput): Observable<BaseEvent> {
    return new Observable<BaseEvent>((out) => {
      const conversationId = input.threadId;
      const state = createAgUiState({ threadId: conversationId, runId: input.runId });
      const push = (events: BaseEvent[]) => {
        for (const e of events) out.next(e);
        if (state.finished) out.complete();
      };
      const last = [...input.messages].reverse().find((m) => m.role === "user");
      const text = textOf(last).trim();
      // Nothing new to say (a resume, or a message the store already has): an empty run.
      if (!text || !last || this.hub.hasItem(conversationId, last.id)) {
        push(toAgUiEvents({ type: "turn.start" }, state));
        push(toAgUiEvents({ type: "turn.end", stopReason: "end_turn" }, state));
        return;
      }
      if (!this.hub.has(conversationId)) this.hub.create({ id: conversationId });
      const unsubscribe = this.hub.subscribe(conversationId, (e) => push(toAgUiEvents(e, state)));
      this.hub.send(conversationId, text, last.id).catch((err: unknown) => {
        push(toAgUiEvents({ type: "state", state: "stuck", error: err instanceof Error ? err.message : String(err) }, state));
      });
      return unsubscribe;
    });
  }

  abortRun(): void {
    this.hub.cancel(this.threadId);
    super.abortRun();
  }

  clone(): AcpAgent {
    const copy = super.clone() as AcpAgent;
    copy.hub = this.hub;
    return copy;
  }
}

/** The runtime's Hono app; mount it with `app.route("/", copilotApp(hub))`. */
export function copilotApp(hub: Hub, origin: (origin: string) => string | null) {
  const runtime = new CopilotRuntime({
    agents: { [AGENT_ID]: new AcpAgent(hub) },
    runner: new InMemoryAgentRunner(),
    // One person on one machine: every request is theirs.
    identifyUser: () => ({ id: "local", name: "You" }),
  });
  return createCopilotHonoHandler({ runtime, basePath: COPILOT_PATH, cors: { origin } });
}
