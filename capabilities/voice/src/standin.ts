// Stand-in voice: no key, no network. Answers each push-to-talk turn from a script, plays a
// 24 kHz tone as its "speech", and calls tell_agent once per session so the agent path runs too.

import type { ConnectOptions, VoiceAdapter, VoiceSession } from "./adapter.ts";
import { OUTPUT_RATE, pcmBytes, tone } from "./pcm.ts";

export interface ScriptLine {
  heard: string;
  says: string;
  /** When set (and not yet used this session), the voice calls tell_agent with it first. */
  tell?: string;
}

export const SCRIPT: ScriptLine[] = [
  { heard: "Please start on the first task.", says: "Sure. I passed that to the agent.", tell: "Start on the first task." },
  { heard: "How is it going?", says: "The agent is working on it. I will tell you when it is done." },
  { heard: "Thanks.", says: "Any time." },
];

const CHUNK = pcmBytes(0.1, OUTPUT_RATE);

export function createStandin(script: ScriptLine[] = SCRIPT): VoiceAdapter {
  return {
    provider: "standin",
    model: "scripted",
    async connect(o: ConnectOptions): Promise<VoiceSession> {
      let turn = 0;
      let told = false;
      let talking = false;
      let heardBytes = 0;
      let closed = false;
      let waiting: { id: string; line: ScriptLine } | null = null;

      const speak = (line: ScriptLine) => {
        if (closed) return;
        o.onTranscript("voice", line.says);
        const audio = tone(0.4, OUTPUT_RATE, 440);
        for (let i = 0; i < audio.length; i += CHUNK) o.onAudio(audio.subarray(i, i + CHUNK));
        o.onStatus?.("ready");
      };

      return {
        sendAudio(pcm) {
          if (talking) heardBytes += pcm.byteLength;
        },
        activityStart() {
          talking = true;
          heardBytes = 0;
        },
        activityEnd() {
          if (!talking) return;
          talking = false;
          if (!heardBytes) return;
          const line = script[turn++ % script.length]!;
          setTimeout(() => {
            if (closed) return;
            o.onTranscript("user", line.heard);
            if (line.tell && !told) {
              told = true;
              waiting = { id: `standin-${turn}`, line };
              o.onToolCall({ id: waiting.id, name: "tell_agent", args: { instruction: line.tell } });
            } else speak(line);
          }, 0);
        },
        toolResponse(id) {
          if (waiting?.id !== id) return;
          const { line } = waiting;
          waiting = null;
          setTimeout(() => speak(line), 0);
        },
        close() {
          closed = true;
        },
      };
    },
  };
}
