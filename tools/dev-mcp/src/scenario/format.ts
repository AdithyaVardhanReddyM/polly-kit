// Scenario files (tools/dev-mcp/scenarios/*.json): parsing, ${var} filling, result checks, JUnit.
//
//   { "name": "...", "description"?: "...", "tags"?: ["agent"],
//     "needs"?: { "capability": "memory" },            // skipped unless the app has that panel
//     "stack"?: { "parts"?: ["server", "web"] },          // default ["server"]
//     "page"?: { "route"?: "chat", "width"?: 1280, "height"?: 800 },   // opened first; ${page} is its id
//     ${started} is when the scenario began (epoch ms).
//     "steps": [ { "tool": "agent_send", "args": { ... }, "save"?: "sent",
//                  "expect"?: { "path": "reply", "matches": "Echo" } | [ ... ], "allowFail"?: true } ] }
//
// Strings in args and expectations may name saved results: "${sent.conversationId}". A string that
// is only one ${...} keeps the saved value's type.

import { z } from "zod";
import { PART_NAMES } from "../stack/stack.ts";

const Expect = z
  .object({
    path: z.string().default(""),
    equals: z.unknown().optional(),
    matches: z.string().optional(),
    exists: z.boolean().optional(),
    gt: z.number().optional(),
    lt: z.number().optional(),
  })
  .strict();
export type Expectation = z.infer<typeof Expect>;

const Step = z
  .object({
    tool: z.string().min(1),
    label: z.string().optional(),
    args: z.record(z.string(), z.unknown()).default({}),
    save: z.string().regex(/^[A-Za-z_]\w*$/).optional(),
    expect: z.union([Expect, z.array(Expect)]).optional(),
    allowFail: z.boolean().optional(),
  })
  .strict();

export const ScenarioSchema = z
  .object({
    name: z.string().min(1),
    description: z.string().optional(),
    tags: z.array(z.string()).default([]),
    needs: z.object({ capability: z.string().min(1) }).strict().optional(),
    // Stand-ins are the run's (scenario_run's standins), never a scenario's own.
    stack: z.object({ parts: z.array(z.enum(PART_NAMES)).default(["server"]) }).strict().optional(),
    page: z.object({ route: z.string().optional(), width: z.number().int().optional(), height: z.number().int().optional() }).strict().optional(),
    steps: z.array(Step).min(1),
  })
  .strict();

export type Scenario = z.infer<typeof ScenarioSchema> & { id: string; file: string };
export type ScenarioStep = Scenario["steps"][number];

export function parseScenario(id: string, file: string, text: string): Scenario {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new Error(`${id}.json is not JSON: ${e instanceof Error ? e.message : String(e)}`);
  }
  const r = ScenarioSchema.safeParse(raw);
  if (!r.success) throw new Error(`${id}.json: ${r.error.issues.slice(0, 3).map((i) => `${i.path.join(".") || "(top)"}: ${i.message}`).join("; ")}`);
  return { ...r.data, id, file };
}

/** `a.b.0.c` into a value; "" is the value itself. */
export function getPath(value: unknown, path: string): unknown {
  if (!path) return value;
  let v: unknown = value;
  for (const k of path.split(".")) {
    if (v === null || v === undefined) return undefined;
    v = (v as Record<string, unknown>)[k];
  }
  return v;
}

const VAR = /\$\{([A-Za-z_]\w*(?:\.[\w-]+)*)\}/g;
const WHOLE = /^\$\{([A-Za-z_]\w*(?:\.[\w-]+)*)\}$/;

/** Fills ${name.path} from saved values, through objects and arrays. */
export function fillVars(value: unknown, vars: Record<string, unknown>): unknown {
  if (typeof value === "string") {
    const whole = WHOLE.exec(value);
    const look = (ref: string) => {
      const [head, ...rest] = ref.split(".");
      return getPath(vars[head!], rest.join("."));
    };
    if (whole) return look(whole[1]!);
    return value.replace(VAR, (_, ref: string) => {
      const v = look(ref);
      return typeof v === "string" ? v : JSON.stringify(v);
    });
  }
  if (Array.isArray(value)) return value.map((v) => fillVars(v, vars));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fillVars(v, vars)]));
  return value;
}

const show = (v: unknown) => (v === undefined ? "nothing" : JSON.stringify(v)?.slice(0, 200));

/** Null when `value` meets every matcher given, else the words for the first that fails. */
export function check(value: unknown, e: Expectation): string | null {
  const where = e.path ? `result.${e.path}` : "result";
  if (e.exists !== undefined && (value !== undefined && value !== null) !== e.exists) return `${where} should ${e.exists ? "" : "not "}exist, got ${show(value)}`;
  if ("equals" in e && e.equals !== undefined && JSON.stringify(value) !== JSON.stringify(e.equals)) return `${where} should equal ${show(e.equals)}, got ${show(value)}`;
  if (e.matches !== undefined && !new RegExp(e.matches).test(typeof value === "string" ? value : (JSON.stringify(value) ?? ""))) return `${where} should match /${e.matches}/, got ${show(value)}`;
  if (e.gt !== undefined && !(typeof value === "number" && value > e.gt)) return `${where} should be more than ${e.gt}, got ${show(value)}`;
  if (e.lt !== undefined && !(typeof value === "number" && value < e.lt)) return `${where} should be less than ${e.lt}, got ${show(value)}`;
  return null;
}

export type StepReport = { n: number; label: string; ok: boolean; ms: number; error?: string; shot?: string };
export type ScenarioReport = { id: string; name: string; ok: boolean; ms: number; steps: StepReport[]; failed?: string; shots: string[] };
export type Skipped = { id: string; why: string };

const xml = (s: string) => s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function junitXml(reports: ScenarioReport[], skipped: Skipped[], at: Date): string {
  const failures = reports.filter((r) => !r.ok).length;
  const time = (ms: number) => (ms / 1000).toFixed(3);
  const total = reports.reduce((s, r) => s + r.ms, 0);
  const cases = [
    ...reports.map((r) =>
      r.ok
        ? `  <testcase classname="app-dev" name="${xml(r.id)}" time="${time(r.ms)}"/>`
        : `  <testcase classname="app-dev" name="${xml(r.id)}" time="${time(r.ms)}">\n    <failure message="${xml(r.failed ?? "failed")}"/>\n  </testcase>`,
    ),
    ...skipped.map((s) => `  <testcase classname="app-dev" name="${xml(s.id)}" time="0">\n    <skipped message="${xml(s.why)}"/>\n  </testcase>`),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<testsuite name="app-dev scenarios" tests="${reports.length + skipped.length}" failures="${failures}" skipped="${skipped.length}" time="${time(total)}" timestamp="${at.toISOString()}">\n${cases.join("\n")}\n</testsuite>\n`;
}
