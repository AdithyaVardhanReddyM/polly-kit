// The smallest useful ACP client in TypeScript (Node 22+, @agentclientprotocol/sdk 2.x, ACP v1).
//
//   npm install @agentclientprotocol/sdk@^2.12.0
//   npx tsx minimal-client.ts "Say hi" -- kiro-cli acp
//
// Starts a harness, runs one prompt, prints what streams back, asks you about permissions.
// It advertises no fs or terminal capability, so the harness uses its own tools and asks
// permission through session/request_permission.

import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import readline from "node:readline/promises";
import { Readable, Writable } from "node:stream";
import * as acp from "@agentclientprotocol/sdk";

// Your app's own secrets. Never pass them to a harness: it runs shell commands for the model.
const SECRET_ENV = new Set(["MY_APP_TOKEN", "MY_APP_DB_URL"]);

function harnessEnv(): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(process.env).filter(([k]) => !SECRET_ENV.has(k)));
}

async function askUser(params: acp.RequestPermissionRequest): Promise<acp.RequestPermissionResponse> {
  console.log(`\n[ask] ${params.toolCall.title ?? "The agent asks for permission"}`);
  params.options.forEach((o, i) => console.log(`  ${i + 1}. ${o.name} (${o.kind})`));
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const raw = await rl.question("Pick a number (blank = deny): ");
  rl.close();
  const pick = params.options[Number.parseInt(raw, 10) - 1];
  return pick ? { outcome: { outcome: "selected", optionId: pick.optionId } } : { outcome: { outcome: "cancelled" } };
}

function show(update: acp.SessionUpdate): void {
  switch (update.sessionUpdate) {
    case "agent_message_chunk":
      process.stdout.write(update.content.type === "text" ? update.content.text : `[${update.content.type}]`);
      break;
    case "agent_thought_chunk":
      if (update.content.type === "text") console.log(`\n[thought] ${update.content.text}`);
      break;
    case "tool_call":
      console.log(`\n[tool] ${update.title} (${update.kind ?? "other"}, ${update.status ?? "pending"})`);
      break;
    case "tool_call_update":
      console.log(`\n[tool] ${update.toolCallId} -> ${update.status ?? "?"}`);
      break;
    case "plan":
      console.log(`\n[plan] ${update.entries.map((e) => `${e.status}: ${e.content}`).join(" | ")}`);
      break;
    default:
      console.log(`\n[${update.sessionUpdate}]`);
  }
}

async function main(): Promise<number> {
  const argv = process.argv.slice(2);
  const cut = argv.indexOf("--");
  if (cut < 1 || cut === argv.length - 1) {
    console.error('usage: minimal-client.ts "<prompt>" -- <harness command...>');
    return 2;
  }
  const text = argv[0];
  const [command, ...args] = argv.slice(cut + 1);
  const cwd = mkdtempSync(join(tmpdir(), "acp-"));

  const child = spawn(command, args, { cwd, env: harnessEnv(), stdio: ["pipe", "pipe", "inherit"] });
  child.on("error", (e) => {
    console.error(`[error] could not run ${command}: ${e.message}`);
    process.exit(1);
  });
  const exited = new Promise<number>((resolve) => child.on("exit", (code) => resolve(code ?? 1)));
  const stream = acp.ndJsonStream(Writable.toWeb(child.stdin!), Readable.toWeb(child.stdout!) as ReadableStream<Uint8Array>);

  try {
    const result = await acp
      .client({ name: "my-app" })
      .onRequest(acp.methods.client.session.requestPermission, (ctx) => askUser(ctx.params))
      .connectWith(stream, async (ctx) => {
        const init = await ctx.request(acp.methods.agent.initialize, {
          protocolVersion: acp.PROTOCOL_VERSION,
          clientCapabilities: {},
          clientInfo: { name: "my-app", title: "My app", version: "0.1.0" },
        });
        console.log(`[init] protocol ${init.protocolVersion}`);
        // Add your tools with .withMcpServer({ name, command, args, env: [{ name, value }] }).
        return ctx.buildSession(cwd).withSession(async (session) => {
          console.log(`[session] ${session.sessionId}`);
          void session.prompt(text);
          for (;;) {
            const next = await Promise.race([session.nextUpdate(), exited.then((code) => ({ kind: "exit" as const, code }))]);
            if (next.kind === "exit") throw new Error(`harness exited mid-turn (code ${next.code})`);
            if (next.kind === "stop") return next.stopReason;
            show(next.update);
          }
        });
      });
    console.log(`\n[stop] ${result}`);
    return 0;
  } catch (e) {
    console.error(`\n[error] ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  } finally {
    child.kill();
  }
}

main().then((code) => process.exit(code));
