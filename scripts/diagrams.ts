// The README's diagrams, drawn as SVG in a light and a dark variant (the README picks one with
// <picture>). Run after changing the architecture:  pnpm diagrams
// Writes docs/media/{architecture,kiro-loop,turn}-{light,dark}.svg. The dithered strip is the
// same ordered Bayer dither the app draws (apps/web/src/ui/dither.ts).

import { mkdirSync, writeFileSync } from "node:fs";
import { field, toneOf } from "../apps/web/src/ui/dither.ts";

const OUT = new URL("../docs/media/", import.meta.url);
mkdirSync(OUT, { recursive: true });

interface Theme {
  name: "light" | "dark";
  bg: string;
  card: string;
  card2: string;
  line: string;
  text: string;
  muted: string;
  faint: string;
  accent: string;
  accentSoft: string;
  ink: string;
  onInk: string;
  tones: [string, string, string];
}

const LIGHT: Theme = {
  name: "light",
  bg: "#f5f5f7",
  card: "#ffffff",
  card2: "#f1f0f5",
  line: "#e4e2ea",
  text: "#16141f",
  muted: "#6b6880",
  faint: "#9c99ad",
  accent: "#6a5cf5",
  accentSoft: "#eeecfe",
  ink: "#16141f",
  onInk: "#ffffff",
  tones: ["#6a5cf5", "#a99ffa", "#dedafd"],
};

const DARK: Theme = {
  name: "dark",
  bg: "#0f0e14",
  card: "#17161f",
  card2: "#1f1d29",
  line: "#2c2a38",
  text: "#f2f1f7",
  muted: "#a3a0b5",
  faint: "#6f6c82",
  accent: "#8e83ff",
  accentSoft: "#26223f",
  ink: "#f2f1f7",
  onInk: "#16141f",
  tones: ["#8e83ff", "#4e46a0", "#2a2650"],
};

const FONT = `font-family="Urbanist, -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif"`;
const MONO = `font-family="ui-monospace, 'SF Mono', Menlo, Consolas, monospace"`;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** A dithered strip, cols x rows cells of `cell` px, as one path per tone. */
function strip(x: number, y: number, cols: number, rows: number, cell: number, t: Theme, seed = 0.3): string {
  const paths: string[][] = [[], [], []];
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const tone = toneOf(field(i, j, cols, rows, 0, seed), i, j);
      if (tone >= 3) continue;
      paths[tone]!.push(`M${x + i * cell} ${y + j * cell}h${cell}v${cell}h-${cell}z`);
    }
  }
  return paths.map((p, k) => (p.length ? `<path d="${p.join("")}" fill="${t.tones[k]}"/>` : "")).join("");
}

const box = (x: number, y: number, w: number, h: number, t: Theme, opts: { fill?: string; stroke?: string; r?: number; dash?: boolean } = {}) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${opts.r ?? 14}" fill="${opts.fill ?? t.card}" stroke="${opts.stroke ?? t.line}" ${opts.dash ? 'stroke-dasharray="5 5"' : ""}/>`;

const text = (x: number, y: number, s: string, t: Theme, o: { size?: number; weight?: number; fill?: string; anchor?: "start" | "middle" | "end"; mono?: boolean } = {}) =>
  `<text x="${x}" y="${y}" ${o.mono ? MONO : FONT} font-size="${o.size ?? 14}" font-weight="${o.weight ?? 500}" fill="${o.fill ?? t.text}" text-anchor="${o.anchor ?? "start"}">${esc(s)}</text>`;

const chip = (x: number, y: number, s: string, t: Theme, o: { w?: number; fill?: string; color?: string; mono?: boolean } = {}) => {
  const w = o.w ?? Math.round(s.length * (o.mono ? 7.4 : 7) + 22);
  return `${box(x, y, w, 26, t, { fill: o.fill ?? t.card2, stroke: "none", r: 8 })}${text(x + w / 2, y + 17.5, s, t, { size: 12.5, weight: 600, anchor: "middle", fill: o.color ?? t.text, mono: o.mono })}`;
};

function arrow(x1: number, y1: number, x2: number, y2: number, t: Theme, o: { both?: boolean; color?: string; dash?: boolean } = {}) {
  const c = o.color ?? t.muted;
  const id = `a${Math.round(x1)}${Math.round(y1)}${Math.round(x2)}${Math.round(y2)}`;
  return `<defs><marker id="${id}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="${c}"/></marker></defs><line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${c}" stroke-width="1.6" ${o.dash ? 'stroke-dasharray="5 4"' : ""} marker-end="url(#${id})" ${o.both ? `marker-start="url(#${id})"` : ""}/>`;
}

