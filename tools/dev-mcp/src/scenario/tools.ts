// scenario_list, scenario_run.

import { z } from "zod";
import { StandinsArg } from "../stack/tools.ts";
import { defineTool, type ToolSpec } from "../tools.ts";
import type { Runner } from "./runner.ts";

export function scenarioTools(runner: Runner): ToolSpec[] {
  return [
    defineTool("scenario_list", "Scenario files in tools/dev-mcp/scenarios/, with tags, step counts and why one cannot run here.", { tags: z.array(z.string()).optional() }, ({ tags }) => runner.list(tags)),
    defineTool(
      "scenario_run",
      "Run one scenario by name, or every scenario with one of the tags (default all), on one stack with stand-ins on; writes report.json and junit.xml in the run folder. The same stand-in lock as stack_up applies.",
      { name: z.string().optional(), tags: z.array(z.string()).optional(), standins: StandinsArg.optional(), stopOnFail: z.boolean().optional() },
      (args) => runner.run(args),
    ),
  ];
}
