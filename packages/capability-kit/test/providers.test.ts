import { describe, expect, it } from "vitest";
import { defineCapability, pickProvider, standinsForced } from "../src/index.ts";

const cap = defineCapability<{ who: string }>({
  id: "demo",
  name: "Demo",
  secrets: ["DEMO_KEY"],
  providers: [{ id: "real", name: "Real", keys: ["DEMO_KEY"], docs: "", load: async () => () => ({ who: "real" }) }],
  standin: () => ({ who: "standin" }),
});
const base = { dataDir: "/tmp", installId: "t" };

describe("pickProvider", () => {
  it("uses the stand-in when forced", async () => {
    const p = await pickProvider(cap, base, () => "k", undefined, { APP_STANDINS: "all" });
    expect(p.provider).toBe("standin");
  });
  it("uses the real provider only with every key", async () => {
    expect((await pickProvider(cap, base, () => undefined, undefined, {})).provider).toBe("standin");
    expect((await pickProvider(cap, base, () => "k", undefined, {})).adapter.who).toBe("real");
  });
  it("reads a comma list", () => {
    expect(standinsForced("demo", { APP_STANDINS: "voice,demo" })).toBe(true);
    expect(standinsForced("demo", { APP_STANDINS: "voice" })).toBe(false);
  });
});
