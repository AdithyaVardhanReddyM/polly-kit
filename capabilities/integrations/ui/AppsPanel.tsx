import { useCallback, useEffect, useState } from "react";
import type { AppInfo } from "../src/adapter.ts";
import type { Grant } from "../src/grants.ts";
import { type CapApi, call, s } from "./shared.ts";

const LEVEL: Record<string, string> = { read: "May read", write: "May read and change" };

/** Side panel: the apps, linked or not, and the grants with Revoke. */
export function AppsPanel({ api, conversationId }: { api: CapApi; conversationId: string }) {
  const [apps, setApps] = useState<AppInfo[]>([]);
  const [grants, setGrants] = useState<Grant[]>([]);
  const [error, setError] = useState<string>();

  const load = useCallback(async () => {
    try {
      const r = await call<{ apps: AppInfo[]; grants: Grant[] }>(api, "/apps");
      setApps(r.apps);
      setGrants(r.grants);
      setError(undefined);
    } catch (err) {
      setError((err as Error).message);
    }
  }, [api]);
  useEffect(() => void load(), [load]);

  const connect = async (app: string) => {
    try {
      const { url } = await call<{ url: string }>(api, "/connect", { app });
      window.open(url, "_blank", "noopener,noreferrer");
    } catch (err) {
      setError((err as Error).message);
    }
  };
  const revoke = async (id: string) => {
    try {
      await call(api, "/grants/delete", { id });
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  };
  const nameOf = (slug: string) => apps.find((a) => a.slug === slug)?.name ?? slug;
  const shown = grants.filter((g) => g.scope === "always" || g.conversationId === conversationId);

  return (
    <div style={s.root}>
      {error && <p style={s.error} role="alert">{error}</p>}
      <section style={s.card} aria-label="Apps">
        <p style={s.h}>Apps</p>
        {apps.map((a) => (
          <div key={a.slug} style={s.row}>
            <span style={s.grow}>{a.name}</span>
            {a.linked ? null : (
              <>
                <span style={s.muted}>Not linked</span>
                <button style={s.btn} type="button" onClick={() => connect(a.slug)}>Link</button>
              </>
            )}
          </div>
        ))}
        <button style={s.btn} type="button" onClick={load}>Refresh</button>
      </section>
      <section style={s.card} aria-label="Allowed without asking">
        <p style={s.h}>Allowed without asking</p>
        {shown.length === 0 && <p style={s.muted}>Nothing yet. The agent asks before it uses an app.</p>}
        {shown.map((g) => (
          <div key={g.id} style={s.row}>
            <span style={s.grow}>
              {nameOf(g.app)}: {LEVEL[g.level]}, {g.scope === "always" ? "always" : "this chat"}
            </span>
            <button style={s.btn} type="button" onClick={() => revoke(g.id)} aria-label={`Revoke ${nameOf(g.app)} ${g.scope}`}>Revoke</button>
          </div>
        ))}
        <p style={s.muted}>Sending, deleting and paying are asked every time.</p>
      </section>
    </div>
  );
}
