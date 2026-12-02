// A stand-in ACP agent for tests and stand-in runs: no model, no account, no network.
//
//   node --import tsx packages/acp/src/fake-agent.ts      (or fakeAgentCommand())
//
// It acts out the first word of the last line of each prompt:
//   reply / echo / anything else   "Echo: <text>"
//   think          a thought, then a reply
//   plan           a three-step plan, then the same plan updated, then a reply
//   tool           a shell step (`ls`): pending -> in_progress -> completed with output
//   write <path>   asks permission; allowed -> a diff and "Wrote <path>.", else "Did not write <path>."
//   dangle         starts a tool step and never finishes it
//   ext            calls an extension method on the client, reports the answer
//   config         says the current model, effort and mode
//   lines          says how many lines the prompt had (shows the preamble went out)
//   stop <reason>  ends the turn with that stop reason (refusal, max_tokens, ...)
//   empty          ends the turn with no reply
//   fail           the prompt fails with an internal error
//   auth           the prompt fails like a signed-out harness (auth_required)
//   crash          says a word, then the process exits mid-turn
//   slow           replies after 30 s; stops early on cancel
//   hang           ignores cancel (for the kill-after-grace path)
// It offers `model` (fast-1, deep-2) and `effort` (low, medium, high) config options and two
// session modes (plan, build), like real harnesses do.

import { Readable, Writable } from "node:stream";
import { pathToFileURL } from "node:url";
import * as acp from "@agentclientprotocol/sdk";

export { fakeAgentCommand } from "./fake-agent-command.ts";

const MODELS = [
  ["fast-1", "Fast 1"],
  ["deep-2", "Deep 2"],
] as const;
const EFFORTS = ["low", "medium", "high"];

