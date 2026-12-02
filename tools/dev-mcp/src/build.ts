// Every tool group in one list, so the MCP server and the tests offer the same tools.

import { agentTools } from "./agents/tools.ts";
import { Context } from "./context.ts";
import { Pages } from "./page/pages.ts";
import { pageTools } from "./page/tools.ts";
import { Runner, SCENARIOS_DIR } from "./scenario/runner.ts";
import { scenarioTools } from "./scenario/tools.ts";
import { Stack } from "./stack/stack.ts";
import { stackTools } from "./stack/tools.ts";
import { Tools } from "./tools.ts";

export function build(opts: { env?: NodeJS.ProcessEnv; scenariosDir?: string } = {}) {
  const env = opts.env ?? process.env;
  const ctx = new Context(env);
  const stack = new Stack(ctx, env);
  const pages = new Pages(ctx);
  const tools = new Tools();
  const runner = new Runner(ctx, tools, stack, pages, opts.scenariosDir ?? SCENARIOS_DIR, env);
  tools.add(...stackTools(ctx, stack), ...pageTools(stack, pages), ...agentTools(ctx, stack), ...scenarioTools(runner));
  return { ctx, stack, pages, tools, runner };
}