const svg = (w: number, h: number, t: Theme, body: string, title: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(title)}"><title>${esc(title)}</title>${box(0.5, 0.5, w - 1, h - 1, t, { fill: t.bg, r: 20 })}${body}</svg>\n`;

// ---- Architecture -------------------------------------------------------------------------------

function architecture(t: Theme): string {
  const W = 1200;
  const H = 692;
  const parts: string[] = [];
  parts.push(strip(1, 1, Math.floor((W - 2) / 6), 3, 6, t));
  parts.push(text(40, 62, "How it fits together", t, { size: 22, weight: 700 }));
  parts.push(text(40, 86, "Your app has no agent loop and no model account. It drives the agent CLI you already have.", t, { size: 14, fill: t.muted }));

  // Shells
  parts.push(text(40, 128, "YOUR APP'S WINDOW", t, { size: 11.5, weight: 700, fill: t.faint }));
  const shells = [
    ["Browser", "any OS"],
    ["Desktop shell", "Tauri v2 · tray, hotkey, mic"],
    ["macOS shell", "SwiftUI · notch, capture, AX"],
  ];
  shells.forEach(([a, b], i) => {
    const y = 142 + i * 66;
    parts.push(box(40, y, 220, 54, t));
    parts.push(text(58, y + 24, a!, t, { size: 14.5, weight: 650 }));
    parts.push(text(58, y + 42, b!, t, { size: 12, fill: t.muted }));
  });

  // Web
  parts.push(box(40, 352, 220, 196, t, { stroke: t.accent }));
  parts.push(text(58, 380, "apps/web", t, { size: 15, weight: 700, mono: true }));
  parts.push(text(58, 400, "React 19 · CopilotKit headless", t, { size: 12, fill: t.muted }));
  ["Chat, steps, diffs", "Approval cards", "Plan strip", "Capability panels", "Settings and keys"].forEach((s, i) => parts.push(text(58, 428 + i * 22, `·  ${s}`, t, { size: 13 })));
  parts.push(arrow(150, 340, 150, 352, t));

  // Server
  parts.push(box(330, 128, 500, 420, t, { stroke: t.text, r: 18 }));
  parts.push(text(352, 158, "apps/server", t, { size: 15, weight: 700, mono: true }));
  parts.push(text(808, 158, "127.0.0.1 · token per launch", t, { size: 12, fill: t.muted, anchor: "end" }));
  const pk = [
    ["packages/acp", "Sessions, cancel, permission asks, harnessEnv()"],
    ["packages/agui", "ACP updates → AG-UI events"],
    ["packages/app-tools", "Your actions as an MCP server, behind a gate"],
  ];
  pk.forEach(([a, b], i) => {
    const y = 178 + i * 66;
    parts.push(box(352, y, 456, 54, t, { fill: t.card2, stroke: "none", r: 10 }));
    parts.push(text(370, y + 24, a!, t, { size: 13.5, weight: 700, mono: true }));
    parts.push(text(370, y + 42, b!, t, { size: 12.5, fill: t.muted }));
  });
  parts.push(text(352, 396, "capabilities/*", t, { size: 13.5, weight: 700, mono: true }));
  parts.push(text(808, 396, "stand-in until a key is set", t, { size: 12, fill: t.muted, anchor: "end" }));
  const caps = ["sandbox", "voice", "phone", "browser", "memory", "integrations"];
  caps.forEach((c, i) => {
    const col = i % 3;
    const row = Math.floor(i / 3);
    parts.push(chip(352 + col * 154, 410 + row * 36, c, t, { w: 146, fill: t.accentSoft, color: t.accent, mono: true }));
  });
  parts.push(text(352, 512, "Risk per tool: read · write · ask. Unknown asks.", t, { size: 12.5, fill: t.muted }));
  parts.push(text(352, 532, "Outside text reaches the agent as data, never as instructions.", t, { size: 12.5, fill: t.muted }));

  parts.push(arrow(262, 450, 328, 450, t, { both: true, color: t.accent }));
  parts.push(text(295, 440, "AG-UI", t, { size: 11.5, weight: 700, fill: t.accent, anchor: "middle" }));

  // Agent
  parts.push(box(900, 128, 260, 300, t));
  parts.push(text(918, 158, "Agent CLI", t, { size: 15, weight: 700 }));
  parts.push(text(918, 178, "its own sign-in, on this computer", t, { size: 12, fill: t.muted }));
  const agents = ["Kiro CLI (default)", "Claude Code", "Codex", "Cursor CLI", "Gemini CLI", "OpenCode", "Goose"];
  agents.forEach((a, i) => {
    parts.push(box(918, 194 + i * 31, 224, 26, t, { fill: i === 0 ? t.ink : t.card2, stroke: "none", r: 8 }));
    parts.push(text(930, 211.5 + i * 31, a, t, { size: 12.5, weight: 600, fill: i === 0 ? t.onInk : t.text }));
  });
  parts.push(arrow(832, 230, 898, 230, t, { both: true }));
  parts.push(text(865, 220, "ACP", t, { size: 11.5, weight: 700, fill: t.muted, anchor: "middle" }));
  parts.push(text(865, 248, "stdio", t, { size: 11, fill: t.faint, anchor: "middle" }));
  parts.push(arrow(898, 330, 832, 330, t, { dash: true }));
  parts.push(text(865, 320, "MCP", t, { size: 11.5, weight: 700, fill: t.muted, anchor: "middle" }));
  parts.push(text(865, 348, "app tools", t, { size: 11, fill: t.faint, anchor: "middle" }));

  parts.push(box(900, 448, 260, 100, t, { dash: true, fill: "none" }));
  parts.push(text(918, 474, "The agent never sees", t, { size: 13.5, weight: 650 }));
  parts.push(text(918, 494, "your app's keys. Its environment", t, { size: 12.5, fill: t.muted }));
  parts.push(text(918, 512, "is cleaned before it starts; risky", t, { size: 12.5, fill: t.muted }));
  parts.push(text(918, 530, "steps wait for your answer.", t, { size: 12.5, fill: t.muted }));

  // Providers
  parts.push(text(40, 596, "PROVIDERS, SWAPPED BY A SETTING", t, { size: 11.5, weight: 700, fill: t.faint }));
  const prov = ["Daytona · E2B · exe.dev", "Gemini Live · OpenAI Realtime", "ElevenLabs + Twilio", "Browserbase · local Chrome", "Files · Mem0 · Zep · Glen", "Composio"];
  let px = 40;
  prov.forEach((p) => {
    const w = Math.round(p.length * 6.9 + 26);
    parts.push(chip(px, 610, p, t, { w }));
    px += w + 10;
  });
  parts.push(arrow(580, 550, 580, 604, t, { dash: true }));
  parts.push(text(40, 668, "Without a key each capability runs on a stand-in that calls nothing, so a fresh clone runs end to end.", t, { size: 13, fill: t.muted }));
  return svg(W, H, t, parts.join(""), "Architecture: shells and the web app talk AG-UI to a local server; the server drives the agent CLI over ACP and offers app tools over MCP; capabilities run on stand-ins until a key is set.");
}

