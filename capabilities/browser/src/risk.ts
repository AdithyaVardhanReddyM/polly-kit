import type { Risk } from "@polly-kit/capability-kit";
import type { FieldKind } from "./adapter.ts";

/** Words that make a click (or Enter) need approval. Each also matches the forms in DANGER_FORMS. */
export const DANGER_WORDS = [
  "pay", "checkout", "purchase", "order", "buy", "confirm", "submit", "send", "post", "publish", "book", "reserve",
  "reply", "share", "place", "delete", "remove", "transfer", "subscribe", "sign", "agree", "accept",
] as const;

// Whole words only, with the forms a button label uses. "Sender", "Ordering guide" and
// "Bookmark" stay plain; "Sign in", "Sign out" and "Sign on" are navigation, "Sign up" is not.
const DANGER_FORMS = [
  "pay", "pays", "paying", "payment", "payments", "check\\s*-?\\s*out", "purchases?", "purchasing", "order", "buy", "buying",
  "confirm", "submit", "send", "sending", "resend", "post", "publish", "book", "booking", "reserve", "reservation",
  "reply", "share", "place", "delete", "remove", "transfer", "subscribe", "unsubscribe", "signup",
  "sign(?!\\s*-?\\s*(?:in|out|on)\\b)", "agree", "accept",
];

const DANGER = new RegExp(`\\b(${DANGER_FORMS.join("|")})\\b`, "i");

export function dangerWord(label: string): string | undefined {
  return DANGER.exec(label)?.[1]?.toLowerCase().replace(/\s+/g, " ");
}

// Field names, labels and autocomplete values of card numbers, security codes, passwords and
// government ids (`cc-number`, `cc-csc`, `current-password`, `ssn`, ...).
const SENSITIVE = /(cc[-_ ]?(?:num|number|csc|cvc|exp)|card[-_ ]?(?:number|num|no)\b|credit[-_ ]?card|\b(?:cvc|cvv|cvv2|csc)\b|security[-_ ]?code|pass(?:word|wd|code)|\bssn\b|social[-_ ]?security|one[-_ ]?time[-_ ]?code)/i;

/** True when a field's label or attributes look like a card number, security code, password or SSN. */
export function sensitiveField(text: string): boolean {
  return SENSITIVE.test(text);
}

/** Roles a click on an unlabeled element inside a form could submit with. */
const PRESSABLE = new Set(["button", "link", "menuitem"]);

export type Action =
  | { op: "click"; label: string; role?: string; inForm?: boolean }
  | { op: "type"; kind?: FieldKind; label?: string; hints?: string }
  | { op: "press"; key: string; label?: string; submits?: boolean; submitLabel?: string };

/**
 * Risk of one page action; everything not listed is a write.
 * - type: a password field, or one whose label or attributes look like a card number,
 *   security code, password or SSN, asks.
 * - click: a label with a danger word asks; so does a button with no label inside a form.
 * - Enter: a danger word on the focused element asks. Where Enter submits a form or sends a
 *   message, the form's submit button decides: a danger word asks, and so does a missing or
 *   unlabeled button, or a textarea or editable area with no form to look at.
 */
export function classify(a: Action): Risk {
  if (a.op === "type") return a.kind === "password" || sensitiveField(`${a.label ?? ""} ${a.hints ?? ""}`) ? "ask" : "write";
  if (a.op === "click") {
    if (dangerWord(a.label)) return "ask";
    return !a.label.trim() && a.inForm && PRESSABLE.has(a.role ?? "button") ? "ask" : "write";
  }
  if (!isEnter(a.key)) return "write";
  if (a.label && dangerWord(a.label)) return "ask";
  if (!a.submits) return "write";
  return a.submitLabel?.trim() && !dangerWord(a.submitLabel) ? "write" : "ask";
}

export function isEnter(key: string): boolean {
  return /^(numpad)?enter$|^return$/i.test(key.trim());
}

/**
 * True for a URL whose host is this computer or a private network: localhost, *.localhost,
 * *.local, *.internal, a name with no dot, and loopback, private, link-local and unique-local
 * addresses. Only http and https URLs count.
 */
export function privateHost(raw: string): boolean {
  let url: URL;
  try { url = new URL(raw); } catch { return false; }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (host.startsWith("[")) {
    const v6 = host.slice(1, -1);
    if (v6 === "::1" || v6 === "::") return true;
    const mapped = /^::ffff:(.+)$/.exec(v6)?.[1];
    if (mapped) return mapped.includes(".") ? privateV4(mapped) : privateMappedHex(mapped);
    return /^f[cd][0-9a-f]{2}:/.test(v6) || /^fe[89ab][0-9a-f]:/.test(v6);
  }
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return privateV4(host);
  if (!host.includes(".")) return true;
  return /\.(localhost|local|internal|lan|home\.arpa)$/.test(host);
}

function privateV4(host: string): boolean {
  const [a = -1, b = -1] = host.split(".").map(Number);
  return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
}

/** `::ffff:7f00:1` style (the URL parser writes mapped IPv4 in hex). */
function privateMappedHex(rest: string): boolean {
  const [hi = "", lo = ""] = rest.split(":");
  const n = (parseInt(hi, 16) << 16) | parseInt(lo, 16);
  if (!Number.isFinite(n)) return false;
  return privateV4([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join("."));
}
