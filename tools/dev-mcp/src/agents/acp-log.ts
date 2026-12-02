// Reads the ACP wire tap (packages/acp/src/tap.ts writes one JSONL file per harness process into
// APP_ACP_TAP, which stack_up points at <run>/acp) and sums it up for acp_log.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export type TapLine = { t: number; dir: "start" | "in" | "out" | "err" | "exit"; msg: Record<string, unknown> };

export function readTap(path: string): TapLine[] {
  const out: TapLine[] = [];
  for (const raw of readFileSync(path, "utf8").split("\n")) {
    if (!raw.trim()) continue;
    try {
      out.push(JSON.parse(raw) as TapLine);
    } catch {
      // a line cut by a crash
    }
  }
  return out;
}

const short = (v: unknown, n = 160): string => {
  const t = typeof v === "string" ? v : (JSON.stringify(v) ?? "");
  return t.length > n ? `${t.slice(0, n)}…` : t;
};

/** One line in a few words. */
export function describeLine(l: TapLine): { t: string; dir: string; what: string; detail?: string } {
  const t = new Date(l.t * 1000).toISOString().slice(11, 23);
  const m = l.msg ?? {};
  if (l.dir === "start") return { t, dir: "start", what: `started ${short(m.command, 80)}` };
  if (l.dir === "exit") return { t, dir: "exit", what: `exited ${m.code ?? m.signal ?? m.error ?? ""}` };
  if (l.dir === "err") return { t, dir: "err", what: "stderr", detail: short(m.raw, 300) };
  if ("raw" in m) return { t, dir: l.dir, what: "not JSON", detail: short(m.raw) };
  const id = m.id !== undefined ? ` #${m.id}` : "";
  if (m.method === "session/update") {
    const u = ((m.params as Record<string, unknown> | undefined)?.update ?? {}) as Record<string, unknown>;
    const text = (u.content as { text?: string } | undefined)?.text ?? (u.title as string | undefined) ?? (u.status as string | undefined);
    return { t, dir: l.dir, what: `session/update ${String(u.sessionUpdate ?? "?")}`, ...(text ? { detail: short(text) } : {}) };
  }
  if (typeof m.method === "string") return { t, dir: l.dir, what: `${m.method}${id}`, detail: short(m.params, 240) };
  if ("error" in m) return { t, dir: l.dir, what: `error${id}`, detail: short(m.error, 300) };
  return { t, dir: l.dir, what: `result${id}`, detail: short(m.result, 240) };
}

const count = (map: Record<string, number>, k: string) => void (map[k] = (map[k] ?? 0) + 1);

/** What one tap file shows: methods, update kinds, tool names, errors, how it ended. */
export function summarizeTap(lines: TapLine[]) {
  const methods: Record<string, number> = {};
  const updates: Record<string, number> = {};
  const tools = new Set<string>();
  const errors: string[] = [];
  let exit: string | null = null;
  for (const l of lines) {
    const m = l.msg ?? {};
    if (l.dir === "exit") exit = String(m.code ?? m.signal ?? m.error ?? "");
    if (l.dir === "err" && /error|fail|panic/i.test(String(m.raw ?? ""))) errors.push(`stderr: ${short(m.raw, 200)}`);
    if (l.dir !== "in" && l.dir !== "out") continue;
    if (typeof m.method === "string") count(methods, `${l.dir === "in" ? "app->harness" : "harness->app"} ${m.method}`);
    if (m.method === "session/update") {
      const u = ((m.params as Record<string, unknown> | undefined)?.update ?? {}) as Record<string, unknown>;
      count(updates, String(u.sessionUpdate ?? "?"));
      if (u.sessionUpdate === "tool_call" && u.title) tools.add(String(u.title));
    }
    if (m.method === "session/request_permission") {
      const title = ((m.params as { toolCall?: { title?: string } } | undefined)?.toolCall?.title) ?? "permission";
      tools.add(`ask: ${title}`);
    }
    if ("error" in m && m.error) errors.push(`#${String(m.id ?? "?")}: ${short((m.error as { message?: string }).message ?? m.error, 200)}`);
  }
  return { lines: lines.length, methods, updates, tools: [...tools].slice(0, 50), errors: errors.slice(0, 20), exit };
}

/** Every tap file in `dir` (newest first), optionally only one conversation's (the tap label starts with its id). */
export function acpLog(dir: string, opts: { conversationId?: string; last?: number } = {}) {
  if (!existsSync(dir)) return { ok: true, dir, files: [], note: "no tap folder yet: start the stack and send a message" };
  const names = readdirSync(dir)
    .filter((f) => f.endsWith(".jsonl") && (!opts.conversationId || f.startsWith(opts.conversationId)))
    .sort()
    .reverse();
  // Recent lines for the newest file only: the rest are summaries.
  const files = names.map((f, i) => {
    const lines = readTap(join(dir, f));
    return { file: f, ...summarizeTap(lines), ...(i === 0 ? { recent: lines.slice(-(opts.last ?? 30)).map(describeLine) } : {}) };
  });
  return { ok: true, dir, files, ...(files.length ? {} : { note: opts.conversationId ? `no tap file for ${opts.conversationId}` : "no tap files yet: send a message first" }) };
}