function main(): void {
  let model = "fast-1";
  let effort = "medium";
  let mode = "build";
  const cancelled = new Set<string>();
  let n = 0;

  const options = (): acp.SessionConfigOption[] => [
    { id: "model", name: "Model", category: "model", type: "select", currentValue: model, options: MODELS.map(([value, name]) => ({ value, name })) },
    { id: "effort", name: "Reasoning effort", category: "thought_level", type: "select", currentValue: effort, options: EFFORTS.map((e) => ({ value: e, name: e[0]!.toUpperCase() + e.slice(1) })) },
  ];
  const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

  const app = acp
    .agent({ name: "fake-agent" })
    .onRequest(acp.methods.agent.initialize, (ctx) => ({
      protocolVersion: Math.min(ctx.params.protocolVersion, acp.PROTOCOL_VERSION),
      agentCapabilities: { promptCapabilities: { image: true } },
      agentInfo: { name: "fake-agent", title: "Fake agent", version: "1.0.0" },
      authMethods: [],
    }))
    .onRequest(acp.methods.agent.session.new, () => {
      n += 1;
      return {
        sessionId: `fake-${process.pid}-${n}`,
        configOptions: options(),
        modes: { currentModeId: mode, availableModes: [{ id: "plan", name: "Plan" }, { id: "build", name: "Build" }] },
      };
    })
    .onRequest(acp.methods.agent.session.setConfigOption, (ctx) => {
      const p = ctx.params;
      if (p.configId === "model" && typeof p.value === "string") model = p.value;
      else if (p.configId === "effort" && typeof p.value === "string") effort = p.value;
      else throw acp.RequestError.invalidParams({ configId: p.configId });
      return { configOptions: options() };
    })
    .onRequest(acp.methods.agent.session.setMode, async (ctx) => {
      mode = ctx.params.modeId;
      await ctx.client.notify(acp.methods.client.session.update, { sessionId: ctx.params.sessionId, update: { sessionUpdate: "current_mode_update", currentModeId: mode } });
      return {};
    })
    .onNotification(acp.methods.agent.session.cancel, (ctx) => {
      cancelled.add(ctx.params.sessionId);
    })
    .onRequest(acp.methods.agent.session.prompt, async (ctx) => {
      const sessionId = ctx.params.sessionId;
      const client = ctx.client;
      cancelled.delete(sessionId);
      const update = (u: acp.SessionUpdate): Promise<void> => client.notify(acp.methods.client.session.update, { sessionId, update: u });
      const say = async (text: string): Promise<void> => {
        for (const word of text.split(" ")) await update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: `${word} ` } });
      };
      const text = ctx.params.prompt
        .map((b) => (b.type === "text" ? b.text : ""))
        .join(" ")
        .trim();
      const ask = text.split("\n").pop()?.trim() ?? "";
      const [word = "", ...rest] = ask.split(" ");
      const arg = rest.join(" ").trim();
      const tid = (): string => `t-${Math.random().toString(36).slice(2, 8)}`;

      switch (word.toLowerCase()) {
        case "think":
          await update({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "Thinking it " } });
          await update({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "over." } });
          await say("Done thinking.");
          break;
        case "plan": {
          const entries = (second: boolean): acp.PlanEntry[] => [
            { content: "Read the code", priority: "high", status: "completed" },
            { content: "Make the change", priority: "high", status: second ? "completed" : "in_progress" },
            { content: "Run the tests", priority: "medium", status: second ? "in_progress" : "pending" },
          ];
          await update({ sessionUpdate: "plan", entries: entries(false) });
          await update({ sessionUpdate: "plan", entries: entries(true) });
          await say("Plan is up.");
          break;
        }
        case "tool": {
          const id = tid();
          await update({ sessionUpdate: "tool_call", toolCallId: id, title: "List files", kind: "execute", status: "pending", rawInput: { command: ["ls", "-1"] } });
          await update({ sessionUpdate: "tool_call_update", toolCallId: id, status: "in_progress" });
          await update({
            sessionUpdate: "tool_call_update",
            toolCallId: id,
            status: "completed",
            content: [{ type: "content", content: { type: "text", text: "```\na.txt\nb.txt\n```" } }],
          });
          await say("Found 2 files.");
          break;
        }
        case "write": {
          const path = arg || "notes.md";
          const id = tid();
          await update({ sessionUpdate: "tool_call", toolCallId: id, title: `Write ${path}`, kind: "edit", status: "pending", locations: [{ path }] });
          const answer = await client.request(acp.methods.client.session.requestPermission, {
            sessionId,
            toolCall: { toolCallId: id, title: `Write ${path}`, kind: "edit", rawInput: { path } },
            options: [
              { optionId: "allow", name: "Allow", kind: "allow_once" },
              { optionId: "allow-always", name: "Always allow", kind: "allow_always" },
              { optionId: "reject", name: "Reject", kind: "reject_once" },
            ],
          });
          if (answer.outcome.outcome === "cancelled") {
            await update({ sessionUpdate: "tool_call_update", toolCallId: id, status: "failed" });
            return { stopReason: "cancelled" };
          }
          const allowed = answer.outcome.optionId !== "reject";
          await update({
            sessionUpdate: "tool_call_update",
            toolCallId: id,
            status: allowed ? "completed" : "failed",
            ...(allowed ? { content: [{ type: "diff" as const, path, oldText: null, newText: "hello\nworld\n" }] } : {}),
          });
          await say(allowed ? `Wrote ${path}.` : `Did not write ${path}.`);
          break;
        }
        case "dangle":
          await update({ sessionUpdate: "tool_call", toolCallId: tid(), title: "Never ends", kind: "read", status: "in_progress" });
          await say("Left a step open.");
          break;
        case "ext": {
          const got = await client.request<unknown>("_fake/ping", { hello: "client" });
          await client.notify("_fake/note", { hi: true });
          await say(`Ext answered ${JSON.stringify(got)}`);
          break;
        }
        case "lines":
          await say(`Prompt had ${text.split("\n").length} lines.`);
          break;
        case "config":
          await say(`model=${model} effort=${effort} mode=${mode}`);
          break;
        case "stop":
          return { stopReason: (arg || "end_turn") as acp.StopReason };
        case "empty":
          break;
        case "fail":
          throw acp.RequestError.internalError({ details: "fake failure" });
        case "auth":
          throw acp.RequestError.authRequired({ details: "not signed in" });
        case "crash":
          await say("About to crash.");
          await sleep(20);
          process.exit(3);
          break;
        case "slow":
          for (let i = 0; i < 300; i++) {
            if (cancelled.has(sessionId)) return { stopReason: "cancelled" };
            await sleep(100);
          }
          await say("Finally done.");
          break;
        case "hang":
          await say("Not stopping.");
          await new Promise(() => {});
          break;
        default:
          await say(`Echo: ${ask}`);
      }
      return { stopReason: cancelled.has(sessionId) ? "cancelled" : "end_turn" };
    });

  const conn = app.connect(acp.ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin) as ReadableStream<Uint8Array>));
  void conn.closed.then(() => process.exit(0));
  process.stderr.write("fake-agent ready\n");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
