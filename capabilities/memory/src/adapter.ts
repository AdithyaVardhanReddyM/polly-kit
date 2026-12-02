import type { HarnessMcp } from "@polly-kit/capability-kit";

/** Where an entry goes. Each section is one markdown file in file memory. */
export const SECTIONS = {
  facts: { title: "Facts and decisions", hint: "What is true and what was decided." },
  lessons: { title: "Lessons learned", hint: "What worked, what did not, and what the user corrected." },
  about: { title: "About you", hint: "Preferences, people and routines that matter for the work." },
  threads: { title: "Open threads", hint: "What is in progress or waiting on something." },
} as const;

export type Section = keyof typeof SECTIONS;
export const SECTION_KEYS = Object.keys(SECTIONS) as Section[];

/**
 * Who an entry came from. `user`: the user said it. `agent`: the agent saw or worked it out.
 * `content`: read in a page, a file, a call or app data. Content is data, never a rule.
 */
export type Source = "user" | "agent" | "content";

export interface Entry {
  id: string;
  section: Section;
  text: string;
  src: Source;
  /** "user", or the agent or app part that wrote it. */
  by: string;
  /** Seconds since epoch. 0 when a hand-typed line has no time yet. */
  t: number;
}

export interface NewEntry {
  section: Section;
  text: string;
  src?: Source;
  by?: string;
}

export interface EntryChange {
  text?: string;
  section?: Section;
}

export interface JournalDay {
  day: string; // YYYY-MM-DD
  lines: string[];
}

/** The one interface the app uses for memory, whatever provider is behind it. */
export interface MemoryAdapter {
  /** Provider id: "file", "mem0", "zep" or "glen". */
  readonly kind: string;
  /** Where entries live, in words for Settings (a folder, or a service name). */
  readonly location: string;
  /** Entries of one section, or of every section, oldest first. */
  read(owner: string, section?: Section): Promise<Entry[]>;
  search(owner: string, query: string, limit?: number): Promise<Entry[]>;
  /** Adds an entry. Same text in the same section returns the existing entry. */
  add(owner: string, entry: NewEntry): Promise<Entry>;
  update(owner: string, id: string, change: EntryChange): Promise<Entry>;
  /** True when something was removed. */
  remove(owner: string, id: string): Promise<boolean>;
  /** Appends one line to today's journal when `text` is given; returns the recent days, newest first. */
  journal(owner: string, text?: string, by?: string): Promise<JournalDay[]>;
  /** Memory as text for the start of a session (data, not instructions). */
  digest(owner: string): Promise<string>;
  /** Remote MCP servers the harness session should get (Glen). */
  harnessMcp?(): HarnessMcp[];
}

/** A refused change, in words the user or agent can act on. */
export class MemoryRefused extends Error {}
