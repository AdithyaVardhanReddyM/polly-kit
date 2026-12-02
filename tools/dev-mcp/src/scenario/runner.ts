// Runs scenarios through the same tools a client calls (Tools.call), one after another, and writes
// report.json and junit.xml under <run>/scenarios/<time>/.
//
// One stack serves the whole run: the union of the scenarios' parts, with the run's stand-ins.
// Parts this run started are stopped at the end; parts already up are left as they were. Pages a
// scenario opened are closed after it (with a screenshot first when it failed).

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Context } from "../context.ts";
import type { Pages } from "../page/pages.ts";
import { DevError, errorWords, PACKAGE_DIR, runId } from "../run.ts";
import type { PartName, Stack } from "../stack/stack.ts";
import { planStandins, realRunRefusal, standinNames } from "../stack/standins.ts";
import type { Tools } from "../tools.ts";
import { check, fillVars, getPath, junitXml, parseScenario, type Scenario, type ScenarioReport, type Skipped, type StepReport } from "./format.ts";

export const SCENARIOS_DIR = join(PACKAGE_DIR, "scenarios");

export function loadScenarios(dir = SCENARIOS_DIR): { scenarios: Scenario[]; broken: Skipped[] } {
  const scenarios: Scenario[] = [];
  const broken: Skipped[] = [];
  let names: string[] = [];
  try {
    names = readdirSync(dir)
      .filter((n) => n.endsWith(".json"))
      .sort();
  } catch {
    return { scenarios, broken };
  }
  for (const n of names) {
    const id = n.replace(/\.json$/, "");
    const file = join(dir, n);
    try {
      scenarios.push(parseScenario(id, file, readFileSync(file, "utf8")));
    } catch (e) {
      broken.push({ id, why: `broken file: ${errorWords(e)}` });
    }
  }
  return { scenarios, broken };
}

/** Why a scenario cannot run in this repo, or null: a capability it needs is not in the app. */
export function missingNeed(s: Scenario, repoRoot: string): string | null {
  const cap = s.needs?.capability;
  if (!cap) return null;
  if (!existsSync(join(repoRoot, "capabilities", cap, "capability.ts"))) return `needs capability ${cap}, which is not in capabilities/`;
  let slots = "";
  try {
    slots = readFileSync(join(repoRoot, "apps", "web", "src", "app", "slots.ts"), "utf8");
  } catch {
    // no slots file: no panels
  }
  if (!new RegExp(`id:\\s*["']${cap}["']`).test(slots)) return `needs capability ${cap}, which is not added to the app (apps/web/src/app/slots.ts; run add-capability)`;
  return null;
}

export type RunOptions = { name?: string; tags?: string[]; standins?: { off?: string[] }; stopOnFail?: boolean };

export class Runner {
  constructor(
    private ctx: Context,
    private tools: Tools,
    private stack: Stack,
    private pages: Pages,
    private dir = SCENARIOS_DIR,
    private env: NodeJS.ProcessEnv = process.env,
  ) {}

  list(tags?: string[]) {
    const { scenarios, broken } = loadScenarios(this.dir);
    return {
      ok: true,
      dir: this.dir,
      scenarios: scenarios
        .filter((s) => !tags?.length || s.tags.some((t) => tags.includes(t)))
        .map((s) => ({ id: s.id, name: s.name, tags: s.tags, ...(s.description ? { description: s.description } : {}), steps: s.steps.length, ...(missingNeed(s, this.ctx.repoRoot) ? { cannotRun: missingNeed(s, this.ctx.repoRoot) } : {}) })),
      ...(broken.length ? { broken } : {}),
    };
  }

