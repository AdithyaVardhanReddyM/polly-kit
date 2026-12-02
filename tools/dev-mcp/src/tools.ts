// The tool list. Each group returns ToolSpecs; the MCP server registers them all, and scenarios
// call the same specs in-process (call()), so a scenario step is any tool with the same checks.

import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { errorWords, fail, result, type ToolResult } from "./run.ts";

export type ToolSpec = {
  name: string;
  description: string;
  input: z.ZodObject<z.ZodRawShape>;
  run(args: Record<string, unknown>): Promise<unknown>;
};

/** A tool whose handler returns a plain value (made a scrubbed, clipped JSON result) or throws (made words). */
export function defineTool<S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (args: z.infer<z.ZodObject<S>>) => Promise<unknown> | unknown): ToolSpec {
  return { name, description, input: z.object(shape).strict() as unknown as z.ZodObject<z.ZodRawShape>, run: async (args) => run(args as z.infer<z.ZodObject<S>>) };
}

const issueWords = (e: z.ZodError) =>
  e.issues
    .slice(0, 3)
    .map((i) => `${i.path.length ? `${i.path.join(".")}: ` : ""}${i.message}`)
    .join("; ");

/** Validates `args`, runs the tool and makes its result. Never throws. */
export async function invoke(spec: ToolSpec, args: unknown): Promise<ToolResult> {
  const parsed = spec.input.safeParse(args ?? {});
  if (!parsed.success) return fail(`Bad arguments for ${spec.name}: ${issueWords(parsed.error)}.`);
  try {
    const value = await spec.run(parsed.data);
    const r = result(value);
    return value && typeof value === "object" && (value as { ok?: unknown }).ok === false ? { ...r, isError: true } : r;
  } catch (e) {
    return fail(errorWords(e));
  }
}

export type Outcome = { ok: boolean; json: unknown; text: string; error?: string };

/** A result as data: its text parsed as JSON when it is JSON. */
export function outcomeOf(r: ToolResult): Outcome {
  const text = r.content.map((c) => c.text).join("\n");
  let json: unknown = text;
  try {
    json = JSON.parse(text);
  } catch {
    // a clipped result stays text
  }
  const ok = !r.isError;
  const err = (json as { error?: unknown } | null)?.error;
  return { ok, json, text, ...(ok ? {} : { error: typeof err === "string" ? err : text }) };
}

export class Tools {
  private specs = new Map<string, ToolSpec>();

  add(...specs: ToolSpec[]): void {
    for (const s of specs) {
      if (this.specs.has(s.name)) throw new Error(`tool ${s.name} registered twice`);
      this.specs.set(s.name, s);
    }
  }

  names(): string[] {
    return [...this.specs.keys()];
  }

  /** Calls a tool by name in-process (scenarios). */
  async call(name: string, args: Record<string, unknown> = {}): Promise<Outcome> {
    const spec = this.specs.get(name);
    if (!spec) return { ok: false, json: null, text: "", error: `No tool "${name}". Tools: ${this.names().join(", ")}.` };
    return outcomeOf(await invoke(spec, args));
  }

  registerOn(server: McpServer): void {
    for (const spec of this.specs.values()) {
      server.registerTool(spec.name, { description: spec.description, inputSchema: spec.input }, async (args: unknown) => invoke(spec, args));
    }
  }
}
