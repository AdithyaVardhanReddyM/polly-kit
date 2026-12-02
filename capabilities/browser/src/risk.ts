import type { Risk } from "@polly-kit/capability-kit";
import type { FieldKind } from "./adapter.ts";

/** Whole words that make a click (or Enter) need approval. */
export const DANGER_WORDS = ["send", "pay", "buy", "purchase", "delete", "remove", "submit", "publish", "order", "checkout", "transfer"] as const;

const DANGER = new RegExp(`\\b(${DANGER_WORDS.join("|")})\\b`, "i");

export function dangerWord(label: string): string | undefined {
  return DANGER.exec(label)?.[1]?.toLowerCase();
}

export type Action =
  | { op: "click"; label: string }
  | { op: "type"; kind?: FieldKind }
  | { op: "press"; key: string; label?: string };

/**
 * Risk of one page action. Typing into a password field asks; a click, or Enter, on an
 * element whose label holds a danger word asks; everything else is a write.
 * shortcut: Enter in a plain field of a form whose submit button says "Pay" is a write;
 * look up the form's submit button if that turns out to matter.
 */
export function classify(a: Action): Risk {
  if (a.op === "type") return a.kind === "password" ? "ask" : "write";
  if (a.op === "click") return dangerWord(a.label) ? "ask" : "write";
  return isEnter(a.key) && a.label && dangerWord(a.label) ? "ask" : "write";
}

export function isEnter(key: string): boolean {
  return /^(numpad)?enter$|^return$/i.test(key.trim());
}
