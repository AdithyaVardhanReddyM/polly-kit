// The one interface the phone capability talks to. ElevenLabs Agents carries the call (voice,
// listening, the model) over a Twilio number the user imported into their ElevenLabs account;
// Twilio's REST API hangs up and hands over, because ElevenLabs has no call for either.
// `FakePhone` (standin.ts) plays a scripted call so the whole flow runs with no key.

import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

/** Something about a call or the setup that the user or agent can fix, said in plain words. */
export class CallError extends Error {}

/** Env names the phone capability reads. Kept out of the harness env. */
export const KEYS = ["ELEVENLABS_API_KEY", "TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN"] as const;

/** What the page sees of the setup. Never a key or token. */
export interface SetupStatus {
  /** "elevenlabs", or "standin" (no call leaves this computer). */
  provider: string;
  keys: { name: string; hasKey: boolean }[];
  /** The Twilio number calls come from (E.164). */
  fromNumber: string;
  /** The user's own phone, for take-over. */
  myNumber: string;
  /** Who the assistant calls for ("Sam"). */
  callerName: string;
  agentReady: boolean;
  numberReady: boolean;
  /** Keys and a from-number are there, so a call can be placed. */
  ready: boolean;
  /** What is missing or went wrong, in words; "" when nothing is. */
  problem: string;
}

/** Omitted: keep. Empty string: forget. */
export interface SetupUpdate {
  fromNumber?: string;
  myNumber?: string;
  callerName?: string;
}

/** `conversation_initiation_client_data` of an outbound call: the brief only as dynamic variables. */
export interface ClientData {
  dynamic_variables: Record<string, string>;
  conversation_config_override: { agent: { first_message: string; language: string } };
}

export interface Outbound {
  conversationId: string;
  callSid: string;
}

/** ElevenLabs' view of a conversation (GET /v1/convai/conversations/{id}), the fields we read. */
export interface ConversationData {
  status: "initiated" | "in-progress" | "processing" | "done" | "failed" | string;
  transcript: { role: string; message?: string | null; time_in_call_secs?: number }[];
  metadata?: {
    call_duration_secs?: number;
    termination_reason?: string;
    error?: { reason?: string; message?: string } | string | null;
    phone_call?: { call_result?: string | null } | null;
  };
  analysis?: {
    call_successful?: string;
    transcript_summary?: string;
    data_collection_results?: Record<string, { value?: unknown }>;
  } | null;
}

export interface PhoneClient {
  readonly provider: string;
  setup(): Promise<SetupStatus>;
  saveSetup(update: SetupUpdate): Promise<SetupStatus>;
  /** Creates (or updates, when its rules changed) the one voice agent this app keeps. Returns its id. */
  ensureAgent(): Promise<string>;
  /** Imports the from-number into ElevenLabs (or finds it already there). Returns the phone number id. */
  importNumber(number: string): Promise<string>;
  /** Dials `to` (E.164). Needs `ensureAgent` and `importNumber` first. */
  outbound(to: string, data: ClientData): Promise<Outbound>;
  conversation(conversationId: string): Promise<ConversationData>;
  /** Twilio: ends the call (`Status=completed`). */
  hangUp(callSid: string): Promise<void>;
  /** Twilio: redirects the call to a <Dial> of the user's own phone. */
  handOver(callSid: string): Promise<void>;
}

/** What is kept between runs in `<dataDir>/phone/setup.json` (mode 0600). No keys. */
export interface SavedSetup {
  fromNumber: string;
  myNumber: string;
  callerName: string;
  agentId: string;
  agentStamp: string;
  /** The from-number the saved `numberId` belongs to. */
  numberFor: string;
  numberId: string;
  /** The account refused the built-in end_call tool; the agent is kept without it. */
  noEndCall: boolean;
}

const EMPTY: SavedSetup = { fromNumber: "", myNumber: "", callerName: "", agentId: "", agentStamp: "", numberFor: "", numberId: "", noEndCall: false };

export class SetupFile {
  readonly path: string;
  saved: SavedSetup = { ...EMPTY };
  private loaded = false;

  constructor(dataDir: string) {
    this.path = join(dataDir, "phone", "setup.json");
  }

  async load(): Promise<SavedSetup> {
    if (this.loaded) return this.saved;
    try {
      this.saved = { ...EMPTY, ...(JSON.parse(await readFile(this.path, "utf8")) as Partial<SavedSetup>) };
    } catch {
      this.saved = { ...EMPTY };
    }
    this.loaded = true;
    return this.saved;
  }

  async save(patch: Partial<SavedSetup>): Promise<SavedSetup> {
    await this.load();
    this.saved = { ...this.saved, ...patch };
    await writeJson(this.path, this.saved);
    return this.saved;
  }

  /** Applies a page update: numbers cleaned, a new from-number drops the old import. */
  async apply(u: SetupUpdate): Promise<SavedSetup> {
    const s = await this.load();
    const patch: Partial<SavedSetup> = {};
    if (u.fromNumber !== undefined) patch.fromNumber = u.fromNumber.trim() ? cleanNumber(u.fromNumber) : "";
    if (u.myNumber !== undefined) patch.myNumber = u.myNumber.trim() ? cleanNumber(u.myNumber, s.fromNumber) : "";
    if (u.callerName !== undefined) patch.callerName = u.callerName.trim().slice(0, 60);
    if (patch.fromNumber !== undefined && patch.fromNumber !== s.numberFor) Object.assign(patch, { numberFor: "", numberId: "" });
    return this.save(patch);
  }
}

/** The write still running for each path; the next one waits for it. */
const writing = new Map<string, Promise<void>>();

/**
 * Atomic JSON write (a temp file of its own, then rename), mode 0600. Writes to one path run one
 * at a time in call order, so the file always ends with the last value asked for.
 */
export function writeJson(path: string, value: unknown): Promise<void> {
  const text = JSON.stringify(value, null, 2);
  const prev = writing.get(path) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(async () => {
    await mkdir(dirname(path), { recursive: true });
    const tmp = `${path}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
    try {
      await writeFile(tmp, text, { mode: 0o600 });
      await rename(tmp, path);
    } catch (err) {
      await rm(tmp, { force: true }).catch(() => undefined);
      throw err;
    }
  });
  writing.set(path, next);
  void next.then(
    () => writing.get(path) === next && writing.delete(path),
    () => writing.get(path) === next && writing.delete(path),
  );
  return next;
}

const E164 = /^\+[1-9]\d{6,14}$/;

/**
 * `raw` as an E.164 number (+14155550100). A 10-digit number with no country code takes the
 * code of `home` when that is +1 or +91; anything else must carry its code.
 */
export function cleanNumber(raw: string, home = ""): string {
  const text = (raw ?? "").trim();
  let digits = text.replace(/[^\d+]/g, "");
  if (digits.startsWith("00")) digits = `+${digits.slice(2)}`;
  if (!digits.startsWith("+")) {
    const bare = digits.replace(/^0+/, "");
    if (bare.length === 10 && home.startsWith("+91")) digits = `+91${bare}`;
    else if (bare.length === 10 && home.startsWith("+1")) digits = `+1${bare}`;
    else throw new CallError(`"${text}" needs its country code, like +1 415 555 0100 or +44 20 7946 0000.`);
  }
  if (!E164.test(digits)) throw new CallError(`"${text}" is not a phone number that can be dialled.`);
  return digits;
}
