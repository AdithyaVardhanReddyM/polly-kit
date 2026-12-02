import type { ChatStep } from "@polly-kit/agui";
import { describe, expect, it } from "vitest";
import { HOTKEYS, keysOf, matches } from "../src/app/hotkeys.ts";
import { parseMarkdown } from "../src/chat/Markdown.tsx";
import { summaryOf } from "../src/chat/Steps.tsx";
import { along, covered, diamond, field, litCells, parseColor, threshold, toneOf } from "../src/ui/dither.ts";

describe("dither", () => {
  it("thresholds are the 4x4 Bayer matrix, all inside (0, 1) and all different", () => {
    const seen = new Set<number>();
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) seen.add(threshold(x, y));
    expect(seen.size).toBe(16);
    for (const t of seen) expect(t > 0 && t < 1).toBe(true);
    expect(threshold(4, 4)).toBe(threshold(0, 0));
  });

  it("coverage 0 draws nothing and coverage 1 draws everything", () => {
    for (let y = 0; y < 4; y++)
      for (let x = 0; x < 4; x++) {
        expect(covered(x, y, 0)).toBe(false);
        expect(covered(x, y, 1)).toBe(true);
      }
  });

  it("half coverage lights half the cells", () => {
    let lit = 0;
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) lit += covered(x, y, 0.5) ? 1 : 0;
    expect(lit).toBe(8);
  });

  it("the field stays in 0..1 and is high at the top right", () => {
    for (let y = 0; y < 20; y++) for (let x = 0; x < 60; x++) expect(field(x, y, 60, 20, 3)).toBeGreaterThanOrEqual(0);
    expect(field(59, 0, 60, 20, 0)).toBeGreaterThan(field(0, 19, 60, 20, 0));
  });

  it("full fields dither to the deep tone and empty ones to paper", () => {
    expect(toneOf(1, 0, 0)).toBe(0);
    expect(toneOf(0, 3, 3)).toBe(3);
  });

  it("the mark is a diamond: corners empty, centre drawn, spectrum runs 0..1", () => {
    const n = 24;
    const px = diamond(n);
    expect(px[0]).toBe(-1);
    expect(px[n * n - 1]).toBe(-1);
    const centre = px[(n / 2) * n + n / 2]!;
    expect(centre).toBeGreaterThanOrEqual(0);
    for (const p of px) expect(p === -1 || (p >= 0 && p <= 1)).toBe(true);
  });

  it("colours parse and blend", () => {
    expect(parseColor("#6a5cf5")).toEqual([106, 92, 245]);
    expect(parseColor("#fff")).toEqual([255, 255, 255]);
    expect(parseColor("rgb(1 2 3)")).toEqual([1, 2, 3]);
    expect(along([[0, 0, 0], [100, 100, 100]], 0.5)).toEqual([50, 50, 50]);
  });

  it("progress cells light up in order", () => {
    expect(litCells(0, 4)).toEqual([false, false, false, false]);
    expect(litCells(1, 4)).toEqual([true, true, true, true]);
    expect(litCells(0.5, 4).slice(0, 2)).toEqual([true, true]);
  });
});

const step = (kind: string, tool?: string) => ({ step: { id: Math.random().toString(), kind, tool, status: "completed", title: "t" } }) as unknown as ChatStep;

describe("step summaries", () => {
  it("says what a finished run did", () => {
    expect(summaryOf([step("tool", "read"), step("tool", "read"), step("tool", "execute")])).toBe("Read 2 files and ran 1 command");
  });

  it("counts app actions and thinking", () => {
    expect(summaryOf([step("thought"), step("tool", "app_notes_add")])).toBe("Thought it through and used 1 app action");
  });

  it("falls back to a step count", () => {
    expect(summaryOf([step("tool", "switch_mode")])).toBe("1 step");
  });
});

describe("markdown", () => {
  it("reads a table, trimming the outer pipes", () => {
    const [t] = parseMarkdown("| Step | What happened |\n| --- | --- |\n| Read `a` | fine |\n| Listed | 5 entries |");
    expect(t).toEqual({ kind: "table", head: ["Step", "What happened"], rows: [["Read `a`", "fine"], ["Listed", "5 entries"]] });
  });

  it("keeps a pipe line without a rule as a paragraph", () => {
    expect(parseMarkdown("| not a table")[0]?.kind).toBe("p");
  });

  it("joins quote lines", () => {
    expect(parseMarkdown("> one\n> two")).toEqual([{ kind: "quote", text: "one\ntwo" }]);
  });
});

describe("hotkeys", () => {
  it("each shortcut has keys to show", () => {
    for (const h of HOTKEYS) expect(keysOf(h).length).toBeGreaterThan(0);
  });

  it("matches only the exact modifiers", () => {
    const stop = HOTKEYS.find((h) => h.id === "stop")!;
    expect(matches(stop, { key: "Escape", metaKey: false, ctrlKey: false, shiftKey: false, altKey: false } as KeyboardEvent)).toBe(true);
    expect(matches(stop, { key: "Escape", metaKey: false, ctrlKey: false, shiftKey: true, altKey: false } as KeyboardEvent)).toBe(false);
  });
});
