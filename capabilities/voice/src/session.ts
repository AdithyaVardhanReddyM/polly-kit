// One page socket <-> one provider session. Runs on the server; the provider key stays here.
//
// Page -> server: binary 16 kHz mono PCM16 frames; JSON {type:"start"|"stop"|"ptt.down"|"ptt.up"}.
// Server -> page: binary 24 kHz mono PCM16; JSON {type:"transcript",who,text} | {type:"error",message}
//                 | {type:"state",state}.

import { asData, type CapabilitySocket, type WaitingApproval } from "@polly-kit/capability-kit";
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
export const NOT_WAITING = "That question is not waiting any more. Check the work for what is.";
export const ON_SCREEN = "That one is answered on screen only. Tell the user it is waiting there for them.";

// Approvals the voice never allows, told apart by the server's card data, never by titles (a
// page or a model can shape a title). Screen only: phone calls, browser actions, linking an app,
// integration actions that always ask, the gate's plain card for those tools, and any rich card
// this file does not know. Harness asks and the gate's plain card for other tools are fine.
// Saying no is always allowed.
const SCREEN_ONLY_CARDS = new Set(["phone.call", "browser.action", "integrations.connect"]);
const SCREEN_ONLY_TOOLS = /^(place_call|app_run|browser_[a-z_]+)$/;

function screenOnly(a: WaitingApproval): boolean {
  if (!a.card) return false; // a harness ask: a file edit or a command
  if (SCREEN_ONLY_CARDS.has(a.card)) return true;
  if (a.card === "integrations.run") {
    // A grant for reading or changing things may be given by voice; an action that always asks may not.
    const cls = (a.data as { class?: unknown } | undefined)?.class;
    return cls !== "read" && cls !== "write";
  }
  if (a.card.startsWith("tool.")) return SCREEN_ONLY_TOOLS.test(a.card.slice(5));
  return true; // a card this file does not know
}

/** True when the voice may give `decision` on approval `id`, among the conversation's waiting ones. */
export function voiceMayAnswer(waiting: readonly WaitingApproval[], id: string, decision: string): boolean {
  const a = waiting.find((x) => x.id === id);
  if (!a) return false;
  if (decision === "deny") return true;
  return !screenOnly(a);
}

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
          const waiting = await bridge.waiting(conversationId);
          if (!waiting.some((w) => w.id === id)) return NOT_WAITING;
          if (!voiceMayAnswer(waiting, id, decision)) return ON_SCREEN;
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
