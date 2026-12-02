// Calls to the app's own server. The token comes from `?token=` on first load (shells open the
// page that way) and is kept for this tab only; in dev the Vite proxy adds it instead.

import type { CapApi } from "./capability-ui.ts";

const KEY = "pk-token";

function readToken(): string | null {
  const url = new URL(window.location.href);
  const given = url.searchParams.get("token");
  if (given) {
    sessionStorage.setItem(KEY, given);
    url.searchParams.delete("token");
    window.history.replaceState(null, "", url);
  }
  return sessionStorage.getItem(KEY);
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

export function capApi(id: string): CapApi {
  const base = `/cap/${id}`;
  return {
    base,
    fetch: (path, init = {}) => fetch(`${base}${path}`, { ...init, headers: { ...authHeaders(), ...(init.headers as Record<string, string> | undefined) } }),
    ws: (path) => {
      const url = new URL(`${base}${path}`, window.location.href);
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      if (token) url.searchParams.set("token", token);
      return new WebSocket(url);
    },
  };
}
