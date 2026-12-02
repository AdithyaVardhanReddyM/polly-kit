// The brief an agent writes for one call, the secret screen it must pass, and how it reaches the
// voice agent: only as dynamic variables, never inside the voice agent's prompt.

import { z } from "zod";
import { CallError, type ClientData } from "./adapter.ts";

/** Languages the voice agent is offered in, by the code ElevenLabs takes. */
export const LANGUAGES = {
  en: "English",
  hi: "Hindi",
  ta: "Tamil",
  es: "Spanish",
  fr: "French",
  de: "German",
  pt: "Portuguese",
  it: "Italian",
  ja: "Japanese",
  ar: "Arabic",
} as const;
export type Language = keyof typeof LANGUAGES;
const LANGUAGE_CODES = Object.keys(LANGUAGES) as [Language, ...Language[]];

export const BriefInput = z.object({
  to: z.string().min(1).max(40).describe("The number to call, with its country code: +1 415 555 0100."),
  callee: z.string().min(1).max(120).describe('Who is called: "Corner Bistro", "the dentist on Main Street".'),
  goal: z.string().min(1).max(600).describe('The outcome wanted, specific: "Book a table for 4 this Saturday at 8pm."'),
  details: z.string().max(1200).optional().describe("Facts it may use: the name it is under, dates, party size, an existing booking reference."),
  flexibility: z.string().max(600).optional().describe('What it may accept instead: "7:30 to 9pm, or Sunday at the same time".'),
  never_agree_to: z.string().max(600).optional().describe('What it must not agree to: "prepaying, a deposit".'),
  may_share: z.string().max(600).optional().describe('What it may say about the user: "first name, party size".'),
  questions: z.array(z.string().max(300)).max(8).optional().describe("Things to find out on the call."),
  language: z.enum(LANGUAGE_CODES).optional().describe("The language to speak; leave out for English."),
  opening: z.string().max(300).optional().describe("The first line when they pick up, in the call's language. Leave out for the default."),
  share_callback: z.boolean().optional().describe("Whether it may give the user's own number as the callback number."),
});
export type BriefInput = z.infer<typeof BriefInput>;

/** A brief with every field filled and `to` in E.164. */
export interface Brief {
  to: string;
  callee: string;
  goal: string;
  details: string;
  flexibility: string;
  never_agree_to: string;
  may_share: string;
  questions: string[];
  language: Language;
  opening: string;
  share_callback: boolean;
}

/** The user's changes on the call card before Call now. */
export const BriefEdit = BriefInput.partial();
export type BriefEdit = z.infer<typeof BriefEdit>;

export function toBrief(b: BriefInput, base?: Brief): Brief {
  return {
    to: b.to ?? base?.to ?? "",
    callee: (b.callee ?? base?.callee ?? "").trim(),
    goal: (b.goal ?? base?.goal ?? "").trim(),
    details: (b.details ?? base?.details ?? "").trim(),
    flexibility: (b.flexibility ?? base?.flexibility ?? "").trim(),
    never_agree_to: (b.never_agree_to ?? base?.never_agree_to ?? "").trim(),
    may_share: (b.may_share ?? base?.may_share ?? "").trim(),
    questions: (b.questions ?? base?.questions ?? []).map((q) => q.trim()).filter(Boolean),
    language: b.language ?? base?.language ?? "en",
    opening: (b.opening ?? base?.opening ?? "").trim(),
    share_callback: b.share_callback ?? base?.share_callback ?? false,
  };
}

// Words that mark a secret the other side could talk the voice agent into reading out.
const SECRET_WORDS = [
  /\b(?:credit|debit)?\s*card\s*(?:number|no\.?|details)\b/,
  /\bcvv\b/, /\bcvc\b/, /\bcsc\b/, /\bsecurity code\b/,
  /\botp\b/, /\bone[- ]time (?:code|password|pin)\b/, /\bverification code\b/, /\b2fa code\b/,
  /\bpass(?:word|code|phrase)s?\b/,
  /\bpins?\b/,
  /\bssn\b/, /\bsocial security\b/, /\baadhaa?r\b/, /\bpan (?:number|card|no)\b/, /\bpassport (?:number|no)\b/,
  /\bdriv(?:er'?s|ing) licen[cs]e (?:number|no)\b/, /\b(?:national|government|tax) id\b/, /\bnational insurance\b/,
  /\bbank (?:account|details)\b/, /\baccount number\b/, /\brouting number\b/, /\bsort code\b/, /\biban\b/, /\bifsc\b/, /\bswift (?:code|bic)\b/,
];
// Any 13 to 19 digit run, spaces and dashes allowed between digits (card and account numbers).
const LONG_DIGITS = /(?:\d[ -]?){12,18}\d/;

export const SECRET_REFUSAL =
  "A brief must not carry card numbers, CVV codes, one-time codes, passwords, PINs, government ids or bank numbers. " +
  "Leave them out; the user handles payment and ids themselves.";

/** Throws when the brief holds a secret. Screens everything the voice agent could say aloud. */
export function screenSecrets(b: Brief): void {
  const text = [b.callee, b.goal, b.details, b.flexibility, b.may_share, b.opening, ...b.questions].join("\n").toLowerCase();
  if (LONG_DIGITS.test(text) || SECRET_WORDS.some((w) => w.test(text))) throw new CallError(SECRET_REFUSAL);
}

/** What the voice agent says when they pick up. Always says it is an AI assistant. */
export function firstMessage(b: Brief, callerName: string): string {
  const who = callerName.trim() || "my client";
  const opening = b.opening.trim();
  const says = (s: string) => /\bassistant\b|\bai\b|\ba\.i\./i.test(s);
  if (opening && says(opening)) return opening;
  if (b.language !== "en") {
    // The default line in English, then the opening (or nothing) in the call's language.
    return `Hi, this is an AI assistant calling for ${who}.${opening ? ` ${opening}` : ""}`;
  }
  if (opening) return `Hi, this is an AI assistant calling for ${who}. ${opening}`;
  return `Hi, this is an AI assistant calling on behalf of ${who}. Do you have a moment?`;
}

/** The call's client data: every brief field as a dynamic variable, the first line and language as overrides. */
export function clientData(b: Brief, callerName: string, myNumber: string): ClientData {
  return {
    dynamic_variables: {
      caller_name: callerName.trim() || "the user",
      callee: b.callee,
      goal: b.goal,
      details: b.details || "none",
      flexibility: b.flexibility || "nothing else",
      never_agree_to: b.never_agree_to || "anything outside the goal",
      may_share: b.may_share || "their first name",
      callback_number: b.share_callback && myNumber ? myNumber : "none",
      questions: b.questions.join("; ") || "nothing else",
    },
    conversation_config_override: { agent: { first_message: firstMessage(b, callerName), language: b.language } },
  };
}
