// One page socket <-> one provider session. Runs on the server; the provider key stays here.
//
// Page -> server: binary 16 kHz mono PCM16 frames; JSON {type:"start"|"stop"|"ptt.down"|"ptt.up"}.
// Server -> page: binary 24 kHz mono PCM16; JSON {type:"transcript",who,text} | {type:"error",message}
//                 | {type:"state",state}.

import { asData, type CapabilitySocket } from "@polly-kit/capability-kit";
import { VOICE_INSTRUCTIONS, VOICE_TOOLS, type VoiceAdapter, type VoiceBridge, type VoiceSession, type VoiceToolCall } from "./adapter.ts";
import { TurnAudio } from "./tap.ts";

export type VoiceState = "connecting" | "ready" | "listening" | "thinking" | "speaking" | "reconnecting" | "heard_nothing" | "ended";

export type ServerFrame =
  | { type: "transcript"; who: "user" | "voice"; text: string }
  | { type: "error"; message: string }
  | { type: "state"; state: VoiceState };

export const MAX_JSON_CHARS = 4096;
export const MAX_AUDIO_BYTES = 64 * 1024;
const MAX_INSTRUCTION_CHARS = 4000;

export const START_FAILED = "The voice could not start. Check the voice key in Settings, or try again.";
const TOOL_FAILED = "That did not work. Tell the user in a few words.";

export function runVoiceLive(sock: CapabilitySocket, adapter: VoiceAdapter, bridge: VoiceBridge, conversationId: string): void {
  let session: VoiceSession | null = null;
  let starting = false;
  let ended = false;
  let talking = false;
  let state: VoiceState | null = null;
  // A tap's reply is dropped: the user said nothing, so the voice should not answer silence.
  let muteReply = false;
  const turn = new TurnAudio();

  const send = (f: ServerFrame) => {
    if (!ended || f.type === "state") sock.send(JSON.stringify(f));
  };
  const setState = (s: VoiceState) => {
    if (s === state) return;
    state = s;
    send({ type: "state", state: s });
  };
  const end = (message?: string) => {
    if (ended) return;
    if (message) send({ type: "error", message });
    setState("ended");
    ended = true;
    session?.close();
    session = null;
    sock.close(1000, "ended");
  };

  const runTool = async (call: VoiceToolCall): Promise<string> => {
    const a = call.args ?? {};
    try {
      switch (call.name) {
        case "tell_agent": {
          const text = typeof a.instruction === "string" ? a.instruction.trim().slice(0, MAX_INSTRUCTION_CHARS) : "";
          if (!text) return "No instruction given.";
          await bridge.sendToAgent(conversationId, text);
          return "Passed to the agent. Its reply comes later.";
        }
        case "check_work":
          return asData("agent-status", await bridge.status(conversationId), 4000);
        case "answer": {
          const id = typeof a.approval_id === "string" ? a.approval_id : "";
          const decision = typeof a.decision === "string" ? a.decision : "";
          if (!id || !decision) return "An approval id and a decision are needed.";
          await bridge.answer(id, decision, conversationId);
          return "Answered.";
        }
        case "stop_work":
          await bridge.cancel(conversationId);
          return "Stopped.";
        default:
          return "Unknown tool.";
      }
    } catch {
      // Never pass internal error text on: it can carry paths or keys.
      return TOOL_FAILED;
    }
  };

  const start = async () => {
    if (session || starting || ended) return;
    starting = true;
    setState("connecting");
    try {
      const s = await adapter.connect({
        instructions: VOICE_INSTRUCTIONS,
        tools: VOICE_TOOLS,
        onAudio(pcm) {
          if (ended || muteReply || talking) return;
          setState("speaking");
          sock.send(pcm);
        },
        onTranscript(who, text) {
          if (muteReply && who === "voice") return;
          if (text) send({ type: "transcript", who, text });
        },
        onToolCall(call) {
          void runTool(call).then((result) => session?.toolResponse(call.id, call.name, result));
        },
        onStatus(st) {
          if (st === "reconnecting") return setState("reconnecting");
          if (talking) return setState("listening");
          if (muteReply) {
            muteReply = false;
            return setState("heard_nothing");
          }
          setState("ready");
        },
        onEnd(message) {
          end(message);
        },
      });
      if (ended) return s.close();
      session = s;
      setState("ready");
    } catch {
      end(START_FAILED);
    } finally {
      starting = false;
    }
  };

  const control = (type: unknown) => {
    switch (type) {
      case "start":
        return void start();
      case "stop":
        return end();
      case "ptt.down":
        if (!session || talking) return;
        talking = true;
        muteReply = false;
        turn.start();
        session.activityStart();
        return setState("listening");
      case "ptt.up": {
        if (!session || !talking) return;
        talking = false;
        const pad = turn.padding();
        if (pad.length) {
          session.sendAudio(pad);
          muteReply = true;
        }
        session.activityEnd();
        return setState("thinking");
      }
    }
  };

  sock.onMessage((data) => {
    if (ended) return;
    if (typeof data === "string") {
      if (data.length > MAX_JSON_CHARS) return;
      try {
        control((JSON.parse(data) as { type?: unknown }).type);
      } catch {
        /* not JSON: dropped */
      }
      return;
    }
    if (!session || !talking || data.byteLength > MAX_AUDIO_BYTES || data.byteLength % 2) return;
    turn.add(data.byteLength);
    session.sendAudio(data);
  });

  sock.onClose(() => {
    ended = true;
    session?.close();
    session = null;
  });
}
