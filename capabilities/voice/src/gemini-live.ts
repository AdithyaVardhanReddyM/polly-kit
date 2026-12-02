// Gemini Live through @google/genai (3.6.1), server side with the app's key.
// Docs (checked 2026-12-02): https://aistudio.google.com/docs/live-api/capabilities,
// https://aistudio.google.com/docs/live-api/session-management, https://aistudio.google.com/docs/models/gemini-3.8-live

import { ActivityHandling, FunctionResponseScheduling, GoogleGenAI, Modality, type LiveConnectParameters } from "@google/genai";
import type { ProviderConfig } from "@polly-kit/capability-kit";
import type { ConnectOptions, VoiceAdapter, VoiceSession } from "./adapter.ts";
import { Line } from "./line.ts";
import { INPUT_RATE, fromBase64, toBase64 } from "./pcm.ts";

export const GEMINI_MODEL = "gemini-3.8-live";

/** The part of the SDK's live session this file uses (tests pass a fake). */
export interface LiveLike {
  sendRealtimeInput(p: { audio?: { data: string; mimeType: string }; activityStart?: object; activityEnd?: object }): void;
  sendToolResponse(p: { functionResponses: { id?: string; name?: string; response?: Record<string, unknown>; scheduling?: FunctionResponseScheduling }[] }): void;
  close(): void;
}
export type LiveConnect = (p: LiveConnectParameters) => Promise<LiveLike>;

export function createGeminiLive(cfg: ProviderConfig, connectFn?: LiveConnect): VoiceAdapter {
  const live: LiveConnect =
    connectFn ??
    ((p) => new GoogleGenAI({ apiKey: cfg.keys.GEMINI_API_KEY, httpOptions: { apiVersion: "v1beta" } }).live.connect(p));

  return {
    provider: "gemini",
    model: GEMINI_MODEL,
    async connect(o: ConnectOptions): Promise<VoiceSession> {
      let handle: string | undefined;
      let talking = false;

      const open = async (): Promise<LiveLike> => {
        let me: LiveLike | null = null;
        const conn = await live({
          model: GEMINI_MODEL,
          config: {
            // 3.8 Live: audio is the only response modality; thinkingConfig, proactivity and
            // enableAffectiveDialog must be left out or setup fails.
            responseModalities: [Modality.AUDIO],
            systemInstruction: o.instructions,
            tools: [{ functionDeclarations: o.tools.map((t) => ({ name: t.name, description: t.description, parametersJsonSchema: t.parameters })) }],
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            // Push-to-talk: our own activity start/end, and a new turn cuts the voice off.
            realtimeInputConfig: {
              automaticActivityDetection: { disabled: true },
              activityHandling: ActivityHandling.START_OF_ACTIVITY_INTERRUPTS,
            },
            contextWindowCompression: { slidingWindow: {} },
            sessionResumption: handle ? { handle } : {},
          },
          callbacks: {
            onmessage(m) {
              if (!me || !line.isCurrent(me)) return;
              const r = m.sessionResumptionUpdate;
              if (r?.resumable && r.newHandle) handle = r.newHandle;
              if (m.goAway) return void line.renew();
              const c = m.serverContent;
              // One event can carry several parts (audio and transcript): read them all.
              for (const p of c?.modelTurn?.parts ?? []) if (p.inlineData?.data) o.onAudio(fromBase64(p.inlineData.data));
              if (c?.inputTranscription?.text) o.onTranscript("user", c.inputTranscription.text);
              if (c?.outputTranscription?.text) o.onTranscript("voice", c.outputTranscription.text);
              for (const fc of m.toolCall?.functionCalls ?? []) {
                if (fc.id && fc.name) o.onToolCall({ id: fc.id, name: fc.name, args: fc.args ?? {} });
              }
              if (c?.turnComplete) {
                line.healthy();
                o.onStatus?.("ready");
              }
            },
            onerror() {
              /* the close that follows renews the line */
            },
            onclose() {
              if (me && line.isCurrent(me)) void line.renew();
            },
          },
        });
        me = conn;
        // A drop in the middle of a turn: the new connection starts the turn again.
        if (talking) conn.sendRealtimeInput({ activityStart: {} });
        return conn;
      };

      const line = new Line<LiveLike>(open, {
        status: (s) => o.onStatus?.(s),
        end: (msg) => o.onEnd?.(msg),
        shut: (c) => {
          try {
            c.close();
          } catch {
            /* already closed */
          }
        },
      });
      await line.start();

      return {
        sendAudio(pcm) {
          line.conn?.sendRealtimeInput({ audio: { data: toBase64(pcm), mimeType: `audio/pcm;rate=${INPUT_RATE}` } });
        },
        activityStart() {
          talking = true;
          line.conn?.sendRealtimeInput({ activityStart: {} });
        },
        activityEnd() {
          talking = false;
          line.conn?.sendRealtimeInput({ activityEnd: {} });
        },
        toolResponse(id, name, result) {
          line.conn?.sendToolResponse({
            functionResponses: [{ id, name, response: { result }, scheduling: FunctionResponseScheduling.WHEN_IDLE }],
          });
        },
        close() {
          line.close();
        },
      };
    },
  };
}

export default createGeminiLive;
