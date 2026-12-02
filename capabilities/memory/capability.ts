import { defineCapability, type CapabilityRouter } from "@polly-kit/capability-kit";
import { z } from "zod";
import { type MemoryAdapter, MemoryRefused, SECTION_KEYS, SECTIONS } from "./src/adapter.ts";
import { TEXT_LIMIT } from "./src/file-memory.ts";
import { createStandin } from "./src/standin.ts";
import { memoryTools, OWNER, PREAMBLE } from "./src/tools.ts";

export type { Entry, JournalDay, MemoryAdapter, Section, Source } from "./src/adapter.ts";
export { FileMemory } from "./src/file-memory.ts";
export { OWNER } from "./src/tools.ts";

const json = (body: unknown, status = 200) => Response.json(body, { status });

const sectionKey = z.enum(SECTION_KEYS as [string, ...string[]]);
const AddBody = z.object({ section: sectionKey, text: z.string().min(1).max(TEXT_LIMIT) });
const UpdateBody = z.object({ id: z.string().min(1).max(100), text: z.string().min(1).max(TEXT_LIMIT).optional(), section: sectionKey.optional() });
const RemoveBody = z.object({ id: z.string().min(1).max(100) });

async function body<T>(req: Request, schema: z.ZodType<T>): Promise<T | Response> {
  const parsed = schema.safeParse(await req.json().catch(() => undefined));
  return parsed.success ? parsed.data : json({ error: "That request is not valid." }, 400);
}

async function guarded(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof MemoryRefused) return json({ error: err.message }, 400);
    throw err;
  }
}

/** Routes for the panel and Settings, under /cap/memory/. Edits here are the user's own (src=user). */
function routes(r: CapabilityRouter, mem: MemoryAdapter): void {
  r.get("/info", () =>
    json({
      provider: mem.kind,
      location: mem.location,
      note: mem.kind === "glen" ? "Glen is a team memory for coding agents. The agent gets Glen's tools; this list stays in local files." : undefined,
    }),
  );
  r.get("/entries", () =>
    guarded(async () => {
      const entries = await mem.read(OWNER);
      return json({
        sections: SECTION_KEYS.map((key) => ({ key, ...SECTIONS[key], entries: entries.filter((e) => e.section === key).sort((a, b) => b.t - a.t) })),
        journal: await mem.journal(OWNER),
      });
    }),
  );
  r.post("/entries", (req) =>
    guarded(async () => {
      const b = await body(req, AddBody);
      if (b instanceof Response) return b;
      return json(await mem.add(OWNER, { section: b.section as keyof typeof SECTIONS, text: b.text, src: "user", by: "user" }));
    }),
  );
  r.post("/entries/update", (req) =>
    guarded(async () => {
      const b = await body(req, UpdateBody);
      if (b instanceof Response) return b;
      return json(await mem.update(OWNER, b.id, { text: b.text, section: b.section as keyof typeof SECTIONS | undefined }));
    }),
  );
  r.post("/entries/delete", (req) =>
    guarded(async () => {
      const b = await body(req, RemoveBody);
      if (b instanceof Response) return b;
      return json({ removed: await mem.remove(OWNER, b.id) });
    }),
  );
}

export default defineCapability<MemoryAdapter>({
  id: "memory",
  name: "Memory",
  secrets: ["MEM0_API_KEY", "ZEP_API_KEY", "GLEN_API_KEY", "GLEN_ORG_ID"],
  // File memory first, so it stays the default; a cloud provider runs only when chosen in Settings.
  providers: [
    { id: "file", name: "File memory", keys: [], docs: "powers/memory/skills/memory/SKILL.md", load: async () => createStandin },
    { id: "glen", name: "Glen (team memory for coding agents)", keys: ["GLEN_API_KEY", "GLEN_ORG_ID"], docs: "https://tryglen.com/docs/mcp", load: async () => (await import("./src/glen.ts")).default },
    { id: "mem0", name: "Mem0", keys: ["MEM0_API_KEY"], docs: "https://docs.mem0.ai/platform/quickstart", load: async () => (await import("./src/mem0.ts")).default },
    { id: "zep", name: "Zep", keys: ["ZEP_API_KEY"], docs: "https://help.getzep.com/quickstart", load: async () => (await import("./src/zep.ts")).default },
  ],
  standin: createStandin,
  tools: memoryTools,
  preamble: PREAMBLE,
  harnessMcp: (mem) => mem.harnessMcp?.() ?? [],
  routes,
});
