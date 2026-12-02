// The provider key never reaches the page: not in a frame, not in an error, not in /info.

import { describe, expect, it } from "vitest";
import { pickProvider } from "@polly-kit/capability-kit";
import manifest, { voiceRoutes } from "../capability.ts";
import type { VoiceAdapter } from "../src/adapter.ts";
import { createGeminiLive } from "../src/gemini-live.ts";
import { createOpenAiRealtime, type WsLike } from "../src/openai-realtime.ts";
import { START_FAILED, runVoiceLive } from "../src/session.ts";
import { FakeSocket, HOST, fakeBridge, fakeRouter, until } from "./helpers.ts";

const KEY = "test-key-not-real-7f3a9c";
const CFG = { keys: { GEMINI_API_KEY: KEY, OPENAI_API_KEY: KEY }, dataDir: "/tmp/none", installId: "install-1" };

const pageSaw = (sock: FakeSocket) => sock.raw.map((r) => (typeof r === "string" ? r : new TextDecoder().decode(r))).join("\n");

async function run(adapter: VoiceAdapter) {
  const sock = new FakeSocket();
  runVoiceLive(sock, adapter, fakeBridge().bridge, "c1");
  sock.put({ type: "start" });
  await until(() => sock.states().some((s) => s === "ready" || s === "ended"));
  return sock;
}

describe("key guard", () => {
  it("declares every voice key as a secret, and stays on the stand-in under APP_STANDINS", async () => {
    expect(manifest.secrets).toEqual(expect.arrayContaining(["GEMINI_API_KEY", "OPENAI_API_KEY"]));
    for (const p of manifest.providers) expect(manifest.secrets).toEqual(expect.arrayContaining(p.keys));
    const picked = await pickProvider(manifest, CFG, () => KEY);
    expect(picked.provider).toBe("standin");
  });

  it("answers /info with the provider and model only", async () => {
    const { router, gets } = fakeRouter();
    voiceRoutes(router, createGeminiLive(CFG, async () => ({ sendRealtimeInput() {}, sendToolResponse() {}, close() {} })), fakeBridge().bridge);
    const body = await (await gets.get("/info")!(new Request(`${HOST}/cap/voice/info`))).text();
    expect(JSON.parse(body)).toEqual({ provider: "gemini", model: "gemini-3.8-live" });
    expect(body).not.toContain(KEY);
  });

  it("turns a provider failure that names the key into fixed words", async () => {
    const sock = await run(
      createGeminiLive(CFG, async () => {
        throw new Error(`API key ${KEY} not valid`);
      }),
    );
    expect(sock.frames).toContainEqual({ type: "error", message: START_FAILED });
    expect(pageSaw(sock)).not.toContain(KEY);
  });

  it("keeps the OpenAI key in the server's request headers and out of every page frame", async () => {
    let seenHeaders: Record<string, string> = {};
    const sent: string[] = [];
    let emit: (ev: string, data?: unknown) => void = () => {};
    const sock = await run(
      createOpenAiRealtime(CFG, (_url, headers) => {
        seenHeaders = headers;
        const handlers = new Map<string, (d?: unknown) => void>();
        emit = (ev, d) => handlers.get(ev)?.(d);
        const ws: WsLike = {
          send: (d) => void sent.push(d),
          close() {},
          on: (ev, cb) => void handlers.set(ev, cb),
        };
        setTimeout(() => emit("open"), 0);
        return ws;
      }),
    );
    expect(seenHeaders.Authorization).toBe(`Bearer ${KEY}`);
    expect(seenHeaders["OpenAI-Safety-Identifier"]).not.toContain("install-1");
    expect(JSON.parse(sent[0]!).session.audio.input.turn_detection).toBeNull();

    // The provider's own error text (which could echo anything) is never relayed.
    emit("message", JSON.stringify({ type: "error", error: { message: `bad key ${KEY}` } }));
    emit("message", JSON.stringify({ type: "response.output_audio_transcript.delta", delta: "Hello" }));
    expect(sock.frames).toContainEqual({ type: "transcript", who: "voice", text: "Hello" });
    expect(pageSaw(sock)).not.toContain(KEY);
    expect(sent.join("\n")).not.toContain(KEY);
  });
});
