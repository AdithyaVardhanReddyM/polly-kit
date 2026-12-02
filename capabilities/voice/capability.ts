import { defineCapability, type CapabilityRouter } from "@polly-kit/capability-kit";
import type { VoiceAdapter, VoiceBridge } from "./src/adapter.ts";
import { runVoiceLive } from "./src/session.ts";
import { createStandin } from "./src/standin.ts";

export type { VoiceAdapter, VoiceBridge, VoiceSession, ConnectOptions } from "./src/adapter.ts";
export type { ServerFrame, VoiceState } from "./src/session.ts";

// The server sets this once at start (see VoiceBridge). Until then every call says no agent is connected.
const NO_BRIDGE: VoiceBridge = {
  sendToAgent: () => Promise.reject(new Error("no bridge")),
  status: () => Promise.resolve("No agent is connected."),
  answer: () => Promise.reject(new Error("no bridge")),
  cancel: () => Promise.reject(new Error("no bridge")),
};
let bridge: VoiceBridge = NO_BRIDGE;

/** Called by the server before it mounts routes: how the voice reaches the conversation's harness. */
export function setVoiceBridge(b: VoiceBridge | null): void {
  bridge = b ?? NO_BRIDGE;
}

const CONVERSATION_ID = /^[\w.:-]{1,200}$/;

export function voiceRoutes(router: CapabilityRouter, adapter: VoiceAdapter): void {
  // Which provider runs, for the Settings section. Never a key.
  router.get("/info", () => Response.json({ provider: adapter.provider, model: adapter.model }));

  // WS /cap/voice/live?conversationId=<id>; the server checked the token before this runs.
  router.ws("/live", (socket, req) => {
    const id = new URL(req.url).searchParams.get("conversationId") ?? "";
    if (!CONVERSATION_ID.test(id)) {
      socket.send(JSON.stringify({ type: "error", message: "No conversation is open." }));
      return socket.close(1008, "conversationId");
    }
    runVoiceLive(socket, adapter, bridge, id);
  });
}

export default defineCapability<VoiceAdapter>({
  id: "voice",
  name: "Voice",
  // GOOGLE_API_KEY is listed too because the Google SDK falls back to it.
  secrets: ["GEMINI_API_KEY", "GOOGLE_API_KEY", "OPENAI_API_KEY"],
  providers: [
    {
      id: "gemini",
      name: "Gemini Live",
      keys: ["GEMINI_API_KEY"],
      docs: "https://aistudio.google.com/docs/live-api/get-started-sdk",
      load: async () => (await import("./src/gemini-live.ts")).createGeminiLive,
    },
    {
      id: "openai",
      name: "OpenAI Realtime",
      keys: ["OPENAI_API_KEY"],
      docs: "https://developers.openai.com/api/docs/guides/voice-websockets?api=realtime",
      load: async () => (await import("./src/openai-realtime.ts")).createOpenAiRealtime,
    },
  ],
  standin: () => createStandin(),
  preamble:
    "Some user messages come from a voice call. Answer them as usual; keep the first sentence of each reply short and plain, since the voice may read it aloud.",
  routes: voiceRoutes,
});
