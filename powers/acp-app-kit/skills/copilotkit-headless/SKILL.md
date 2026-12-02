---
name: "copilotkit-headless"
description: "Optionally use CopilotKit headless (v2) in a React harness app to hold AG-UI agents and render tool calls with your own components, with no Copilot Runtime and no network calls of its own. Use when a React front end of an ACP app wants CopilotKit's agent state and tool-call renderers."
license: "MIT"
metadata:
  author: "AdithyaVardhanReddyM"
  version: "1.0.0"
---

# CopilotKit, headless (optional)

## Overview

CopilotKit can hold one AG-UI agent per harness agent and draw each tool call by name with
your components. Use only its headless parts. Your backend is the agent, so you need no
Copilot Runtime.

Checked 2026-12-01: `@copilotkit/react-core` 1.90.2, `@ag-ui/client` and `@ag-ui/core` 1.0.5.

**Skip CopilotKit if** you are not on React, or your chat is simple. The `ag-ui-mapping`
skill alone is enough.

## Step-by-Step Guide

### 1. Install, pinned

```bash
pnpm add @copilotkit/react-core@1.90.2 @ag-ui/client@1.0.5 @ag-ui/core@1.0.5 rxjs
```

Keep exactly one copy of `@ag-ui/client` in the tree (`pnpm why @ag-ui/client`). Polly kept
zod on 3.25 so CopilotKit and AG-UI share one `@ag-ui/client`.

### 2. One AG-UI agent per harness agent

```ts
import { AbstractAgent, type BaseEvent, EventType, type Message, type RunAgentInput } from "@ag-ui/client";
import { Observable } from "rxjs";

export class HarnessAgent extends AbstractAgent {
  constructor(readonly appId: string, private send: (id: string, text: string) => Promise<void>) {
    super({ agentId: appId, description: "An agent on the user's harness" });
  }
  sync(messages: Message[]): void { this.setMessages(messages); } // from your ACP -> AG-UI mapping
  run(input: RunAgentInput): Observable<BaseEvent> {
    return new Observable<BaseEvent>((out) => {
      const last = [...input.messages].reverse().find((m) => m.role === "user");
      const text = typeof last?.content === "string" ? last.content.trim() : "";
      out.next({ type: EventType.RUN_STARTED, threadId: input.threadId, runId: input.runId } as BaseEvent);
      const done = () => { out.next({ type: EventType.RUN_FINISHED, threadId: input.threadId, runId: input.runId } as BaseEvent); out.complete(); };
      if (!text) done(); else this.send(this.appId, text).then(done, (e: unknown) => out.error(e));
    });
  }
  clone(): HarnessAgent { const c = new HarnessAgent(this.appId, this.send); c.setMessages(this.messages); return c; }
}
```

### 3. A core with no runtime, your renderers

```tsx
import { CopilotKitContext, CopilotKitCoreReact, EMPTY_SET } from "@copilotkit/react-core/v2/context";
import { useAgent, useRenderToolCall } from "@copilotkit/react-core/v2/headless";

const core = new CopilotKitCoreReact({ renderToolCalls: RENDERERS }); // one renderer per tool name
core.addAgent__unsafe_dev_only({ id, agent: new HarnessAgent(id, send) });

<CopilotKitContext.Provider value={{ copilotkit: core, executingToolCallIds: EMPTY_SET, showIntelligenceIndicator: false }}>
  {children}
</CopilotKitContext.Provider>
```

Register renderers by the tool names your mapping makes (`acp_edit`, `acp_execute`,
`myapp_ui_table`).

## Do

| Do | Why |
| --- | --- |
| Headless only; your own components and CSS | Your app's look, smaller bundle |
| Messages flow from your store into `sync` | Turns started elsewhere show too |
| Pin exact versions | APIs move between minors |

## Don't

| Don't | Why |
| --- | --- |
| Add a Copilot Runtime URL | The harness is the agent; no extra server |
| Load CopilotKit's stylesheet or UI | Clashes with your design |
| Let two `@ag-ui/client` versions in | Type and runtime mismatches |
