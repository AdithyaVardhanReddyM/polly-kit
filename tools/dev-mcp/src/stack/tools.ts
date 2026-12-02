// stack_up, stack_down, stack_status, logs.

import { z } from "zod";
import type { Context } from "../context.ts";
import { defineTool, type ToolSpec } from "../tools.ts";
import { PART_NAMES, type Stack } from "./stack.ts";
import { standinNames } from "./standins.ts";

export const StandinsArg = z
  .object({ off: z.array(z.string()).optional().describe("Stand-ins to turn off: capability ids or 'harness' (the fake agent). Refused when APP_DEV_STANDINS_ONLY=1 unless APP_ALLOW_REAL=1.") })
  .strict();

export function stackTools(ctx: Context, stack: Stack): ToolSpec[] {
  return [
    defineTool(
      "stack_up",
      `Start the app server (APP_PORT=0, fresh APP_TOKEN, APP_DATA_DIR=<run>/data, APP_STANDINS=all, fake agent) and the Vite web dev server; returns each address when ready. A web dev server already on the port is reused (owned: false). Stand-ins: ${standinNames(ctx.repoRoot).join(", ")}.`,
      {
        parts: z.array(z.enum(PART_NAMES)).optional().describe("Default: server and web."),
        standins: StandinsArg.optional(),
        dataDir: z.string().optional().describe("Server data folder. Default <run>/data."),
        webPort: z.number().int().min(1024).max(65535).optional().describe("Default 5173."),
      },
      (args) => stack.up(args),
    ),
    defineTool("stack_down", "Stop every process app-dev started (whole process groups), and only those.", {}, () => stack.down()),
    defineTool("stack_status", "What runs, where, since when, whether app-dev owns it, and which stand-ins are on.", {}, () => stack.status()),
    defineTool(
      "logs",
      "The last 200 scrubbed log lines, oldest first, tagged server, web, page:<id> or app-dev.",
      {
        since: z.number().optional().describe("Epoch ms; default all."),
        level: z.enum(["debug", "info", "warn", "error"]).optional().describe("Minimum level."),
        source: z.string().optional().describe("server, web, page, page:<id> or app-dev."),
      },
      ({ since, level, source }) => {
        const lines = ctx.log.since(since ?? 0, { ...(level ? { level } : {}), ...(source ? { source } : {}) });
        return { count: lines.length, lines: lines.slice(-200).map((l) => ({ t: new Date(l.t).toISOString(), source: l.source, level: l.level, text: l.text })) };
      },
    ),
  ];
}
