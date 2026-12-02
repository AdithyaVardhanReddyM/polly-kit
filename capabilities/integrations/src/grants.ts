// Which apps the agent may use without asking, and at what level.
//
//   <dataDir>/integrations/grants.json   { "version": 1, "grants": [...] }
//
// A grant names an app, a level (`read` or `write`; write includes read) and a scope: one
// conversation, or always. The file is read fresh on every check, never cached, so a grant
// removed in the panel or by hand stops counting on the very next call. Writes go through a
// temp file and a rename, so a crash never leaves half a file.

import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type ActionClass, covers, type Level } from "./classify.ts";

export type Scope = "conversation" | "always";

export interface Grant {
  id: string;
  app: string;
  level: Level;
  scope: Scope;
  conversationId?: string; // set when scope is "conversation"
  at: number;
}

export class GrantStore {
  readonly path: string;

  constructor(dataDir: string) {
    this.path = join(dataDir, "integrations", "grants.json");
  }

  list(): Grant[] {
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(this.path, "utf8"));
    } catch {
      return [];
    }
    const items = raw && typeof raw === "object" && Array.isArray((raw as { grants?: unknown }).grants) ? (raw as { grants: unknown[] }).grants : [];
    return items.filter(isGrant); // One bad entry does not lose the rest.
  }

  /** Grants that apply to this conversation and app. */
  matching(conversationId: string, app: string): Grant[] {
    return this.list().filter((g) => g.app === app && (g.scope === "always" || g.conversationId === conversationId));
  }

  /** The grant that lets this action class run here, or undefined. Always undefined for `ask`. */
  allows(conversationId: string, app: string, cls: ActionClass): Grant | undefined {
    return this.matching(conversationId, app).find((g) => covers(g.level, cls));
  }

  /** Saves a grant, replacing an earlier one for the same app and scope (and conversation). */
  add(app: string, level: Level, scope: Scope, conversationId?: string): Grant {
    if (scope === "conversation" && !conversationId) throw new Error("A conversation grant needs a conversation.");
    const grant: Grant = { id: `grant-${randomUUID()}`, app, level, scope, ...(scope === "conversation" ? { conversationId } : {}), at: Date.now() };
    const kept = this.list().filter((g) => !(g.app === app && g.scope === scope && g.conversationId === grant.conversationId));
    this.#save([...kept, grant]);
    return grant;
  }

  remove(id: string): boolean {
    const all = this.list();
    const kept = all.filter((g) => g.id !== id);
    if (kept.length === all.length) return false;
    this.#save(kept);
    return true;
  }

  #save(grants: Grant[]): void {
    mkdirSync(join(this.path, ".."), { recursive: true });
    const tmp = `${this.path}.${process.pid}.${randomUUID()}.tmp`;
    writeFileSync(tmp, `${JSON.stringify({ version: 1, grants }, null, 2)}\n`, { mode: 0o600 });
    renameSync(tmp, this.path);
  }
}

function isGrant(v: unknown): v is Grant {
  if (!v || typeof v !== "object") return false;
  const g = v as Record<string, unknown>;
  return (
    typeof g.id === "string" &&
    typeof g.app === "string" &&
    (g.level === "read" || g.level === "write") &&
    (g.scope === "always" || (g.scope === "conversation" && typeof g.conversationId === "string"))
  );
}
