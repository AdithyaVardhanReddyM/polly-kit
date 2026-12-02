import { describe, expect, it } from "vitest";
import { pickProvider } from "@polly-kit/capability-kit";
import cap from "../capability.ts";

const base = { dataDir: "/tmp/polly-kit-browser-test", installId: "test" };

describe("browser key guard", () => {
  it("sees no real Browserbase key in this run", () => {
    // vitest.setup.ts already refuses to start with one; this keeps the guard honest.
    expect(cap.secrets).toContain("BROWSERBASE_API_KEY");
    expect(process.env.BROWSERBASE_API_KEY).toBeUndefined();
    expect(process.env.APP_STANDINS).toBe("all");
  });

  it("runs the stand-in when stand-ins are forced, even with keys", async () => {
    const p = await pickProvider(cap, base, () => "set", undefined, { APP_STANDINS: "all" });
    expect(p.provider).toBe("standin");
    expect(p.adapter.provider).toBe("standin");
  });

  it("does not launch Chrome unless local is switched on", async () => {
    const p = await pickProvider(cap, base, () => undefined, undefined, {});
    expect(p.provider).toBe("standin");
  });
});
