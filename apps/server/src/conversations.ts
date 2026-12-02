// Conversations on disk, so a server restart (or a `tsx watch` reload) keeps the chat list. One
// JSON file per conversation in <data>/conversations/<id>.json: its metadata, its items, the
// AG-UI message history and the harness session it ran on (to load it again where the harness
// can). Written atomically, user-only, at most once per `debounceMs` while a turn streams.

import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { itemsToMessages, type Conversation, type Item } from "@polly-kit/agui";

type AgUiMessage = ReturnType<typeof itemsToMessages>[number];

export interface SavedSession {
  harness: string;
  sessionId: string;
}

export interface SavedConversation {
  version: 1;
  conversation: Conversation;
  items: Item[];
  /** The AG-UI history, as GET /api/conversations/:id answers it (for readers of the file). */
  messages: AgUiMessage[];
  session?: SavedSession;
}

const ID = /^[A-Za-z0-9_-]{1,128}$/;

export interface ConversationStoreOptions {
  /** Longest wait between a change and its write (default 400 ms). */
  debounceMs?: number;
}

export class ConversationStore {
  readonly dir: string;
  private readonly timers = new Map<string, NodeJS.Timeout>();

  constructor(
    dataDir: string,
    /** The conversation as it is now, or null when it is gone. Read at write time. */
    private readonly snapshot: (id: string) => Omit<SavedConversation, "version" | "messages"> | null,
    private readonly opts: ConversationStoreOptions = {},
  ) {
    this.dir = join(dataDir, "conversations");
  }

  /** Every saved conversation, as a restart should show it: idle, with nothing left waiting. */
  load(): SavedConversation[] {
    if (!existsSync(this.dir)) return [];
    const out: SavedConversation[] = [];
    for (const name of readdirSync(this.dir)) {
      if (!name.endsWith(".json") || !ID.test(name.slice(0, -5))) continue;
      try {
        const raw = JSON.parse(readFileSync(join(this.dir, name), "utf8")) as Partial<SavedConversation>;
        if (raw.version !== 1 || !raw.conversation || typeof raw.conversation.id !== "string" || !Array.isArray(raw.items)) continue;
        if (`${raw.conversation.id}.json` !== name) continue;
        out.push(settle(raw as SavedConversation));
      } catch {
        // A broken file is skipped, not fatal.
      }
    }
    return out.sort((a, b) => a.conversation.createdAt - b.conversation.createdAt);
  }

  /** Saves `id` soon. Repeated calls while a turn streams share one write. */
  schedule(id: string): void {
    if (!ID.test(id) || this.timers.has(id)) return;
    const t = setTimeout(() => {
      this.timers.delete(id);
      this.write(id);
    }, this.opts.debounceMs ?? 400);
    t.unref?.();
    this.timers.set(id, t);
  }

  /** Writes every pending save now (shutdown, tests). */
  flush(): void {
    for (const [id, t] of [...this.timers]) {
      clearTimeout(t);
      this.timers.delete(id);
      this.write(id);
    }
  }

  remove(id: string): void {
    const t = this.timers.get(id);
    if (t) clearTimeout(t);
    this.timers.delete(id);
    if (ID.test(id)) rmSync(this.file(id), { force: true });
  }

  file(id: string): string {
    return join(this.dir, `${id}.json`);
  }

  private write(id: string): void {
    const now = this.snapshot(id);
    if (!now) return;
    const saved: SavedConversation = { version: 1, ...now, messages: itemsToMessages(now.items) };
    try {
      mkdirSync(this.dir, { recursive: true, mode: 0o700 });
      const file = this.file(id);
      const tmp = `${file}.${process.pid}.tmp`;
      writeFileSync(tmp, `${JSON.stringify(saved)}\n`, { mode: 0o600 });
      if (process.platform !== "win32") chmodSync(tmp, 0o600);
      renameSync(tmp, file);
    } catch (e) {
      console.error(`Could not save conversation ${id}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

/** A conversation as it comes back after a restart: no turn runs, so nothing is working or
 * waiting. Waiting asks are dropped, open steps end failed, streaming text ends. */
function settle(s: SavedConversation): SavedConversation {
  const { error: _error, ...conversation } = s.conversation;
  const items: Item[] = [];
  for (const i of s.items) {
    if (i.type === "approval") {
      if (i.status !== "waiting") items.push(i);
    } else if (i.type === "message") items.push(i.streaming ? { ...i, streaming: false } : i);
    else items.push(i.status === "pending" || i.status === "running" ? { ...i, status: "failed" } : i);
  }
  return { ...s, conversation: { ...conversation, state: "idle" }, items };
}
