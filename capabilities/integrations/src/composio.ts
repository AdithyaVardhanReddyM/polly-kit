// Composio provider, `@composio/core` 0.32.0 session API (checked 2026-12-02 against
// https://docs.composio.dev/docs/sessions.md and the package's index.d.mts).
//
// One session per user (`composio.create(userId)`); search, execute, authorize and toolkit
// state all go through it. The session's `mcp.url` / `mcp.headers` carry the account
// credential, so they are never read here and never reach the agent, the page or a log.
// Every SDK failure becomes a plain sentence: SDK error text can carry request details.

import type { ProviderConfig } from "@polly-kit/capability-kit";
import { type ActionInfo, type AppInfo, type IntegrationsAdapter, IntegrationsError } from "./adapter.ts";

/** Apps offered in the panel and by app_list. Slug = Composio toolkit slug. Add one line per app. */
export const CATALOG: { slug: string; name: string }[] = [
  { slug: "gmail", name: "Gmail" },
  { slug: "googlecalendar", name: "Google Calendar" },
  { slug: "googledrive", name: "Google Drive" },
  { slug: "slack", name: "Slack" },
  { slug: "notion", name: "Notion" },
  { slug: "github", name: "GitHub" },
  { slug: "linear", name: "Linear" },
];

/** The part of a Composio session this file uses (keeps tests free of the SDK). */
export interface SessionLike {
  toolkits(o?: { toolkits?: string[]; limit?: number }): Promise<{ items: { slug: string; name: string; isNoAuth: boolean; connection?: { isActive: boolean } }[] }>;
  search(p: { query: string; toolkits?: string[] }): Promise<{ toolSchemas: Record<string, { toolSlug: string; toolkit: string; description?: string; inputSchema?: Record<string, unknown> }> }>;
  execute(slug: string, args?: Record<string, unknown>): Promise<{ data: Record<string, unknown>; error: string | null; resultType: "completed" | "failed" | "blocked" }>;
  authorize(toolkit: string): Promise<{ redirectUrl?: string | null }>;
}
export interface ClientLike {
  create(userId: string): Promise<SessionLike>;
  tools: { getRawComposioToolBySlug(slug: string): Promise<{ slug: string; description?: string; tags?: string[]; toolkit?: { slug: string } }> };
}

const HINT_LOOKUPS = 8;

async function sdkClient(apiKey: string): Promise<ClientLike> {
  const { Composio } = await import("@composio/core");
  return new Composio({ apiKey, allowTracking: false }) as unknown as ClientLike;
}

export function createComposio(cfg: ProviderConfig, makeClient: (apiKey: string) => Promise<ClientLike> = sdkClient): IntegrationsAdapter {
  const apiKey = cfg.keys.COMPOSIO_API_KEY;
  if (!apiKey) throw new IntegrationsError("Composio needs COMPOSIO_API_KEY. Add it in Settings.");
  let client: Promise<ClientLike> | undefined;
  const sessions = new Map<string, Promise<SessionLike>>();
  const nameOf = (slug: string) => CATALOG.find((a) => a.slug === slug)?.name ?? slug;

  /** Runs one SDK step; any failure becomes `sentence`, never the SDK's own text. */
  async function guard<T>(sentence: string, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof IntegrationsError) throw err;
      throw new IntegrationsError(sentence);
    }
  }
  const sdk = () => (client ??= makeClient(apiKey).catch((e) => ((client = undefined), Promise.reject(e))));
  const session = (userId: string) => {
    let s = sessions.get(userId);
    if (!s) {
      s = sdk().then((c) => c.create(userId));
      s.catch(() => sessions.delete(userId));
      sessions.set(userId, s);
    }
    return s;
  };
  const toAction = async (slug: string, app: string, description = "", input?: Record<string, unknown>): Promise<ActionInfo> => {
    const raw = await (await sdk()).tools.getRawComposioToolBySlug(slug).catch(() => undefined);
    return { slug, app, description: description || raw?.description || "", hints: raw?.tags ?? [], ...(input ? { input } : {}) };
  };
  const known = (app: string) => {
    if (!CATALOG.some((a) => a.slug === app)) throw new IntegrationsError(`There is no app called ${app}. Call app_list to see the apps.`);
  };

  return {
    kind: "composio",
    userId: cfg.installId,
    dataDir: cfg.dataDir,

    apps: (userId) =>
      guard("Could not read the linked apps from Composio. Check the key in Settings, then try again.", async () => {
        const { items } = await (await session(userId)).toolkits({ toolkits: CATALOG.map((a) => a.slug), limit: CATALOG.length });
        return CATALOG.map(({ slug, name }): AppInfo => {
          const it = items.find((i) => i.slug === slug);
          return { slug, name, linked: Boolean(it && (it.isNoAuth || it.connection?.isActive)) };
        });
      }),

    findActions: (userId, app, query) =>
      guard(`Could not search ${nameOf(app)} actions.`, async () => {
        known(app);
        const res = await (await session(userId)).search({ query, toolkits: [app] });
        const found = Object.values(res.toolSchemas ?? {}).filter((t) => t.toolkit.toLowerCase() === app).slice(0, HINT_LOOKUPS);
        return Promise.all(found.map((t) => toAction(t.toolSlug, app, t.description, t.inputSchema)));
      }),

    action: (_userId, app, slug) =>
      guard(`Could not look up ${slug}.`, async () => {
        known(app);
        const raw = await (await sdk()).tools.getRawComposioToolBySlug(slug).catch(() => undefined);
        if (!raw || raw.toolkit?.slug?.toLowerCase() !== app) return undefined;
        return { slug: raw.slug, app, description: raw.description ?? "", hints: raw.tags ?? [] };
      }),

    run: (userId, app, slug, args) =>
      guard(`${nameOf(app)} could not run ${slug}.`, async () => {
        known(app);
        const res = await (await session(userId)).execute(slug, args);
        if (res.resultType === "completed") return res.data;
        if (res.resultType === "blocked") throw new IntegrationsError(`${nameOf(app)} refused ${slug}: a session rule blocked it.`);
        throw new IntegrationsError(`${nameOf(app)} could not run ${slug}. Check the arguments against app_find_actions, then try again.`);
      }),

    connect: (userId, app) =>
      guard(`Could not start the ${nameOf(app)} sign-in.`, async () => {
        known(app);
        const req = await (await session(userId)).authorize(app);
        if (!req.redirectUrl) throw new IntegrationsError(`Composio gave no sign-in link for ${nameOf(app)}.`);
        return { url: req.redirectUrl };
      }),

    linked: (userId, app) =>
      guard(`Could not check whether ${nameOf(app)} is linked.`, async () => {
        known(app);
        const { items } = await (await session(userId)).toolkits({ toolkits: [app], limit: 1 });
        const it = items.find((i) => i.slug === app);
        return Boolean(it && (it.isNoAuth || it.connection?.isActive));
      }),
  };
}

export default (cfg: ProviderConfig) => createComposio(cfg);
