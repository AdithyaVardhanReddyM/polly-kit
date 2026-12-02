// A stand-in for ElevenLabs and Twilio: no call leaves this computer. It plays a short scripted
// call from the brief, line by line, so the card, the live transcript and the result reaching the
// agent can all be seen and tested for free. A number ending 0000 does not answer; 1111 is busy.

import {
  CallError,
  type ClientData,
  type ConversationData,
  KEYS,
  type Outbound,
  type PhoneClient,
  SetupFile,
  type SetupStatus,
  type SetupUpdate,
} from "./adapter.ts";

// Seconds at speed 1.
export const RING = 2.0;
export const LINE_GAP = 2.4;
export const WRAP = 1.5;
export const REFERENCE = "PL-4821";
export const STANDIN_FROM = "+15550100100";

interface FakeCall {
  start: number;
  script: [role: "agent" | "user", text: string][];
  result: "answered" | "no_answer" | "busy";
  goal: string;
  who: string;
  ended: number | null;
  to: string;
  data: ClientData;
}

export interface FakePhoneOptions {
  dataDir: string;
  /** Scales every delay: 100 runs a call 100 times faster (tests). */
  speed?: number;
}

export class FakePhone implements PhoneClient {
  readonly provider = "standin";
  readonly speed: number;
  readonly calls = new Map<string, FakeCall>();
  readonly hungUp: string[] = [];
  readonly handedOver: string[] = [];
  /** Every number dialled, in order. */
  readonly dialled: string[] = [];
  private readonly file: SetupFile;
  private agents = 0;

  constructor(o: FakePhoneOptions) {
    this.speed = o.speed ?? 1;
    this.file = new SetupFile(o.dataDir);
  }

  /** Seconds of scripted time. */
  private now(): number {
    return (performance.now() / 1000) * this.speed;
  }

  async setup(): Promise<SetupStatus> {
    const s = await this.file.load();
    return {
      provider: this.provider,
      keys: KEYS.map((name) => ({ name, hasKey: false })),
      fromNumber: s.fromNumber || STANDIN_FROM,
      myNumber: s.myNumber,
      callerName: s.callerName,
      agentReady: true,
      numberReady: true,
      ready: true,
      problem: "",
    };
  }

  async saveSetup(u: SetupUpdate): Promise<SetupStatus> {
    await this.file.apply(u);
    return this.setup();
  }

  async ensureAgent(): Promise<string> {
    return `fake-agent-${++this.agents}`;
  }

  async importNumber(number: string): Promise<string> {
    return `fake-number-${number.slice(-4)}`;
  }

  async outbound(to: string, data: ClientData): Promise<Outbound> {
    this.dialled.push(to);
    const n = this.calls.size + 1;
    const v = data.dynamic_variables;
    const who = v.caller_name ?? "the user";
    const first = data.conversation_config_override.agent.first_message;
    this.calls.set(`fake-conv-${n}`, {
      start: this.now(),
      script: [
        ["user", `Hello, ${v.callee ?? "good afternoon"}, how can I help?`],
        ["agent", first || `Hi, this is an AI assistant calling for ${who}.`],
        ["agent", `I'm calling about this: ${v.goal ?? ""}`],
        ["user", "Let me check that for you. Yes, we can do that."],
        ["agent", `Great. So to confirm, that is under ${who}?`],
        ["user", `Yes, all set. Your reference is ${REFERENCE}.`],
        ["agent", "Thank you so much. Goodbye!"],
      ],
      result: to.endsWith("0000") ? "no_answer" : to.endsWith("1111") ? "busy" : "answered",
      goal: v.goal ?? "",
      who,
      ended: null,
      to,
      data,
    });
    return { conversationId: `fake-conv-${n}`, callSid: `CAfake${String(n).padStart(4, "0")}` };
  }

  async conversation(id: string): Promise<ConversationData> {
    const c = this.calls.get(id);
    if (!c) throw new CallError("ElevenLabs has no such conversation.");
    const elapsed = this.now() - c.start;
    const phone = { call_result: null as string | null };
    if (c.result !== "answered") {
      if (elapsed < RING * 3) return { status: "initiated", transcript: [], metadata: { phone_call: phone } };
      return { status: "failed", transcript: [], metadata: { call_duration_secs: 0, phone_call: { call_result: c.result } } };
    }
    if (elapsed < RING) return { status: "initiated", transcript: [], metadata: { phone_call: phone } };
    let talk = c.script.length * LINE_GAP;
    if (c.ended !== null) talk = Math.max(0, Math.min(talk, c.ended - c.start - RING));
    let said = Math.max(0, Math.min(c.script.length, Math.floor((elapsed - RING) / LINE_GAP) + 1));
    if (c.ended !== null) said = Math.min(said, Math.floor(talk / LINE_GAP) + 1);
    const transcript = c.script.slice(0, said).map(([role, message], i) => ({ role, message, time_in_call_secs: Math.round(i * LINE_GAP) }));
    if (elapsed < RING + talk) return { status: "in-progress", transcript, metadata: { phone_call: phone } };
    if (elapsed < RING + talk + WRAP) return { status: "processing", transcript, metadata: { phone_call: phone } };
    const complete = c.ended === null;
    return {
      status: "done",
      transcript,
      metadata: {
        call_duration_secs: Math.round(talk),
        termination_reason: complete ? "end_call tool" : "Call ended by remote party",
        phone_call: { call_result: "answered" },
      },
      analysis: {
        call_successful: complete ? "success" : "unknown",
        transcript_summary: complete
          ? `The assistant called for ${c.who} about: ${c.goal} The other side agreed and gave reference ${REFERENCE}.`
          : "The call ended before the goal was settled.",
        data_collection_results: {
          outcome: { value: complete ? "done" : "not_done" },
          agreed: { value: complete ? c.goal : "" },
          reference: { value: complete ? REFERENCE : "" },
          follow_up: { value: "" },
          answers: { value: "" },
        },
      },
    };
  }

  private end(callSid: string): void {
    const n = Number(callSid.replace(/^CAfake/, ""));
    const c = this.calls.get(`fake-conv-${n}`);
    if (c && c.ended === null) c.ended = this.now();
  }

  async hangUp(callSid: string): Promise<void> {
    this.hungUp.push(callSid);
    this.end(callSid);
  }

  async handOver(callSid: string): Promise<void> {
    const s = await this.file.load();
    if (!s.myNumber) throw new CallError("Add your own phone number in Settings to take calls over.");
    this.handedOver.push(callSid);
    this.end(callSid);
  }
}
