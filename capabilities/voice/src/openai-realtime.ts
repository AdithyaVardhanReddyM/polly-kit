// OpenAI Realtime (GA) over a server WebSocket with `ws` (8.23.1). The key stays on the server.
// Docs (checked 2026-12-02): https://developers.openai.com/api/docs/guides/realtime-conversations,
// https://developers.openai.com/api/docs/guides/realtime-vad, https://developers.openai.com/api/docs/models/gpt-realtime-2.1

import { createHash } from "node:crypto";
import WebSocket from "ws";
import type { ProviderConfig } from "@polly-kit/capability-kit";
import type { ConnectOptions, VoiceAdapter, VoiceSession } from "./adapter.ts";
import { Line } from "./line.ts";
import { INPUT_RATE, OUTPUT_RATE, createPcm16Resampler, fromBase64, toBase64 } from "./pcm.ts";

export const OPENAI_MODEL = "gpt-realtime-2.1";
export const OPENAI_URL = `wss://api.openai.com/v1/realtime?model=${OPENAI_MODEL}`;
const OPEN_TIMEOUT_MS = 15_000;

/** The part of a `ws` socket this file uses (tests pass a fake). */
export interface WsLike {
  send(data: string): void;
  close(code?: number): void;
  on(event: "open" | "close" | "error" | "message", cb: (data?: unknown) => void): void;
}
export type OpenWs = (url: string, headers: Record<string, string>) => WsLike;

export function createOpenAiRealtime(cfg: ProviderConfig, openWs?: OpenWs): VoiceAdapter {
  const dial: OpenWs = openWs ?? ((url, headers) => new WebSocket(url, { headers }) as unknown as WsLike);
  const headers = {
    Authorization: `Bearer ${cfg.keys.OPENAI_API_KEY}`,
    // A stable hash of this install, as the docs recommend; never the id itself.
    "OpenAI-Safety-Identifier": createHash("sha256").update(cfg.installId).digest("hex").slice(0, 64),
  };

  return {
    provider: "openai",
    model: OPENAI_MODEL,
    async connect(o: ConnectOptions): Promise<VoiceSession> {
      let responding = false;
      let pendingCalls = 0;
      // The page sends 16 kHz; this session is set to 24 kHz in and out.
      let upsample = createPcm16Resampler(INPUT_RATE, OUTPUT_RATE);

      const sendJson = (c: WsLike | null, e: object) => c?.send(JSON.stringify(e));

      const open = () =>
        new Promise<WsLike>((resolve, reject) => {
          const ws = dial(OPENAI_URL, headers);
          let opened = false;
          const timer = setTimeout(() => {
            ws.close();
            reject(new Error("timeout"));
          }, OPEN_TIMEOUT_MS);
          ws.on("open", () => {
            opened = true;
            clearTimeout(timer);
            // OpenAI has no resume handle: a renewed line is a new session with the same setup.
            sendJson(ws, {
              type: "session.update",
              session: {
                type: "realtime",
                instructions: o.instructions,
                output_modalities: ["audio"],
                audio: {
                  input: {
                    format: { type: "audio/pcm", rate: OUTPUT_RATE },
                    // Committed-turn transcription, which is what push-to-talk makes.
                    transcription: { model: "gpt-transcribe" },
                    turn_detection: null,
                  },
                  output: { format: { type: "audio/pcm", rate: OUTPUT_RATE }, voice: "marin" },
                },
                tools: o.tools.map((t) => ({ type: "function", name: t.name, description: t.description, parameters: t.parameters })),
              },
            });
            resolve(ws);
          });
          ws.on("error", () => {
            if (!opened) {
              clearTimeout(timer);
              reject(new Error("failed"));
            }
          });
          ws.on("close", () => {
            if (opened && line.isCurrent(ws)) void line.renew();
          });
          ws.on("message", (raw) => {
            if (!line.isCurrent(ws)) return;
            let e: Record<string, any>;
            try {
              e = JSON.parse(String(raw));
            } catch {
              return;
            }
            switch (e.type) {
              case "response.created":
                responding = true;
                break;
              case "response.output_audio.delta":
                if (typeof e.delta === "string") o.onAudio(fromBase64(e.delta));
                break;
              case "response.output_audio_transcript.delta":
                if (typeof e.delta === "string") o.onTranscript("voice", e.delta);
                break;
              case "conversation.item.input_audio_transcription.completed":
                if (typeof e.transcript === "string") o.onTranscript("user", e.transcript);
                break;
              case "response.done": {
                responding = false;
                const calls = ((e.response?.output ?? []) as any[]).filter((i) => i?.type === "function_call");
                pendingCalls = calls.length;
                for (const c of calls) {
                  let args: Record<string, unknown> = {};
                  try {
                    args = JSON.parse(c.arguments || "{}");
                  } catch {
                    /* bad arguments: the tool answers that input is missing */
                  }
                  o.onToolCall({ id: String(c.call_id), name: String(c.name), args });
                }
                if (!calls.length) {
                  line.healthy();
                  o.onStatus?.("ready");
                }
                break;
              }
              // "error" events (for example a buffer too small to commit) are not fatal and their
              // text is never passed on.
            }
          });
        });

      const line = new Line<WsLike>(open, {
        status: (s) => {
          if (s === "ready") upsample = createPcm16Resampler(INPUT_RATE, OUTPUT_RATE);
          o.onStatus?.(s);
        },
        end: (msg) => o.onEnd?.(msg),
        shut: (c) => {
          try {
            c.close(1000);
          } catch {
            /* already closed */
          }
        },
      });
      await line.start();

      return {
        sendAudio(pcm) {
          const up = upsample(pcm);
          if (up.length) sendJson(line.conn, { type: "input_audio_buffer.append", audio: toBase64(up) });
        },
        activityStart() {
          if (responding) sendJson(line.conn, { type: "response.cancel" });
          sendJson(line.conn, { type: "input_audio_buffer.clear" });
        },
        activityEnd() {
          sendJson(line.conn, { type: "input_audio_buffer.commit" });
          sendJson(line.conn, { type: "response.create" });
        },
        toolResponse(id, _name, result) {
          sendJson(line.conn, { type: "conversation.item.create", item: { type: "function_call_output", call_id: id, output: JSON.stringify({ result }) } });
          // One follow-up response once every call of the turn has its output.
          if (--pendingCalls <= 0) {
            pendingCalls = 0;
            sendJson(line.conn, { type: "response.create" });
          }
        },
        close() {
          line.close();
        },
      };
    },
  };
}

export default createOpenAiRealtime;
