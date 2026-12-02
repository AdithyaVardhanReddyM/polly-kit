import { type CSSProperties, type FormEvent, useCallback, useEffect, useState } from "react";
import type { Entry, JournalDay, Section } from "../src/adapter.ts";
import type { CapApi } from "@polly-kit/capability-kit";

interface SectionView {
  key: Section;
  title: string;
  hint: string;
  entries: Entry[];
}

const s = {
  root: { fontFamily: "var(--pk-font)", color: "var(--pk-text)", display: "grid", gap: 16, padding: 12 } satisfies CSSProperties,
  card: { background: "var(--pk-surface)", border: "1px solid var(--pk-border)", borderRadius: "var(--pk-radius)", padding: 12 } satisfies CSSProperties,
  h: { margin: "0 0 2px", fontSize: 14, fontWeight: 600 } satisfies CSSProperties,
  hint: { margin: "0 0 8px", fontSize: 12, color: "var(--pk-text-muted)" } satisfies CSSProperties,
  row: { display: "flex", gap: 8, alignItems: "flex-start", padding: "6px 0", borderTop: "1px solid var(--pk-border)" } satisfies CSSProperties,
  text: { flex: 1, fontSize: 13, lineHeight: 1.4, wordBreak: "break-word" } satisfies CSSProperties,
  tag: { fontSize: 11, color: "var(--pk-text-muted)", background: "var(--pk-surface-2)", borderRadius: "var(--pk-radius-sm)", padding: "1px 6px", marginLeft: 6 } satisfies CSSProperties,
  btn: { font: "inherit", fontSize: 12, border: "1px solid var(--pk-border)", background: "var(--pk-surface)", color: "var(--pk-text)", borderRadius: "var(--pk-radius-sm)", padding: "3px 8px", cursor: "pointer" } satisfies CSSProperties,
  input: { font: "inherit", fontSize: 13, flex: 1, border: "1px solid var(--pk-border)", borderRadius: "var(--pk-radius-sm)", padding: "4px 8px", background: "var(--pk-bg)", color: "var(--pk-text)" } satisfies CSSProperties,
  error: { fontSize: 13, color: "var(--pk-danger)", background: "var(--pk-danger-soft)", borderRadius: "var(--pk-radius-sm)", padding: "6px 10px" } satisfies CSSProperties,
};

async function call(api: CapApi, path: string, body?: unknown): Promise<unknown> {
  const res = await api.fetch(path, body === undefined ? undefined : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(data.error ?? `Memory request failed (${res.status}).`);
  return data;
}

function EntryRow({ entry, api, onChange, onError }: { entry: Entry; api: CapApi; onChange(): void; onError(m: string): void }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(entry.text);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await call(api, "/entries/update", { id: entry.id, text });
      setEditing(false);
      onChange();
    } catch (err) {
      onError((err as Error).message);
    }
  };
  const remove = async () => {
    try {
      await call(api, "/entries/delete", { id: entry.id });
      onChange();
    } catch (err) {
      onError((err as Error).message);
    }
  };
  if (editing) {
    return (
      <form style={s.row} onSubmit={save}>
        <input style={s.input} value={text} maxLength={600} onChange={(e) => setText(e.target.value)} aria-label="Entry text" autoFocus />
        <button style={s.btn} type="submit">Save</button>
        <button style={s.btn} type="button" onClick={() => { setText(entry.text); setEditing(false); }}>Cancel</button>
      </form>
    );
  }
  return (
    <div style={s.row}>
      <span style={s.text}>
        {entry.text}
        {entry.src === "content" && <span style={s.tag}>read in content</span>}
      </span>
      <button style={s.btn} type="button" onClick={() => setEditing(true)} aria-label={`Edit: ${entry.text}`}>Edit</button>
      <button style={s.btn} type="button" onClick={remove} aria-label={`Delete: ${entry.text}`}>Delete</button>
    </div>
  );
}

function AddRow({ section, api, onChange, onError }: { section: Section; api: CapApi; onChange(): void; onError(m: string): void }) {
  const [text, setText] = useState("");
  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    try {
      await call(api, "/entries", { section, text });
      setText("");
      onChange();
    } catch (err) {
      onError((err as Error).message);
    }
  };
  return (
    <form style={{ ...s.row, borderTop: "none" }} onSubmit={add}>
      <input style={s.input} value={text} maxLength={600} placeholder="Add a line" onChange={(e) => setText(e.target.value)} aria-label={`Add to ${section}`} />
      <button style={s.btn} type="submit">Add</button>
    </form>
  );
}

export function MemoryPanel({ api }: { conversationId: string; api: CapApi }) {
  const [sections, setSections] = useState<SectionView[]>([]);
  const [journal, setJournal] = useState<JournalDay[]>([]);
  const [error, setError] = useState<string>();
  const load = useCallback(async () => {
    try {
      const data = (await call(api, "/entries")) as { sections: SectionView[]; journal: JournalDay[] };
      setSections(data.sections);
      setJournal(data.journal);
      setError(undefined);
    } catch (err) {
      setError((err as Error).message);
    }
  }, [api]);
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div style={s.root}>
      {error && <div style={s.error} role="alert">{error}</div>}
      {sections.map((sec) => (
        <section key={sec.key} style={s.card} aria-label={sec.title}>
          <h3 style={s.h}>{sec.title}</h3>
          <p style={s.hint}>{sec.hint}</p>
          {sec.entries.map((e) => <EntryRow key={e.id} entry={e} api={api} onChange={load} onError={setError} />)}
          <AddRow section={sec.key} api={api} onChange={load} onError={setError} />
        </section>
      ))}
      {journal.length > 0 && (
        <section style={s.card} aria-label="Journal">
          <h3 style={s.h}>Journal</h3>
          {journal.map((d) => (
            <div key={d.day} style={{ marginTop: 8 }}>
              <div style={s.hint}>{d.day}</div>
              {d.lines.map((l, i) => <div key={i} style={{ fontSize: 13, lineHeight: 1.4 }}>{l}</div>)}
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
