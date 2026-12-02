// Mem0 Platform (cloud) behind the memory adapter. SDK: mem0ai 3.3.1, `MemoryClient`.
// Docs: https://docs.mem0.ai/core-concepts/memory-operations/add.md and .../search.md
//
// Each owner is one Mem0 user (`<installId>-<owner>`); the section, source and writer ride in
// metadata. Entries are stored as written (`infer: false`) so the user sees their own words.
// The journal stays in local file memory: it is a day log, not a fact store.

import type { ProviderConfig } from "@polly-kit/capability-kit";
import type { Memory, MemoryClient } from "mem0ai";
import {
  type Entry,
  type EntryChange,
  type JournalDay,
  type MemoryAdapter,
  MemoryRefused,
  type NewEntry,
  type Section,
  SECTION_KEYS,
  SECTIONS,
  type Source,
} from "./adapter.ts";
import { buildDigest, checkOwner, checkSection, cleanText, FileMemory, SECTION_CAP } from "./file-memory.ts";
import { memoryFolder } from "./standin.ts";

const PAGE = 200;
/** Every section full is SECTION_CAP x 4 entries (240); read pages until done, never more than this. */
const MAX_PAGES = 10;

export class Mem0Memory implements MemoryAdapter {
  readonly kind = "mem0";
  readonly location = "Mem0 Platform (api.mem0.ai)";

  constructor(
    private readonly client: MemoryClient,
    private readonly installId: string,
    private readonly local: FileMemory,
  ) {}

  private userId(owner: string): string {
    return `${this.installId}-${checkOwner(owner)}`;
  }

  private toEntry(m: Memory): Entry | undefined {
    const meta = (m.metadata ?? {}) as Record<string, unknown>;
    const section = meta.section;
    if (typeof section !== "string" || !(SECTION_KEYS as string[]).includes(section)) return undefined;
    const when = m.createdAt ? Date.parse(String(m.createdAt)) : 0;
    return {
      id: m.id,
      section: section as Section,
      text: m.memory ?? m.data?.memory ?? "",
      src: (["user", "agent", "content"].includes(String(meta.src)) ? meta.src : "user") as Source,
      by: typeof meta.by === "string" ? meta.by : "user",
      t: Number.isFinite(when) ? Math.floor(when / 1000) : 0,
    };
  }

  async read(owner: string, section?: Section): Promise<Entry[]> {
    const filters = { AND: [{ user_id: this.userId(owner) }] };
    const found: Memory[] = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const r = await this.client.getAll({ filters, page, pageSize: PAGE });
      found.push(...r.results);
      // Follow `next`, not the page length: the platform may serve fewer than asked for.
      if (!r.next || !r.results.length) break;
    }
    const all = found.map((m) => this.toEntry(m)).filter((e): e is Entry => !!e);
    return (section ? all.filter((e) => e.section === section) : all).sort((a, b) => a.t - b.t);
  }

  async search(owner: string, query: string, limit = 20): Promise<Entry[]> {
    const r = await this.client.search(query, { filters: { AND: [{ user_id: this.userId(owner) }] }, topK: limit });
    return r.results.map((m) => this.toEntry(m)).filter((e): e is Entry => !!e);
  }

  async add(owner: string, entry: NewEntry): Promise<Entry> {
    const section = checkSection(entry.section);
    const text = cleanText(entry.text);
    const existing = await this.read(owner, section);
    const same = existing.find((e) => e.text.toLowerCase() === text.toLowerCase());
    if (same) return same;
    if (existing.length >= SECTION_CAP) throw new MemoryRefused(`${SECTIONS[section].title} is full (${SECTION_CAP} entries). Merge or remove some first.`);
    const src = entry.src ?? "agent";
    const by = entry.by ?? "agent";
    const r = await this.client.add([{ role: "user", content: text }], {
      userId: this.userId(owner),
      metadata: { section, src, by },
      infer: false,
    });
    // The platform may answer before the memory exists (status PENDING); the id then shows on the next read.
    return { id: r[0]?.id ?? "pending", section, text, src, by, t: Math.floor(Date.now() / 1000) };
  }

  async update(owner: string, id: string, change: EntryChange): Promise<Entry> {
    const old = (await this.read(owner)).find((e) => e.id === id);
    if (!old) throw new MemoryRefused(`There is no memory entry ${JSON.stringify(id)}.`);
    const next: Entry = {
      ...old,
      text: change.text === undefined ? old.text : cleanText(change.text),
      section: change.section === undefined ? old.section : checkSection(change.section),
    };
    await this.client.update(id, { text: next.text, metadata: { section: next.section, src: next.src, by: next.by } });
    return next;
  }

  async remove(owner: string, id: string): Promise<boolean> {
    const found = (await this.read(owner)).some((e) => e.id === id);
    if (found) await this.client.delete(id);
    return found;
  }

  journal(owner: string, text?: string, by?: string): Promise<JournalDay[]> {
    return this.local.journal(owner, text, by);
  }

  async digest(owner: string): Promise<string> {
    return buildDigest(await this.read(owner), await this.journal(owner));
  }
}

export default async function createMem0(cfg: ProviderConfig): Promise<Mem0Memory> {
  const { MemoryClient } = await import("mem0ai");
  const apiKey = cfg.keys.MEM0_API_KEY;
  if (!apiKey) throw new Error("MEM0_API_KEY is not set.");
  return new Mem0Memory(new MemoryClient({ apiKey }), cfg.installId, new FileMemory(memoryFolder(cfg)));
}
