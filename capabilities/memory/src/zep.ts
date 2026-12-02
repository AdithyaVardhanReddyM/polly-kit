// Zep Cloud behind the memory adapter. SDK: @getzep/zep-cloud 4.2.0, `ZepClient`.
// Docs: https://help.getzep.com/v4/llms.txt and the SDK's reference.md (graph.episode.*).
//
// Each owner is one Zep user (`userId` = `<installId>-<owner>`), and each entry one episode on
// that user's graph with the section, source and writer in metadata (`pk_*`). Episodes cannot
// change their text, so an edit adds a new episode and deletes the old one.
// The journal stays in local file memory: it is a day log, not a fact store.

import type { ProviderConfig } from "@polly-kit/capability-kit";
import type { Zep, ZepClient } from "@getzep/zep-cloud";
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
/** Every section full is SECTION_CAP x 4 entries (240); the pager reads on, never past this. */
const MAX_ENTRIES = 2000;

function bySection(section?: Section): Zep.MetadataFilterGroup {
  return {
    type: "and",
    filters: [section ? { operator: "eq", propertyName: "pk_section", value: section } : { operator: "is_not_null", propertyName: "pk_section" }],
  };
}

export class ZepMemory implements MemoryAdapter {
  readonly kind = "zep";
  readonly location = "Zep Cloud (api.getzep.com)";
  private readonly graphs = new Map<string, string>();

  constructor(
    private readonly client: ZepClient,
    private readonly installId: string,
    private readonly local: FileMemory,
  ) {}

  /** The owner's user graph uuid, creating the Zep user on first use. */
  private async graph(owner: string): Promise<string> {
    const userId = `${this.installId}-${checkOwner(owner)}`;
    const known = this.graphs.get(userId);
    if (known) return known;
    let user: Zep.User;
    try {
      user = await this.client.user.lookup({ userId });
    } catch (err) {
      if ((err as { statusCode?: number }).statusCode !== 404) throw err;
      user = await this.client.user.create({ userId, metadata: { app: "polly-kit" } });
    }
    const uuid = user.uuid;
    if (!uuid) throw new Error("Zep returned a user with no uuid.");
    this.graphs.set(userId, uuid);
    return uuid;
  }

  private toEntry(e: Zep.Episode): Entry | undefined {
    const meta = e.metadata ?? {};
    const section = meta.pk_section;
    if (!e.uuid || typeof section !== "string" || !(SECTION_KEYS as string[]).includes(section)) return undefined;
    const when = Date.parse(e.referenceTime ?? e.createdAt ?? "");
    return {
      id: e.uuid,
      section: section as Section,
      text: e.content ?? "",
      src: (["user", "agent", "content"].includes(String(meta.pk_src)) ? meta.pk_src : "user") as Source,
      by: typeof meta.pk_by === "string" ? meta.pk_by : "user",
      t: Number.isFinite(when) ? Math.floor(when / 1000) : 0,
    };
  }

  async read(owner: string, section?: Section): Promise<Entry[]> {
    const pager = await this.client.graph.episode.list(await this.graph(owner), { pageSize: PAGE, filters: { metadataFilters: bySection(section) } });
    // `.data` is the first page only; iterating the pager reads every page.
    const found: Zep.Episode[] = [];
    for await (const e of pager) {
      found.push(e);
      if (found.length >= MAX_ENTRIES) break;
    }
    return found.map((e) => this.toEntry(e)).filter((e): e is Entry => !!e).sort((a, b) => a.t - b.t);
  }

  async search(owner: string, query: string, limit = 20): Promise<Entry[]> {
    const page = await this.client.graph.searchEpisodes(await this.graph(owner), { query, pageSize: limit, filters: { metadataFilters: bySection() } });
    return page.data.map((e) => this.toEntry(e)).filter((e): e is Entry => !!e);
  }

  private async put(owner: string, section: Section, text: string, src: Source, by: string): Promise<Entry> {
    const r = await this.client.graph.episode.add(await this.graph(owner), {
      data: text,
      type: "text",
      sourceDescription: "app memory entry",
      metadata: { pk_section: section, pk_src: src, pk_by: by },
    });
    const id = r.episode?.uuid;
    if (!id) throw new Error("Zep returned no episode id.");
    return { id, section, text, src, by, t: Math.floor(Date.now() / 1000) };
  }

  async add(owner: string, entry: NewEntry): Promise<Entry> {
    const section = checkSection(entry.section);
    const text = cleanText(entry.text);
    const existing = await this.read(owner, section);
    const same = existing.find((e) => e.text.toLowerCase() === text.toLowerCase());
    if (same) return same;
    if (existing.length >= SECTION_CAP) throw new MemoryRefused(`${SECTIONS[section].title} is full (${SECTION_CAP} entries). Merge or remove some first.`);
    return this.put(owner, section, text, entry.src ?? "agent", entry.by ?? "agent");
  }

  async update(owner: string, id: string, change: EntryChange): Promise<Entry> {
    const old = (await this.read(owner)).find((e) => e.id === id);
    if (!old) throw new MemoryRefused(`There is no memory entry ${JSON.stringify(id)}.`);
    const text = change.text === undefined ? old.text : cleanText(change.text);
    const section = change.section === undefined ? old.section : checkSection(change.section);
    const graph = await this.graph(owner);
    if (text === old.text) {
      await this.client.graph.episode.update(graph, id, { metadata: { pk_section: section } });
      return { ...old, section };
    }
    const next = await this.put(owner, section, text, old.src, old.by);
    await this.client.graph.episode.delete(graph, id);
    return next;
  }

  async remove(owner: string, id: string): Promise<boolean> {
    const found = (await this.read(owner)).some((e) => e.id === id);
    if (found) await this.client.graph.episode.delete(await this.graph(owner), id);
    return found;
  }

  journal(owner: string, text?: string, by?: string): Promise<JournalDay[]> {
    return this.local.journal(owner, text, by);
  }

  async digest(owner: string): Promise<string> {
    return buildDigest(await this.read(owner), await this.journal(owner));
  }
}

export default async function createZep(cfg: ProviderConfig): Promise<ZepMemory> {
  const { ZepClient } = await import("@getzep/zep-cloud");
  const apiKey = cfg.keys.ZEP_API_KEY;
  if (!apiKey) throw new Error("ZEP_API_KEY is not set.");
  return new ZepMemory(new ZepClient({ apiKey }), cfg.installId, new FileMemory(memoryFolder(cfg)));
}
