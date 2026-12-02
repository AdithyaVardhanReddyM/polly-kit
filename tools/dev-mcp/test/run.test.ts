import { mkdirSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { addSecret, clip, fail, newRun, pruneRuns, result, scrub } from "../src/run.ts";

describe("scrub", () => {
  it("removes the server token, Bearer values, token params, key fields and key shapes", () => {
    addSecret("tok-123456789");
    const text = [
      "token tok-123456789 here",
      "Authorization: Bearer abc.def",
      "ws://127.0.0.1:1/api/events?token=xyz&x=1",
      '{"apiKey": "plain", "name": "ok"}',
      "OPENAI_API_KEY=whatever",
      `key AIza${"a".repeat(35)}`,
      `sk-${"b".repeat(24)}`,
    ].join("\n");
    const out = scrub(text);
    for (const leak of ["tok-123456789", "abc.def", "xyz", "plain", "whatever", "AIza", "sk-b"]) expect(out).not.toContain(leak);
    expect(out).toContain('"name": "ok"');
    expect(out).toContain("&x=1");
  });

  it("scrubs and clips every result; errors are words with isError", () => {
    addSecret("secret-value-1");
    const r = result({ said: "secret-value-1", long: "x".repeat(30_000) });
    expect(r.content[0]!.text).not.toContain("secret-value-1");
    expect(r.content[0]!.text.length).toBeLessThan(20_200);
    expect(r.content[0]!.text).toMatch(/clipped: \d+ of \d+ characters dropped/);
    expect(clip("short")).toBe("short");
    const f = fail("the server is not running");
    expect(f.isError).toBe(true);
    expect(JSON.parse(f.content[0]!.text)).toEqual({ ok: false, error: "the server is not running" });
  });
});

describe("run folders", () => {
  it("keeps the newest 10 and touches nothing that is not a run", () => {
    const root = mkdtempSync(join(tmpdir(), "app-dev-runs-"));
    for (let i = 1; i <= 12; i++) mkdirSync(join(root, `20260101-0000${String(i).padStart(2, "0")}`));
    mkdirSync(join(root, "keep-me"));
    const run = newRun(root, new Date(2026, 11, 2, 18, 0, 0));
    expect(run.id).toBe("20261202-180000");
    for (const sub of ["data", "shots", "logs", "acp", "scenarios"]) expect(readdirSync(run.dir)).toContain(sub);
    const left = readdirSync(root).sort();
    expect(left).toContain("keep-me");
    expect(left).toContain(run.id);
    expect(left.filter((n) => n !== "keep-me")).toHaveLength(10);
    expect(left).not.toContain("20260101-000001");
    // A second run in the same second gets a suffix and is the newest.
    const again = newRun(root, new Date(2026, 11, 2, 18, 0, 0));
    expect(again.id).toBe("20261202-180000-2");
    expect(pruneRuns(root)).toEqual([]);
    expect(readdirSync(root)).toContain("20261202-180000");
  });
});
