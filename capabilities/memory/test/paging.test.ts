// Mem0 and Zep return entries a page at a time. With every section full (4 x SECTION_CAP = 240)
// a read must see all of them. Fake clients only: no SDK call, no network.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { MemoryClient } from "mem0ai";
import type { ZepClient } from "@getzep/zep-cloud";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SECTION_KEYS } from "../src/adapter.ts";
import { FileMemory, SECTION_CAP } from "../src/file-memory.ts";
import { Mem0Memory } from "../src/mem0.ts";
import { ZepMemory } from "../src/zep.ts";

const FULL = SECTION_CAP * SECTION_KEYS.length;
const rows = () =>
  SECTION_KEYS.flatMap((section, s) =>
    Array.from({ length: SECTION_CAP }, (_, i) => ({ id: `m${s}-${i}`, section, text: `${section} entry ${i}`, at: new Date(1_700_000_000_000 + (s * 100 + i) * 1000).toISOString() })),
  );

let dir: string;
beforeEach(async () => void (dir = await mkdtemp(join(tmpdir(), "pk-memory-paging-"))));
afterEach(async () => rm(dir, { recursive: true, force: true }));

describe("Mem0 reads every page", () => {
  function client() {
    const all = rows().map((r) => ({ id: r.id, memory: r.text, metadata: { section: r.section, src: "user", by: "user" }, createdAt: r.at }));
    const pages: number[] = [];
    const c = {
      async getAll(o: { page?: number; pageSize?: number }) {
        const page = o.page ?? 1;
        const size = Math.min(o.pageSize ?? 100, 100); // the fake serves at most 100 a page
        pages.push(page);
        const results = all.slice((page - 1) * size, page * size);
        return { count: all.length, next: page * size < all.length ? `p${page + 1}` : null, previous: null, results };
      },
      async add() {
        throw new Error("must not add to a full section");
      },
    };
    return { c: c as unknown as MemoryClient, pages };
  }

  it("sees all 240 entries and refuses to add to a full section", async () => {
    const { c, pages } = client();
    const mem = new Mem0Memory(c, "i", new FileMemory(dir));
    expect(await mem.read("default")).toHaveLength(FULL);
    expect(pages).toEqual([1, 2, 3]);
    expect(await mem.read("default", "threads")).toHaveLength(SECTION_CAP);
    await expect(mem.add("default", { section: "threads", text: "one more" })).rejects.toThrow(/is full/);
  });
});

describe("Zep reads every page", () => {
  function client() {
    const all = rows().map((r) => ({ uuid: r.id, content: r.text, metadata: { pk_section: r.section, pk_src: "user", pk_by: "user" }, createdAt: r.at }));
    let pagesRead = 0;
    const c = {
      user: { lookup: async () => ({ uuid: "graph-1" }) },
      graph: {
        episode: {
          async list(_graph: string, req: { pageSize?: number; filters?: { metadataFilters?: { filters: { operator: string; value?: string }[] } } }) {
            const f = req.filters?.metadataFilters?.filters[0];
            const items = f?.operator === "eq" ? all.filter((e) => e.metadata.pk_section === f.value) : all;
            const size = Math.min(req.pageSize ?? 100, 100);
            return {
              data: items.slice(0, size),
              async *[Symbol.asyncIterator]() {
                for (let i = 0; i < items.length; i += size) {
                  pagesRead++;
                  yield* items.slice(i, i + size);
                }
              },
            };
          },
        },
      },
    };
    return { c: c as unknown as ZepClient, pages: () => pagesRead };
  }

  it("sees all 240 entries and refuses to add to a full section", async () => {
    const { c, pages } = client();
    const mem = new ZepMemory(c, "i", new FileMemory(dir));
    expect(await mem.read("default")).toHaveLength(FULL);
    expect(pages()).toBe(3);
    await expect(mem.add("default", { section: "facts", text: "one more" })).rejects.toThrow(/is full/);
  });
});