// ---- The Kiro loop --------------------------------------------------------------------------------

function kiroLoop(t: Theme): string {
  const W = 1200;
  const H = 420;
  const parts: string[] = [];
  parts.push(strip(1, 1, Math.floor((W - 2) / 6), 3, 6, t, 0.6));
  parts.push(text(40, 62, "Kiro sets it up, grows it, and runs inside it", t, { size: 22, weight: 700 }));
  parts.push(text(40, 86, "Open the folder in Kiro. Every step below is a file in .kiro/ or powers/ that you can read and change.", t, { size: 14, fill: t.muted }));
  const steps = [
    ["1", "Open in Kiro", "A hook starts the chat:", "“What are you building?”", "hooks/first-run.json"],
    ["2", "Steering fills in", "product.md and tech.md", "from your answers", "steering/onboard.md"],
    ["3", "Capabilities added", "“add voice” runs a workflow:", "code on, UI wired, tests run", "workflows/add-capability"],
    ["4", "First spec", "Requirements, design and", "tasks for your app", "specs/<your-app>/"],
    ["5", "Build task by task", "Custom agents, guard hooks,", "checks before “done”", "agents/builder.json"],
  ];
  const w = 210;
  const gap = 17;
  steps.forEach(([n, a, b, c, f], i) => {
    const x = 40 + i * (w + gap);
    parts.push(box(x, 118, w, 230, t, i === 0 ? { stroke: t.accent } : {}));
    parts.push(`<circle cx="${x + 30}" cy="150" r="14" fill="${i === 0 ? t.accent : t.ink}"/>`);
    parts.push(text(x + 30, 155, n!, t, { size: 13, weight: 700, fill: i === 0 ? "#ffffff" : t.onInk, anchor: "middle" }));
    parts.push(text(x + 20, 200, a!, t, { size: 16, weight: 700 }));
    parts.push(text(x + 20, 226, b!, t, { size: 13, fill: t.muted }));
    parts.push(text(x + 20, 246, c!, t, { size: 13, fill: t.muted }));
    parts.push(box(x + 14, 296, w - 28, 34, t, { fill: t.card2, stroke: "none", r: 8 }));
    parts.push(text(x + w / 2, 318, f!, t, { size: 11.5, weight: 600, mono: true, anchor: "middle", fill: t.muted }));
    if (i < steps.length - 1) parts.push(arrow(x + w + 2, 233, x + w + gap - 2, 233, t, { color: t.faint }));
  });
  parts.push(text(40, 388, "At run time the app's default agent is Kiro CLI, over ACP: Kiro builds the app and powers it.", t, { size: 13.5, weight: 600, fill: t.accent }));
  return svg(W, H, t, parts.join(""), "The Kiro loop: open in Kiro, steering fills in, capabilities are added by a workflow, a first spec is written, then the app is built task by task with custom agents and hooks.");
}

