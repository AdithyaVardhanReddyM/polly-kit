import { type CapabilityRouter, defineCapability } from "@polly-kit/capability-kit";
import { z } from "zod";
import { type IntegrationsAdapter, IntegrationsError } from "./src/adapter.ts";
import { createStandin } from "./src/standin.ts";
import { accessFor, integrationTools, PREAMBLE } from "./src/tools.ts";

export type { ActionInfo, AppInfo, IntegrationsAdapter } from "./src/adapter.ts";
export { IntegrationsError } from "./src/adapter.ts";
export { type ActionClass, classify } from "./src/classify.ts";
export { type Grant, GrantStore } from "./src/grants.ts";

const json = (body: unknown, status = 200) => Response.json(body, { status });
const AppBody = z.object({ app: z.string().min(1).max(100) });
const IdBody = z.object({ id: z.string().min(1).max(100) });
const ChoiceBody = z.object({ nonce: z.string().uuid(), choice: z.enum(["once", "conversation", "always"]) });

async function body<T>(req: Request, schema: z.ZodType<T>): Promise<T | Response> {
  const parsed = schema.safeParse(await req.json().catch(() => undefined));
  return parsed.success ? parsed.data : json({ error: "That request is not valid." }, 400);
}

async function guarded(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof IntegrationsError) return json({ error: err.message }, 400);
    return json({ error: "Something went wrong with the apps. Try again." }, 500);
  }
}

/** Routes for the panel, the cards and Settings, under /cap/integrations/ (the server checks the app token). */
function routes(r: CapabilityRouter, a: IntegrationsAdapter): void {
  const acc = accessFor(a);
  r.get("/info", () => json({ provider: a.kind, grantsFile: acc.grants.path }));
  r.get("/apps", () => guarded(async () => json({ apps: await a.apps(a.userId), grants: acc.grants.list() })));
  r.post("/connect", (req) =>
    guarded(async () => {
      const b = await body(req, AppBody);
      if (b instanceof Response) return b;
      const { url } = await a.connect(a.userId, b.app);
      if (!/^https:\/\//i.test(url)) return json({ error: "The sign-in link is not a secure link." }, 400);
      return json({ url });
    }),
  );
  r.post("/grants/delete", (req) =>
    guarded(async () => {
      const b = await body(req, IdBody);
      if (b instanceof Response) return b;
      return json({ removed: acc.grants.remove(b.id) });
    }),
  );
  // The run card's "this chat" / "always" buttons: picks the scope, then the card answers allow.
  r.post("/choice", (req) =>
    guarded(async () => {
      const b = await body(req, ChoiceBody);
      if (b instanceof Response) return b;
      return acc.choose(b.nonce, b.choice) ? json({ ok: true }) : json({ error: "That card is no longer waiting, or it is asked every time." }, 409);
    }),
  );
}

export default defineCapability<IntegrationsAdapter>({
  id: "integrations",
  name: "Integrations",
  secrets: ["COMPOSIO_API_KEY"],
  providers: [
    {
      id: "composio",
      name: "Composio",
      keys: ["COMPOSIO_API_KEY"],
      docs: "https://docs.composio.dev/docs/sessions.md",
      load: async () => (await import("./src/composio.ts")).default,
    },
  ],
  standin: (cfg) => createStandin(cfg),
  tools: integrationTools,
  preamble: PREAMBLE,
  // No harnessMcp: Composio's session MCP headers carry the account key, so the agent gets
  // only app_list / app_find_actions / app_run behind our own checks.
  routes,
});
