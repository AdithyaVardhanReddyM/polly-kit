// Run folders, scrubbing, clipping and tool results. Every tool result goes through result() or
// fail(), so nothing leaves app-dev unscrubbed.

import { mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** `tools/dev-mcp/` (this file is `tools/dev-mcp/src/run.ts`). */
export const PACKAGE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * The repo root: `APP_REPO_ROOT`, else `../..` from the package. A relative value is taken from
 * where the client ran `pnpm --dir tools/dev-mcp start` (pnpm's INIT_CWD), since pnpm runs the
 * script inside tools/dev-mcp.
 */
export function repoRoot(env: NodeJS.ProcessEnv = process.env): string {
  return env.APP_REPO_ROOT ? resolve(env.INIT_CWD ?? process.cwd(), env.APP_REPO_ROOT) : resolve(PACKAGE_DIR, "..", "..");
}

export const KEEP_RUNS = 10;
const SUBFOLDERS = ["data", "shots", "logs", "acp", "scenarios"] as const;

export type Run = { id: string; dir: string } & Record<(typeof SUBFOLDERS)[number], string>;

/** Where runs go: `APP_DEV_OUT` (tests), else `tools/dev-mcp/.runs/` (git-ignored). */
export const runsRoot = (env: NodeJS.ProcessEnv = process.env): string => (env.APP_DEV_OUT ? resolve(env.APP_DEV_OUT) : join(PACKAGE_DIR, ".runs"));

const pad = (n: number) => String(n).padStart(2, "0");
/** `yyyymmdd-hhmmss` in local time. */
export const runId = (d: Date): string =>
  `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;

const RUN_NAME = /^\d{8}-\d{6}(-\d+)?$/;

/** Deletes all but the newest `keep` run folders under `root`. Only touches names shaped like a run id. */
export function pruneRuns(root: string, keep = KEEP_RUNS): string[] {
  let names: string[];
  try {
    names = readdirSync(root).filter((n) => RUN_NAME.test(n) && statSync(join(root, n)).isDirectory());
  } catch {
    return [];
  }
  const key = (n: string) => {
    const [d, t, s] = n.split("-");
    return `${d}${t}${(s ?? "1").padStart(4, "0")}`;
  };
  names.sort((a, b) => (key(a) < key(b) ? 1 : -1));
  const gone = names.slice(keep);
  for (const n of gone) rmSync(join(root, n), { recursive: true, force: true });
  return gone;
}

/** A fresh run folder with its subfolders; then prunes so `keep` runs remain (this one included). */
export function newRun(root = runsRoot(), now = new Date(), keep = KEEP_RUNS): Run {
  mkdirSync(root, { recursive: true });
  const base = runId(now);
  let id = base;
  for (let i = 2; ; i++) {
    try {
      mkdirSync(join(root, id));
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      id = `${base}-${i}`;
    }
  }
  const dir = join(root, id);
  const run = { id, dir } as Run;
  for (const s of SUBFOLDERS) {
    run[s] = join(dir, s);
    mkdirSync(run[s], { recursive: true });
  }
  pruneRuns(root, keep);
  return run;
}

// ---- Scrubbing -------------------------------------------------------------------------------

const known = new Set<string>();
/** Remember a secret (the server token) so scrub() always removes it. Ignores strings under 6 characters. */
export function addSecret(secret: string | null | undefined): void {
  if (secret && secret.length >= 6) known.add(secret);
}

const REDACTED = "[redacted]";
const KEY_PATTERNS: RegExp[] = [
  /AIza[0-9A-Za-z_-]{30,}/g, // Google / Gemini
  /\bsk[-_](?:ant-|proj-)?[A-Za-z0-9_-]{16,}/g, // OpenAI, ElevenLabs
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, // AWS access key id
  /\bgh[pousr]_[A-Za-z0-9]{30,}/g, // GitHub
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g, // Slack
  /\be2b_[A-Za-z0-9]{16,}/g, // E2B
  /\bbb_(?:live|test)_[A-Za-z0-9_-]{12,}/g, // Browserbase
  /\bdtn_[A-Za-z0-9]{16,}/g, // Daytona
  /\bAC[0-9a-f]{32}\b/g, // Twilio account SID
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, // JWTs
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g,
];
const BEARER = /\b(Bearer|Basic)\s+[^\s"',;]+/gi;
const QUERY = /([?&](?:token|key|api_?key|secret|access_token)=)[^&\s"'#]+/gi;
const ENV_ASSIGN = /\b([A-Z0-9_]*(?:API_KEY|_KEY|TOKEN|SECRET|PASSWORD|_SID))=([^\s"']+)/g;
const JSON_FIELD = /("[A-Za-z0-9_]*(?:token|secret|password|authorization|api_?key|apiKey|privateKey|private_key|accessKey|access_key)"\s*:\s*)"([^"\\]|\\.)*"/gi;

/** Removes secrets from any text: known secrets, key shapes, Bearer values, key-named fields and query params. */
export function scrub(text: string): string {
  let out = text;
  for (const s of known) out = out.split(s).join(REDACTED);
  out = out.replace(JSON_FIELD, `$1"${REDACTED}"`);
  out = out.replace(BEARER, `$1 ${REDACTED}`);
  out = out.replace(QUERY, `$1${REDACTED}`);
  out = out.replace(ENV_ASSIGN, `$1=${REDACTED}`);
  for (const p of KEY_PATTERNS) out = out.replace(p, REDACTED);
  return out;
}

// ---- Clipping and results -------------------------------------------------------------------

export const MAX_CHARS = 20_000;

/** Cuts text to `max` characters, saying how much was dropped. */
export function clip(text: string, max = MAX_CHARS): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max)}\n…[clipped: ${text.length - max} of ${text.length} characters dropped]`;
}

export const lastLines = (lines: string[], n = 14): string => lines.slice(-n).join("\n");

export type ToolResult = { content: Array<{ type: "text"; text: string }>; isError?: boolean };

/** A tool result: `value` as pretty JSON, scrubbed, clipped. */
export function result(value: unknown, max = MAX_CHARS): ToolResult {
  return { content: [{ type: "text", text: clip(scrub(JSON.stringify(value, null, 2) ?? "null"), max) }] };
}

/** A failed tool call in words: `{ ok: false, error }` with isError. */
export function fail(message: string, extra: Record<string, unknown> = {}): ToolResult {
  return { ...result({ ok: false, error: message, ...extra }), isError: true };
}

/** An error whose message is meant for the agent as-is. */
export class DevError extends Error {}

/** The words for any thrown value: a message, never a stack. */
export const errorWords = (e: unknown): string => (e instanceof Error ? e.message : String(e)) || "unknown error";

/** True for loopback addresses only. */
export function isLocalUrl(url: string): boolean {
  try {
    const h = new URL(url).hostname;
    return h === "127.0.0.1" || h === "localhost" || h === "[::1]";
  } catch {
    return false;
  }
}