  async run(opts: RunOptions) {
    // The stand-in lock first, before anything starts.
    const plan = planStandins(standinNames(this.ctx.repoRoot), opts.standins?.off ?? []);
    const refusal = realRunRefusal(plan.off, this.env);
    if (refusal) throw new DevError(refusal);

    const { scenarios, broken } = loadScenarios(this.dir);
    if (opts.name && !scenarios.some((s) => s.id === opts.name)) {
      const b = broken.find((x) => x.id === opts.name);
      throw new DevError(b ? b.why : `No scenario "${opts.name}". Scenarios: ${scenarios.map((s) => s.id).join(", ") || "none"}.`);
    }
    const chosen = scenarios.filter((s) => (opts.name ? s.id === opts.name : !opts.tags?.length || s.tags.some((t) => opts.tags!.includes(t))));
    const skipped: Skipped[] = [...(opts.name ? [] : broken)];
    const toRun: Scenario[] = [];
    for (const s of chosen) {
      const why = missingNeed(s, this.ctx.repoRoot);
      if (why) skipped.push({ id: s.id, why });
      else toRun.push(s);
    }
    const folder = join(this.ctx.run().scenarios, runId(new Date()));
    mkdirSync(folder, { recursive: true });

    const before = new Set(this.stack.running());
    const parts = [...new Set(toRun.flatMap((s) => s.stack?.parts ?? []))] as PartName[];
    const reports: ScenarioReport[] = [];
    let stackError: string | null = null;
    if (parts.length) {
      if (plan.off.length && before.has("server")) {
        await this.stack.down();
        before.clear();
      }
      const up = await this.tools.call("stack_up", { parts, dataDir: join(folder, "data"), ...(opts.standins ? { standins: opts.standins } : {}) });
      if (!up.ok) {
        const failed = ((up.json as { parts?: Array<{ name: string; ok?: boolean; error?: string }> } | null)?.parts ?? []).filter((p) => p.ok === false);
        stackError = failed.length ? failed.map((p) => `${p.name}: ${p.error}`).join("; ") : (up.error ?? "stack_up failed");
      }
    }
    for (const [i, s] of toRun.entries()) {
      const r = stackError && s.stack ? { id: s.id, name: s.name, ok: false, ms: 0, steps: [], failed: `stack_up: ${stackError}`, shots: [] } : await this.runOne(s);
      reports.push(r);
      if (!r.ok && opts.stopOnFail) {
        for (const rest of toRun.slice(i + 1)) skipped.push({ id: rest.id, why: "not run: stopOnFail after a failure" });
        break;
      }
    }
    // Leave the stack as we found it.
    const started = this.stack.running().filter((p) => !before.has(p));
    if (started.length) {
      if (started.length === this.stack.running().length) await this.stack.down();
      else if (started.includes("server")) await this.stack.stopServer();
    }

    const at = new Date();
    const ok = reports.every((r) => r.ok);
    const report = join(folder, "report.json");
    const junit = join(folder, "junit.xml");
    writeFileSync(report, `${JSON.stringify({ at: at.toISOString(), ok, scenarios: reports, skipped }, null, 2)}\n`);
    writeFileSync(junit, junitXml(reports, skipped, at));
    const passed = reports.filter((r) => r.ok).length;
    return {
      ok,
      summary: `${passed} of ${reports.length} passed${skipped.length ? `, ${skipped.length} skipped` : ""}`,
      report,
      junit,
      scenarios: reports.map((r) => ({ id: r.id, ok: r.ok, ms: r.ms, ...(r.failed ? { failed: r.failed } : {}), ...(r.shots.length ? { shots: r.shots } : {}) })),
      skipped,
    };
  }

  private async runOne(s: Scenario): Promise<ScenarioReport> {
    const t0 = Date.now();
    const steps: StepReport[] = [];
    const shots: string[] = [];
    // ${started}: when this scenario began (epoch ms), for `logs` since.
    const vars: Record<string, unknown> = { started: t0 };
    const pagesBefore = new Set(this.pages.ids());
    let failed: string | undefined;

    const record = async (label: string, fn: () => Promise<{ error?: string; shot?: string }>) => {
      const st = Date.now();
      let r: { error?: string; shot?: string };
      try {
        r = await fn();
      } catch (e) {
        r = { error: errorWords(e) };
      }
      const n = steps.length + 1;
      steps.push({ n, label, ok: !r.error, ms: Date.now() - st, ...(r.error ? { error: r.error } : {}), ...(r.shot ? { shot: r.shot } : {}) });
      if (r.shot) shots.push(r.shot);
      if (r.error) failed = `step ${n} (${label}): ${r.error}`;
      return !r.error;
    };

    this.ctx.log.add("app-dev", `scenario ${s.id}: start`);
    let ok = true;
    if (s.page) {
      const page = s.page;
      ok = await record("page_open", async () => {
        const out = await this.tools.call("page_open", { ...page, name: s.id.slice(0, 40) });
        if (!out.ok) return { error: out.error ?? "page_open failed" };
        vars.page = (out.json as { id: string }).id;
        return {};
      });
    }
    for (const step of ok ? s.steps : []) {
      const passed = await record(step.label ?? step.tool, async () => {
        const out = await this.tools.call(step.tool, fillVars(step.args, vars) as Record<string, unknown>);
        const path = (out.json as { path?: unknown } | null)?.path;
        const shot = typeof path === "string" && path.endsWith(".png") ? path : undefined;
        if (!out.ok && !step.allowFail) return { error: `${step.tool}: ${(out.error ?? "failed").slice(0, 600)}`, ...(shot ? { shot } : {}) };
        if (step.save) vars[step.save] = out.json;
        const expects = step.expect === undefined ? [] : Array.isArray(step.expect) ? step.expect : [step.expect];
        for (const raw of expects) {
          const e = fillVars(raw, vars) as typeof raw;
          const words = check(getPath(out.json, e.path), e);
          if (words) return { error: words, ...(shot ? { shot } : {}) };
        }
        return shot ? { shot } : {};
      });
      if (!passed) {
        ok = false;
        break;
      }
    }
    const opened = this.pages.ids().filter((id) => !pagesBefore.has(id));
    if (!ok && opened.length) {
      const out = await this.tools.call("screenshot", { page: opened.at(-1)!, name: `fail-${s.id}` });
      const path = (out.json as { path?: unknown } | null)?.path;
      if (typeof path === "string") shots.push(path);
    }
    for (const id of opened) await this.pages.close(id).catch(() => undefined);
    this.ctx.log.add("app-dev", `scenario ${s.id}: ${ok ? "pass" : `FAIL ${failed}`}`, ok ? "info" : "warn");
    return { id: s.id, name: s.name, ok, ms: Date.now() - t0, steps, ...(failed ? { failed } : {}), shots };
  }
}
