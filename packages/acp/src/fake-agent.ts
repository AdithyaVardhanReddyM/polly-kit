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
//   apptool <name> [json]  asks permission for `mcp__app__<name>`, then calls that tool on the
//                  stdio MCP server named "app" from session/new and replies with its text
// It can load a session (`session/load`): any id starting "fake-" loads (it remembers nothing, and
// replays one line of history, which a client must not show again); any other id is refused.
// It offers `model` (fast-1, deep-2) and `effort` (low, medium, high) config options and two
// session modes (plan, build), like real harnesses do.

import { Readable, Writable } from "node:stream";
import { pathToFileURL } from "node:url";
import * as acp from "@agentclientprotocol/sdk";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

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
  const servers = new Map<string, acp.McpServer[]>();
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
      agentCapabilities: { promptCapabilities: { image: true }, loadSession: true },
      agentInfo: { name: "fake-agent", title: "Fake agent", version: "1.0.0" },
      authMethods: [],
    }))
    .onRequest(acp.methods.agent.session.new, (ctx) => {
      n += 1;
      servers.set(`fake-${process.pid}-${n}`, ctx.params.mcpServers ?? []);
      return {
        sessionId: `fake-${process.pid}-${n}`,
        configOptions: options(),
        modes: { currentModeId: mode, availableModes: [{ id: "plan", name: "Plan" }, { id: "build", name: "Build" }] },
      };
    })
    .onRequest(acp.methods.agent.session.load, async (ctx) => {
      const sessionId = ctx.params.sessionId;
      if (!sessionId.startsWith("fake-")) throw acp.RequestError.resourceNotFound(sessionId);
      servers.set(sessionId, ctx.params.mcpServers ?? []);
      await ctx.client.notify(acp.methods.client.session.update, { sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "(replayed history)" } } });
      return {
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

      // The first word picks the script; trailing punctuation is ignored ("Tour: ..." plays tour).
      switch (word.toLowerCase().replace(/[^a-z]/g, "")) {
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
        case "tour": {
          // Every part of a turn in one: thinking, a plan that moves, a read, a command, an edit
          // that asks first, and a reply with a table. Paced so a person can watch it.
          const pace = (): Promise<void> => sleep(arg === "fast" ? 0 : 260);
          const tourPlan = (stage: number): acp.PlanEntry[] => [
            { content: "Look around the project", priority: "high", status: stage > 0 ? "completed" : "in_progress" },
            { content: "Write a short note", priority: "high", status: stage > 1 ? "completed" : stage === 1 ? "in_progress" : "pending" },
            { content: "Sum up what changed", priority: "medium", status: stage > 2 ? "completed" : stage === 2 ? "in_progress" : "pending" },
          ];
          for (const t of ["A quick tour. ", "Plan first, then look at the files, ", "then write a note: writing asks before it happens."]) {
            await update({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: t } });
            await pace();
          }
          await update({ sessionUpdate: "plan", entries: tourPlan(0) });
          await pace();
          const read = tid();
          await update({ sessionUpdate: "tool_call", toolCallId: read, title: "Read package.json", kind: "read", status: "in_progress", locations: [{ path: "package.json" }] });
          await pace();
          await update({ sessionUpdate: "tool_call_update", toolCallId: read, status: "completed", content: [{ type: "content", content: { type: "text", text: '{ "name": "my-app", "private": true }' } }] });
          const ls = tid();
          await update({ sessionUpdate: "tool_call", toolCallId: ls, title: "List files", kind: "execute", status: "in_progress", rawInput: { command: ["ls", "-1"] } });
          await pace();
          await update({
            sessionUpdate: "tool_call_update",
            toolCallId: ls,
            status: "completed",
            content: [{ type: "content", content: { type: "text", text: "```\nREADME.md\napp.config.ts\napps\ncapabilities\npackages\n```" } }],
          });
          await update({ sessionUpdate: "plan", entries: tourPlan(1) });
          const note = tid();
          const path = "NOTES.md";
          await update({ sessionUpdate: "tool_call", toolCallId: note, title: `Write ${path}`, kind: "edit", status: "pending", locations: [{ path }] });
          const answer = await client.request(acp.methods.client.session.requestPermission, {
            sessionId,
            toolCall: { toolCallId: note, title: `Write ${path}`, kind: "edit", rawInput: { path, lines: 3 } },
            options: [
              { optionId: "allow", name: "Allow", kind: "allow_once" },
              { optionId: "allow-always", name: "Always allow", kind: "allow_always" },
              { optionId: "reject", name: "Reject", kind: "reject_once" },
            ],
          });
          if (answer.outcome.outcome === "cancelled") {
            await update({ sessionUpdate: "tool_call_update", toolCallId: note, status: "failed" });
            return { stopReason: "cancelled" };
          }
          const wrote = answer.outcome.optionId !== "reject";
          await update({
            sessionUpdate: "tool_call_update",
            toolCallId: note,
            status: wrote ? "completed" : "failed",
            ...(wrote ? { content: [{ type: "diff" as const, path, oldText: null, newText: "# Notes\n\n- The agent is your own CLI, over ACP.\n- Risky steps ask first.\n" }] } : {}),
          });
          await update({ sessionUpdate: "plan", entries: tourPlan(2) });
          await pace();
          await update({ sessionUpdate: "plan", entries: tourPlan(3) });
          await say(
            [
              "Done. Here is the tour in one table:\n\n",
              "| Step | What happened |\n| --- | --- |\n",
              "| Read `package.json` | a private workspace |\n",
              "| Listed files | 5 entries |\n",
              wrote ? `| Wrote \`${path}\` | 4 lines, after you allowed it |\n\n` : `| Skipped \`${path}\` | you said no |\n\n`,
              "Each part alone: **plan**, **tool**, **write**, **think**, or **slow** and then Stop.",
            ].join(""),
          );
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
        case "apptool": {
          const [name = "", ...json] = arg.split(" ");
          const title = `mcp__app__${name}`;
          const id = tid();
          let input: Record<string, unknown> = {};
          try {
            input = json.length ? (JSON.parse(json.join(" ")) as Record<string, unknown>) : {};
          } catch {
            await say("The tool input is not JSON.");
            break;
          }
          await update({ sessionUpdate: "tool_call", toolCallId: id, title, kind: "other", status: "pending", rawInput: input });
          const answer = await client.request(acp.methods.client.session.requestPermission, {
            sessionId,
            toolCall: { toolCallId: id, title, kind: "other", rawInput: input },
            options: [
              { optionId: "allow", name: "Allow", kind: "allow_once" },
              { optionId: "reject", name: "Reject", kind: "reject_once" },
            ],
          });
          if (answer.outcome.outcome === "cancelled" || answer.outcome.optionId === "reject") {
            await update({ sessionUpdate: "tool_call_update", toolCallId: id, status: "failed" });
            await say(`Did not call ${name}.`);
            break;
          }
          await update({ sessionUpdate: "tool_call_update", toolCallId: id, status: "in_progress" });
          const text = await callAppTool(servers.get(sessionId) ?? [], name, input);
          await update({ sessionUpdate: "tool_call_update", toolCallId: id, status: text.ok ? "completed" : "failed", content: [{ type: "content", content: { type: "text", text: text.text } }] });
          await say(text.ok ? `${name} said: ${text.text}` : `${name} failed: ${text.text}`);
          break;
        }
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

/** Calls one tool on the session's stdio MCP server named "app", like a real harness would. */
async function callAppTool(servers: acp.McpServer[], name: string, input: Record<string, unknown>): Promise<{ ok: boolean; text: string }> {
  const entry = servers.find((s): s is acp.McpServerStdio => s.name === "app" && "command" in s);
  if (!entry) return { ok: false, text: "no app MCP server in session/new" };
  const env: Record<string, string> = { PATH: process.env.PATH ?? "" };
  for (const e of entry.env ?? []) env[e.name] = e.value;
  const mcp = new Client({ name: "fake-agent", version: "1.0.0" });
  try {
    await mcp.connect(new StdioClientTransport({ command: entry.command, args: entry.args, env, stderr: "ignore" }));
    const r = await mcp.callTool({ name, arguments: input });
    const text = (r.content as { type: string; text?: string }[]).map((c) => c.text ?? "").join("\n");
    return { ok: !r.isError, text };
  } catch (e) {
    return { ok: false, text: e instanceof Error ? e.message : String(e) };
  } finally {
    await mcp.close().catch(() => {});
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
