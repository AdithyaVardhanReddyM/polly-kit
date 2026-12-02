// A relay for remote MCP servers whose credentials must stay with the server (Glen's API key).
// The harness gets a local URL, /api/mcp-relay/<capability>/<name>, and the conversation's tool
// token; the server checks the token, then forwards the request to the one upstream URL the
// capability declared, adding the secret headers. So the agent never holds the key, and the
// relay can't be pointed anywhere else: the target comes from the manifest, never the request.
//
// Streamable HTTP MCP: POST (JSON or SSE answer), GET (an SSE stream), DELETE (end the session).
// Bodies and SSE streams pass through untouched; only an allowlist of headers crosses each way.

/** Where a relayed request goes, from the capability's `harnessMcp` entry. */
export interface RelayTarget {
  url: string;
  /** Plain headers plus the secret ones; added after the caller's, so the caller can't override them. */
  headers: Record<string, string>;
}

export const RELAY_PREFIX = "/api/mcp-relay";

/** Request headers an MCP client needs; nothing else (no Authorization, no cookies) goes upstream. */
const FORWARD_REQUEST = ["accept", "content-type", "mcp-session-id", "mcp-protocol-version", "last-event-id"];
/** Response headers the client needs back. */
const FORWARD_RESPONSE = ["content-type", "mcp-session-id", "cache-control"];

export const relayPath = (capability: string, name: string): string => `${RELAY_PREFIX}/${encodeURIComponent(capability)}/${encodeURIComponent(name)}`;

/** Parses `/api/mcp-relay/<capability>/<name>`; null for anything else (no deeper paths). */
export function parseRelayPath(pathname: string): { capability: string; name: string } | null {
  const m = /^\/api\/mcp-relay\/([^/]+)\/([^/]+)$/.exec(pathname);
  if (!m) return null;
  try {
    return { capability: decodeURIComponent(m[1]!), name: decodeURIComponent(m[2]!) };
  } catch {
    return null;
  }
}

export async function relay(req: Request, target: RelayTarget, fetchImpl: typeof fetch = fetch): Promise<Response> {
  if (!["GET", "POST", "DELETE"].includes(req.method)) return Response.json({ error: "Only GET, POST and DELETE are relayed." }, { status: 405 });
  if (!/^https:\/\//i.test(target.url)) return Response.json({ error: "The relay only reaches https servers." }, { status: 502 });
  const headers = new Headers();
  for (const name of FORWARD_REQUEST) {
    const v = req.headers.get(name);
    if (v !== null) headers.set(name, v);
  }
  for (const [k, v] of Object.entries(target.headers)) headers.set(k, v);
  let upstream: Response;
  try {
    upstream = await fetchImpl(target.url, {
      method: req.method,
      headers,
      ...(req.method === "POST" ? { body: await req.arrayBuffer() } : {}),
      signal: req.signal,
      redirect: "error", // a redirect could carry the key somewhere else
    });
  } catch {
    // Never pass the upstream error on: it can name the URL or echo headers.
    return Response.json({ error: "The remote MCP server could not be reached." }, { status: 502 });
  }
  const out = new Headers();
  for (const name of FORWARD_RESPONSE) {
    const v = upstream.headers.get(name);
    if (v !== null) out.set(name, v);
  }
  return new Response(upstream.body, { status: upstream.status, headers: out });
}
