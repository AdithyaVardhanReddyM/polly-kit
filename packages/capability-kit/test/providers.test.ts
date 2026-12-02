import { describe, expect, it } from "vitest";
import { defineCapability, pickProvider, ProviderKeysMissing, standinsForced } from "../src/index.ts";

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
  it("reports a chosen provider with a missing key instead of running the stand-in", async () => {
    const two = defineCapability<{ who: string }>({
      ...cap,
      providers: [
        ...cap.providers,
        { id: "other", name: "Other", keys: ["OTHER_A", "OTHER_B"], docs: "", load: async () => () => ({ who: "other" }) },
      ],
    });
    const only = (k: string) => (k === "DEMO_KEY" || k === "OTHER_A" ? "k" : undefined);
    const err = await pickProvider(two, base, only, "other", {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ProviderKeysMissing);
    expect((err as Error).message).toBe('Other is chosen, but OTHER_B is not set. Add it in Settings, or choose "First with a key".');
    expect((err as Error).message).not.toContain("k ");
    // No choice: first with keys, else the stand-in.
    expect((await pickProvider(two, base, only, undefined, {})).provider).toBe("real");
    expect((await pickProvider(two, base, () => undefined, undefined, {})).provider).toBe("standin");
    // A choice that is no provider counts as none; forced stand-ins win over a choice.
    expect((await pickProvider(two, base, only, "gone", {})).provider).toBe("real");
    expect((await pickProvider(two, base, () => undefined, "other", { APP_STANDINS: "all" })).provider).toBe("standin");
  });
  it("reads a comma list", () => {
    expect(standinsForced("demo", { APP_STANDINS: "voice,demo" })).toBe(true);
    expect(standinsForced("demo", { APP_STANDINS: "voice" })).toBe(false);
  });
});
