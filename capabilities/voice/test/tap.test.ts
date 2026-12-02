import { describe, expect, it } from "vitest";
import type { VoiceAdapter } from "../src/adapter.ts";
import { INPUT_RATE, pcmBytes } from "../src/pcm.ts";
import { runVoiceLive } from "../src/session.ts";
import { TurnAudio } from "../src/tap.ts";
import { FakeSocket, fakeBridge, until } from "./helpers.ts";

describe("tap padding", () => {
  it("pads a turn under 0.3 s with 0.2 s of silence, and leaves longer turns alone", () => {
    const t = new TurnAudio();
    t.start();
    t.add(pcmBytes(0.1, INPUT_RATE));
    const pad = t.padding();
    expect(pad.byteLength).toBe(pcmBytes(0.2, INPUT_RATE));
    expect(pad.every((b) => b === 0)).toBe(true);

    t.start();
    expect(t.padding().byteLength).toBe(pcmBytes(0.2, INPUT_RATE)); // no audio at all

    t.start();
    t.add(pcmBytes(0.3, INPUT_RATE));
    expect(t.padding().byteLength).toBe(0);
  });

  it("sends the padding before activity end, mutes the reply and says it heard nothing", async () => {
    const log: string[] = [];
    let ready: (() => void) | undefined;
    const adapter: VoiceAdapter = {
      provider: "spy",
      model: "spy",
      async connect(o) {
        ready = () => {
          o.onAudio(new Uint8Array(4));
          o.onTranscript("voice", "reply to silence");
          o.onStatus?.("ready");
        };
        return {
          sendAudio: (p) => log.push(`audio ${p.byteLength}`),
          activityStart: () => log.push("start"),
          activityEnd: () => log.push("end"),
          toolResponse: () => {},
          close: () => {},
        };
      },
    };
    const sock = new FakeSocket();
    runVoiceLive(sock, adapter, fakeBridge().bridge, "c1");
    sock.put({ type: "start" });
    await until(() => sock.states().includes("ready"));
    sock.put({ type: "ptt.down" });
    sock.put(new Uint8Array(pcmBytes(0.1, INPUT_RATE)));
    sock.put({ type: "ptt.up" });
    expect(log).toEqual(["start", `audio ${pcmBytes(0.1, INPUT_RATE)}`, `audio ${pcmBytes(0.2, INPUT_RATE)}`, "end"]);

    ready!();
    expect(sock.audio).toHaveLength(0);
    expect(sock.frames.some((f) => f.type === "transcript")).toBe(false);
    expect(sock.states().at(-1)).toBe("heard_nothing");
  });
});
