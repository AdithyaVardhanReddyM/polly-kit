// Probes start the harness and open a session, nothing more: no prompt, no model spend.
import { describe, expect, it } from "vitest";
import { probeHarness, which } from "../src/index.ts";

describe("probeHarness", () => {
  it("fake agent", async () => {
    const r = await probeHarness("fake");
    expect(r).toMatchObject({ ok: true, protocolVersion: 1, canImage: true });
    expect(r.options?.map((o) => o.id)).toEqual(["model", "effort", "__mode"]);
  });

  it.skipIf(which("kiro-cli") === null)(
    "real kiro-cli acp: initialize + session/new",
    async () => {
      const r = await probeHarness("kiro");
      expect(r.error).toBeUndefined();
      expect(r.ok).toBe(true);
      expect(r.protocolVersion).toBe(1);
      expect(r.options?.some((o) => o.category === "model")).toBe(true);
      expect(r.options?.some((o) => o.category === "mode")).toBe(true);
    },
    120_000,
  );
});
