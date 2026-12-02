// Turns any thrown value into one plain sentence: no stack, no secrets.

const AUTH_HEADER = /\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const VENDOR_PREFIX = /\b(sk|pk|rk|xox[abprs]?|ghp|gho|ghs|github_pat|glpat|AKIA|ASIA|AIza)[-_]?[A-Za-z0-9_-]{12,}/g;
const NAMED_VALUE = /\b([A-Za-z_]*(?:key|token|secret|password|passwd|auth|signature)[A-Za-z_]*)(["']?\s*[:=]\s*["']?)[^\s"'&,;]+/gi;
const JWT = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g;
const LONG_HEX = /\b[A-Fa-f0-9]{32,}\b/g;
const LONG_B64 = /[A-Za-z0-9+/_-]{40,}={0,2}/g;

export function scrubSecrets(text: string): string {
  return text
    .replace(AUTH_HEADER, "$1 [hidden]")
    .replace(NAMED_VALUE, "$1$2[hidden]")
    .replace(VENDOR_PREFIX, "[hidden]")
    .replace(JWT, "[hidden]")
    .replace(LONG_HEX, "[hidden]")
    .replace(LONG_B64, "[hidden]");
}

/** One sentence the agent can read: first line of the message, secrets hidden, ends with a period. */
export function plainError(err: unknown, fallback = "The tool failed."): string {
  let msg = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  msg = (msg.split("\n").find((l) => l.trim() && !/^\s*at\s/.test(l)) ?? "").trim();
  msg = msg.replace(/^[A-Z][A-Za-z]*Error:\s*/, "");
  msg = scrubSecrets(msg);
  if (!msg) return fallback;
  if (msg.length > 300) msg = `${msg.slice(0, 297)}...`;
  msg = msg[0]!.toUpperCase() + msg.slice(1);
  return /[.!?]$/.test(msg) ? msg : `${msg}.`;
}