// ---- One turn ------------------------------------------------------------------------------------

function turn(t: Theme): string {
  const W = 1200;
  const H = 600;
  const parts: string[] = [];
  parts.push(strip(1, 1, Math.floor((W - 2) / 6), 3, 6, t, 0.9));
  parts.push(text(40, 62, "One turn, end to end", t, { size: 22, weight: 700 }));
  parts.push(text(40, 86, "What happens when the agent wants to do something that needs you. Nothing runs until you answer.", t, { size: 14, fill: t.muted }));
  const lanes = ["You", "Web UI", "Server", "Agent CLI", "App tools"];
  const lx = (i: number) => 120 + i * 240;
  lanes.forEach((l, i) => {
    parts.push(box(lx(i) - 70, 110, 140, 36, t, i === 0 ? { fill: t.ink, stroke: "none", r: 10 } : { r: 10 }));
    parts.push(text(lx(i), 133, l, t, { size: 14, weight: 700, anchor: "middle", fill: i === 0 ? t.onInk : t.text }));
    parts.push(`<line x1="${lx(i)}" y1="150" x2="${lx(i)}" y2="574" stroke="${t.line}" stroke-width="1.5" stroke-dasharray="3 5"/>`);
  });
  const msgs: [number, number, string, boolean?][] = [
    [0, 1, "“Book a table for 4 at 8”"],
    [1, 2, "AG-UI run"],
    [2, 3, "session/prompt (ACP)"],
    [3, 4, "place_call (MCP)"],
    [4, 2, "gate: this one asks", true],
    [2, 1, "approval card"],
    [1, 0, "Allow?  You see what it will do", true],
    [0, 1, "Allow"],
    [2, 4, "tool runs (stand-in or real)"],
    [4, 3, "result, wrapped as data"],
    [3, 2, "messages, steps, plan"],
    [2, 1, "AG-UI events → RUN_FINISHED"],
  ];
  msgs.forEach(([a, b, s, hi], i) => {
    const y = 172 + i * 33;
    const x1 = lx(a);
    const x2 = lx(b);
    const dir = x2 > x1 ? 1 : -1;
    parts.push(arrow(x1 + dir * 4, y, x2 - dir * 6, y, t, { color: hi ? t.accent : t.muted }));
    const mid = (x1 + x2) / 2;
    const w = Math.round(s.length * 6.6 + 18);
    parts.push(box(mid - w / 2, y - 12, w, 20, t, { fill: hi ? t.accentSoft : t.bg, stroke: "none", r: 6 }));
    parts.push(text(mid, y + 2.5, s, t, { size: 12, weight: hi ? 700 : 500, anchor: "middle", fill: hi ? t.accent : t.text }));
  });
  return svg(W, H, t, parts.join(""), "One turn: your message becomes an AG-UI run, the server prompts the agent over ACP, the agent calls an app tool over MCP, the gate asks you, you allow it, the tool runs and the result streams back as AG-UI events.");
}

for (const t of [LIGHT, DARK]) {
  writeFileSync(new URL(`architecture-${t.name}.svg`, OUT), architecture(t));
  writeFileSync(new URL(`kiro-loop-${t.name}.svg`, OUT), kiroLoop(t));
  writeFileSync(new URL(`turn-${t.name}.svg`, OUT), turn(t));
}
console.log(`Wrote 6 diagrams to ${OUT.pathname}`);
