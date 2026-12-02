// Sandbox UI: a side panel (files + last command output) and a Settings section.
// Plain createElement so the file stays .ts; styles use the contract's CSS variables only.

import { createElement as h, useCallback, useEffect, useState, type CSSProperties } from "react";

/** The capability API the shell hands to capability UI (docs/contracts.md). */
export interface CapApi {
  base: string;
  fetch(path: string, init?: RequestInit): Promise<Response>;
  ws(path: string): WebSocket;
}

interface FileEntry { name: string; dir: boolean; size?: number }
interface RunResult { command: string; exitCode: number; stdout: string; stderr: string; at: number }

const box: CSSProperties = { fontFamily: "var(--pk-font)", color: "var(--pk-text)", display: "flex", flexDirection: "column", gap: 12, padding: 12 };
const card: CSSProperties = { background: "var(--pk-surface)", border: "1px solid var(--pk-border)", borderRadius: "var(--pk-radius)", padding: 12 };
const label: CSSProperties = { fontSize: 12, color: "var(--pk-text-muted)", marginBottom: 6 };
const pre: CSSProperties = { margin: 0, whiteSpace: "pre-wrap", wordBreak: "break-word", fontSize: 12, maxHeight: 320, overflow: "auto", background: "var(--pk-surface-2)", borderRadius: "var(--pk-radius-sm)", padding: 8 };
const problem: CSSProperties = { background: "var(--pk-danger-soft)", color: "var(--pk-danger)", borderRadius: "var(--pk-radius-sm)", padding: 8, fontSize: 13 };
const button: CSSProperties = { fontFamily: "var(--pk-font)", background: "var(--pk-accent-soft)", color: "var(--pk-text)", border: "1px solid var(--pk-border)", borderRadius: "var(--pk-radius-sm)", padding: "6px 12px", cursor: "pointer" };

async function getJson<T>(api: CapApi, path: string): Promise<T> {
  const r = await api.fetch(path);
  const body = (await r.json()) as T & { error?: string };
  if (!r.ok) throw new Error(body.error ?? "The sandbox did not answer.");
  return body;
}

function SandboxPanel({ conversationId, api }: { conversationId: string; api: CapApi }) {
  const [path, setPath] = useState(".");
  const [files, setFiles] = useState<FileEntry[]>([]);
  const [active, setActive] = useState(false);
  const [run, setRun] = useState<RunResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const q = `conversationId=${encodeURIComponent(conversationId)}`;
    try {
      const [f, l] = await Promise.all([
        getJson<{ files: FileEntry[]; active: boolean }>(api, `/files?${q}&path=${encodeURIComponent(path)}`),
        getJson<{ run: RunResult | null }>(api, `/last?${q}`),
      ]);
      setFiles(f.files);
      setActive(f.active);
      setRun(l.run);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The sandbox did not answer.");
    }
  }, [api, conversationId, path]);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 4000);
    return () => clearInterval(t);
  }, [load]);

  const open = (e: FileEntry) => { if (e.dir) setPath(path === "." ? e.name : `${path}/${e.name}`); };
  const up = () => setPath(path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : ".");

  return h("div", { style: box },
    error ? h("div", { style: problem, role: "alert" }, error) : null,
    h("section", { style: card, "aria-label": "Sandbox files" },
      h("div", { style: label }, path === "." ? "Files" : `Files in ${path}`),
      path !== "." ? h("button", { type: "button", style: { ...button, marginBottom: 8 }, onClick: up }, "Up one folder") : null,
      !active
        ? h("div", { style: { fontSize: 13, color: "var(--pk-text-muted)" } }, "The sandbox starts when the agent first uses it.")
        : files.length === 0
          ? h("div", { style: { fontSize: 13, color: "var(--pk-text-muted)" } }, "No files yet.")
          : h("ul", { style: { listStyle: "none", margin: 0, padding: 0, fontSize: 13 } },
              files.map((f) => h("li", { key: f.name },
                f.dir
                  ? h("button", { type: "button", onClick: () => open(f), style: { ...button, background: "transparent", border: "none", padding: "2px 0" } }, `${f.name}/`)
                  : h("span", null, f.name, f.size !== undefined ? h("span", { style: { color: "var(--pk-text-muted)" } }, `  ${f.size} B`) : null)))),
    ),
    h("section", { style: card, "aria-label": "Last command" },
      h("div", { style: label }, "Last command"),
      run
        ? h("div", null,
            h("pre", { style: { ...pre, marginBottom: 6 } }, `$ ${run.command}`),
            run.exitCode !== 0 ? h("div", { style: { ...problem, marginBottom: 6 } }, `Exited with code ${run.exitCode}`) : null,
            h("pre", { style: pre }, [run.stdout, run.stderr].filter(Boolean).join("\n") || "(no output)"))
        : h("div", { style: { fontSize: 13, color: "var(--pk-text-muted)" } }, "Nothing has run yet."),
    ),
  );
}

function SandboxSettings({ api }: { api: CapApi }) {
  const [provider, setProvider] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    getJson<{ provider: string }>(api, "/status").then((s) => setProvider(s.provider), (e: Error) => setError(e.message));
  }, [api]);

  const cleanup = async () => {
    setBusy(true);
    setNote(null);
    setError(null);
    try {
      const r = await api.fetch("/cleanup", { method: "POST" });
      const body = (await r.json()) as { deleted?: number; error?: string };
      if (!r.ok) throw new Error(body.error ?? "Cleanup failed.");
      setNote(`Deleted ${body.deleted ?? 0} sandbox${body.deleted === 1 ? "" : "es"}.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Cleanup failed.");
    } finally {
      setBusy(false);
    }
  };

  return h("div", { style: box },
    h("div", { style: label }, "Sandbox"),
    provider === "standin" ? h("div", { style: { fontSize: 13 } }, "Runs on the stand-in: an in-memory sandbox with a few shell commands. Add a Daytona, E2B or exe.dev key to use a real one.") : null,
    error ? h("div", { style: problem, role: "alert" }, error) : null,
    h("div", null,
      h("button", { type: "button", style: button, disabled: busy, onClick: () => void cleanup() }, busy ? "Deleting..." : "Delete this app's sandboxes"),
      note ? h("span", { style: { marginLeft: 8, fontSize: 13, color: "var(--pk-text-muted)" } }, note) : null),
  );
}

export const ui = {
  panel: SandboxPanel,
  settings: SandboxSettings,
};
export default ui;
