// What kind of thing an app action is: `read`, `write` or `ask` (always ask the user).
//
// Pure. The rule, in order:
// 1. A destructive hint means `ask`.
// 2. A sending, deleting or money word in the name means `ask`. The one exception is a
//    read-only hint on an action whose first verb is a reading one ("list send-as addresses").
// 3. A read-only hint means `read`; a create or update hint means `write`.
// 4. With no hint, the name's first word decides, when it is a reading or a writing verb.
// 5. Anything else is `ask`. An action that cannot be placed is never allowed quietly.

export type ActionClass = "read" | "write" | "ask";
export type Level = "read" | "write";

// Sending: something leaves the account. Deleting: something is lost or taken away.
export const ASK_WORDS = new Set([
  "send", "reply", "forward", "share", "invite", "publish", "broadcast", "notify",
  "delete", "remove", "trash", "archive", "purge", "destroy", "empty", "clear", "revoke",
  "unshare", "kick", "ban", "wipe", "erase", "discard", "cancel", "close", "leave",
  // Money: paying, buying or booking always goes to the user.
  "pay", "transfer", "purchase", "buy", "checkout", "charge", "refund", "book", "order",
  "subscribe", "unsubscribe", "accept", "decline",
]);
export const READ_WORDS = new Set([
  "list", "get", "search", "read", "fetch", "find", "lookup", "query", "view", "retrieve",
  "count", "check", "download", "show", "describe",
]);
export const WRITE_WORDS = new Set([
  "create", "update", "add", "edit", "insert", "upload", "set", "rename", "append", "copy",
  "duplicate", "patch", "modify", "write", "save", "draft", "label", "mark", "assign",
  "star", "pin", "move", "comment", "upsert", "replace", "restore", "open", "join",
]);
// Words for a message that goes to someone: posting or scheduling one is sending it.
const MESSAGE_WORDS = new Set(["message", "email", "mail", "dm", "chat"]);
const OUTBOUND_VERBS = new Set(["post", "schedule"]);

const VOCAB = new Set([...ASK_WORDS, ...READ_WORDS, ...WRITE_WORDS, ...MESSAGE_WORDS, ...OUTBOUND_VERBS]);
const IRREGULAR: Record<string, string> = { replies: "reply", sent: "send", copies: "copy", queries: "query", emails: "email" };
const CUTS: [string, string][] = [["ing", ""], ["ing", "e"], ["ed", ""], ["ed", "e"], ["es", ""], ["s", ""], ["d", ""]];

/** `sends` -> `send`, `sharing` -> `share`, `deleted` -> `delete`. Unknown words pass through. */
export function stem(word: string): string {
  if (VOCAB.has(word)) return word;
  const irregular = IRREGULAR[word];
  if (irregular) return irregular;
  for (const [cut, add] of CUTS) {
    if (word.endsWith(cut)) {
      const base = word.slice(0, -cut.length) + add;
      if (VOCAB.has(base)) return base;
    }
  }
  return word;
}

/** The action's name as lower-case stems, without the app's own name in front. */
export function wordsOf(app: string, action: string): string[] {
  const spaced = action.replace(/([a-z0-9])([A-Z])/g, "$1 $2");
  const words = spaced.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map(stem);
  const prefixes = new Set([app.toLowerCase(), "google", "googledrive", "drive"]);
  while (words.length && prefixes.has(words[0]!)) words.shift();
  return words;
}

export function classify(app: string, action: string, hints: Iterable<string> = []): ActionClass {
  const h = new Set([...hints].map((t) => t.toLowerCase()));
  if (h.has("destructivehint")) return "ask";
  const words = wordsOf(app, action);
  // Only the first word counts as the verb: in "run query or mutation", "query" is a noun.
  const lead = words[0];
  const asks =
    words.some((w) => ASK_WORDS.has(w)) ||
    (words.some((w) => OUTBOUND_VERBS.has(w)) && words.some((w) => MESSAGE_WORDS.has(w)));
  const readOnly = h.has("readonlyhint");
  if (asks && !(readOnly && lead !== undefined && READ_WORDS.has(lead))) return "ask";
  if (readOnly) return "read";
  if (h.has("createhint") || h.has("updatehint")) return "write";
  if (lead !== undefined && READ_WORDS.has(lead)) return "read";
  if (lead !== undefined && WRITE_WORDS.has(lead)) return "write";
  return "ask";
}

/** Whether a grant level allows an action class. Write includes read; nothing covers `ask`. */
export function covers(level: Level | undefined, cls: ActionClass): boolean {
  if (cls === "read") return level === "read" || level === "write";
  if (cls === "write") return level === "write";
  return false;
}
