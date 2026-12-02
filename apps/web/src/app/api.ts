// Calls to the app's own server. The token comes from `?token=` on first load (shells open the
// page that way) and is kept for this tab only; in dev the Vite dev server puts it in a
// <meta name="app-token"> tag instead (vite.config.ts). The proxy itself adds nothing.

import type { CapApi } from "@polly-kit/capability-kit";

const KEY = "pk-token";

function readToken(): string | null {
  if (typeof window === "undefined") return null; // tests run without a page
  const url = new URL(window.location.href);
  const given = url.searchParams.get("token");
  if (given) {
    sessionStorage.setItem(KEY, given);
    url.searchParams.delete("token");
    window.history.replaceState(null, "", url);
    return given;
  }
  const dev = document.querySelector<HTMLMetaElement>('meta[name="app-token"]')?.content;
  return dev || sessionStorage.getItem(KEY);
}

export const token = readToken();

export const authHeaders = (): Record<string, string> => (token ? { Authorization: `Bearer ${token}` } : {});

export async function api<T = unknown>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { ...(init.body ? { "content-type": "application/json" } : {}), ...authHeaders(), ...(init.headers as Record<string, string> | undefined) },
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? `The server answered ${res.status}.`);
  }
  return (res.status === 204 || res.status === 202 ? undefined : await res.json()) as T;
}

function socket(path: string): WebSocket {
  const url = new URL(path, window.location.href);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  if (token) url.searchParams.set("token", token);
  return new WebSocket(url);
}

const apis = new Map<string, CapApi>();

/** The handle capability UI gets on its routes, one per capability (stable, so effects that
 * depend on it do not re-run). In Settings it can also save keys. */
export function capApi(id: string, inSettings = false): CapApi {
  const cacheKey = `${id}${inSettings ? ":settings" : ""}`;
  const known = apis.get(cacheKey);
  if (known) return known;
  const base = `/cap/${id}`;
  const made: CapApi = {
    base,
    fetch: (path, init = {}) => fetch(`${base}${path}`, { ...init, headers: { ...authHeaders(), ...(init.headers as Record<string, string> | undefined) } }),
    ws: (path) => socket(`${base}${path}`),
    ...(inSettings ? { saveKeys: async (keys: Record<string, string | null>) => void (await api("/api/settings", { method: "PUT", body: JSON.stringify({ keys }) })) } : {}),
  };
  apis.set(cacheKey, made);
  return made;
}

/** Every conversation's events (`/api/events`). */
export const eventsSocket = (): WebSocket => socket("/api/events");
