import { afterEach, describe, expect, it } from "vitest";
import { pickProvider } from "@polly-kit/capability-kit";
import manifest from "../capability.ts";
import { INPUT_RATE, OUTPUT_RATE, pcmBytes } from "../src/pcm.ts";
import { FakeSocket, HOST, fakeBridge, fakeRouter, until } from "./helpers.ts";

const BASE = { dataDir: "/tmp/none", installId: "test" };

async function open(conversationId = "c1", bridge = fakeBridge().bridge) {
  const { adapter, provider } = await pickProvider(manifest, BASE, () => undefined);
  const { router, sockets } = fakeRouter();
  manifest.routes!(router, adapter, { ...bridge, onConversationRemoved: () => () => {} });
  const sock = new FakeSocket();
  sockets.get("/live")!(sock, new Request(`${HOST}/cap/voice/live?conversationId=${conversationId}`));
  return { sock, provider };
}

/** Holds the talk button for `seconds` of 16 kHz audio, in 40 ms frames. */
export function talk(sock: FakeSocket, seconds: number) {
  sock.put({ type: "ptt.down" });
  const frame = new Uint8Array(pcmBytes(0.04, INPUT_RATE));
  for (let t = 0; t < seconds - 1e-9; t += 0.04) sock.put(frame);
  sock.put({ type: "ptt.up" });
}

describe("stand-in voice session, end to end in process", () => {
  it("runs a full push-to-talk call through the route", async () => {
    const { bridge, calls } = fakeBridge();
    const { sock, provider } = await open("c1", bridge);
    expect(provider).toBe("standin");

    sock.put({ type: "start" });
    await until(() => sock.states().includes("ready"));

    talk(sock, 0.5);
    await until(() => sock.states().filter((s) => s === "ready").length >= 2);

    const transcripts = sock.frames.filter((f) => f.type === "transcript");
    expect(transcripts.map((t) => t.who)).toEqual(["user", "voice"]);
    expect(calls.filter((c) => c.fn === "sendToAgent")).toEqual([{ fn: "sendToAgent", args: ["c1", "Start on the first task."] }]);
    expect(sock.states()).toEqual(["connecting", "ready", "listening", "thinking", "speaking", "ready"]);
    // 0.4 s of 24 kHz PCM16 tone, in even-length binary frames.
    expect(sock.audio.reduce((n, a) => n + a.byteLength, 0)).toBe(pcmBytes(0.4, OUTPUT_RATE));
    expect(sock.audio.every((a) => a.byteLength % 2 === 0)).toBe(true);

    // A second turn answers from the script and does not call tell_agent again.
    talk(sock, 0.5);
    await until(() => sock.states().filter((s) => s === "ready").length >= 3);
    expect(calls.filter((c) => c.fn === "sendToAgent")).toHaveLength(1);

    sock.put({ type: "stop" });
    expect(sock.states().at(-1)).toBe("ended");
    expect(sock.closed?.code).toBe(1000);
  });

  it("refuses a socket with no conversation id", async () => {
    const { sock } = await open("");
    expect(sock.frames[0]).toMatchObject({ type: "error" });
    expect(sock.closed?.code).toBe(1008);
  });

  it("drops oversized JSON control frames", async () => {
    const { sock } = await open();
    sock.put({ type: "start" });
    await until(() => sock.states().includes("ready"));
    sock.put(JSON.stringify({ type: "ptt.down", pad: "x".repeat(5000) }));
    expect(sock.states()).not.toContain("listening");
  });
});
