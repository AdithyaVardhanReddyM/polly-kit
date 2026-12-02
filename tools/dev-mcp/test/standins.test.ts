import { describe, expect, it } from "vitest";
import { build } from "../src/build.ts";
import { planStandins, realRunRefusal, standinEnv, standinNames } from "../src/stack/standins.ts";
import { fakeRepo } from "./helpers.ts";

describe("stand-ins", () => {
  it("are all on by default and named by capability id or harness", () => {
    const { root } = fakeRepo();
    expect(standinNames(root)).toEqual(["memory", "harness"]);
    const plan = planStandins(standinNames(root));
    expect(plan.off).toEqual([]);
    expect(standinEnv(plan, {})).toMatchObject({ APP_STANDINS: "all", APP_DEFAULT_HARNESS: "fake" });
    expect(() => planStandins(["memory", "harness"], ["voice"])).toThrow(/not a stand-in/);
    expect(standinEnv(planStandins(["memory", "phone", "harness"], ["memory"]), {}).APP_STANDINS).toBe("phone");
  });

  it("turning one off is refused under APP_DEV_STANDINS_ONLY=1 unless APP_ALLOW_REAL=1", () => {
    expect(realRunRefusal(["memory"], { APP_DEV_STANDINS_ONLY: "1" })).toMatch(/APP_ALLOW_REAL=1/);
    expect(realRunRefusal(["memory"], { APP_DEV_STANDINS_ONLY: "1", APP_ALLOW_REAL: "1" })).toBeNull();
    expect(realRunRefusal(["memory"], {})).toBeNull();
    expect(realRunRefusal([], { APP_DEV_STANDINS_ONLY: "1" })).toBeNull();
  });

  it("stack_up and scenario_run refuse before starting anything", async () => {
    const { env } = fakeRepo();
    const { tools, stack } = build({ env: { ...env, APP_DEV_STANDINS_ONLY: "1" } });
    for (const name of ["stack_up", "scenario_run"]) {
      const out = await tools.call(name, { standins: { off: ["memory"] } });
      expect(out.ok).toBe(false);
      expect(out.error).toMatch(/keeps every stand-in on/);
    }
    expect(stack.running()).toEqual([]);
  });
});
