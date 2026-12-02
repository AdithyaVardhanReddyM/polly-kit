// What kind of thing an app action is: `read`, `write` or `ask` (always ask the user).
//
// Pure. The rule, in order:
// 1. A destructive hint means `ask`.
// 2. A sending, deleting, sharing or money word in the name means `ask`. The one exception is a
//    read-only hint on an action whose first verb is a reading one ("list send-as addresses").
// 3. Unless it only reads (a read-only hint, or a reading first verb): a word about who can see
//    or reach something (collaborator, member, permission, visibility, attendee, comment, post,
//    repository, ...) in the name, or such an argument (attendees, visibility, private, ...),
//    means `ask`. Adding a collaborator, inviting to an event, commenting on an issue or
//    changing a repository can show the user's things to other people.
// 4. A read-only hint means `read`; a create or update hint means `write`.
// 5. With no hint, the name's first word decides, when it is a reading or a writing verb.
// 6. Anything else is `ask`. An action that cannot be placed is never allowed quietly.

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
  // Access: someone else gets to see or act.
  "grant", "tweet", "retweet", "repost",
]);
// Who can see or reach something. These ask only when the action changes something: listing
// collaborators or reading comments stays a read.
export const ACCESS_WORDS = new Set([
  "access", "permission", "collaborator", "member", "membership", "visibility", "public", "acl", "role",
  "attendee", "invitee", "guest", "comment", "post", "repository", "repo", "organization", "org", "team",
]);
// Argument names that invite people or change who can see something (compared lower-case,
// without `_` and `-`).
const ACCESS_ARGS = new Set([
  "attendee", "attendees", "invitee", "invitees", "guest", "guests", "collaborator", "collaborators", "member", "members",
  "permission", "permissions", "role", "visibility", "private", "public", "isprivate", "ispublic", "acl", "share",
  "shared", "sharewith", "sharing", "sendupdates", "sendnotifications", "notifyattendees",
]);
export const READ_WORDS = new Set([
  "list", "get", "search", "read", "fetch", "find", "lookup", "query", "view", "retrieve",
  "count", "check", "download", "show", "describe",
]);
export const WRITE_WORDS = new Set([
  "create", "update", "add", "edit", "insert", "upload", "set", "rename", "append", "copy",
  "duplicate", "patch", "modify", "write", "save", "draft", "label", "mark", "assign",
  "star", "pin", "move", "upsert", "replace", "restore", "open", "join",
]);
// Words for a message that goes to someone: posting or scheduling one is sending it.
const MESSAGE_WORDS = new Set(["message", "email", "mail", "dm", "chat"]);
const OUTBOUND_VERBS = new Set(["post", "schedule"]);

const VOCAB = new Set([...ASK_WORDS, ...ACCESS_WORDS, ...READ_WORDS, ...WRITE_WORDS, ...MESSAGE_WORDS, ...OUTBOUND_VERBS]);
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

/** True when an argument (top level, or one level down) invites people or changes who can see something. */
export function accessArgs(args: unknown, depth = 0): boolean {
  if (!args || typeof args !== "object" || Array.isArray(args) || depth > 1) return false;
  for (const [k, v] of Object.entries(args as Record<string, unknown>)) {
    if (v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0)) continue;
    if (ACCESS_ARGS.has(k.toLowerCase().replace(/[-_]/g, ""))) return true;
    if (accessArgs(v, depth + 1)) return true;
  }
  return false;
}

/** `args`, when given, are the arguments of this one call (app_run); app_find_actions has none. */
export function classify(app: string, action: string, hints: Iterable<string> = [], args?: unknown): ActionClass {
  const h = new Set([...hints].map((t) => t.toLowerCase()));
  if (h.has("destructivehint")) return "ask";
  const words = wordsOf(app, action);
  // Only the first word counts as the verb: in "run query or mutation", "query" is a noun.
  const lead = words[0];
  const asks =
    words.some((w) => ASK_WORDS.has(w)) ||
    (words.some((w) => OUTBOUND_VERBS.has(w)) && words.some((w) => MESSAGE_WORDS.has(w)));
  const readOnly = h.has("readonlyhint");
  const readLead = lead !== undefined && READ_WORDS.has(lead);
  if (asks && !(readOnly && readLead)) return "ask";
  if (!readOnly && !readLead && (words.some((w) => ACCESS_WORDS.has(w)) || accessArgs(args))) return "ask";
  if (readOnly) return "read";
  if (h.has("createhint") || h.has("updatehint")) return "write";
  if (readLead) return "read";
  if (lead !== undefined && WRITE_WORDS.has(lead)) return "write";
  return "ask";
}

/** Whether a grant level allows an action class. Write includes read; nothing covers `ask`. */
export function covers(level: Level | undefined, cls: ActionClass): boolean {
  if (cls === "read") return level === "read" || level === "write";
  if (cls === "write") return level === "write";
  return false;
}
