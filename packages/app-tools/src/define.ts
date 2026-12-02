import type { ToolDef } from "@polly-kit/capability-kit";
import type { z } from "zod";

/**
 * A tool as the app registers it. `external` is a local addition to the contract's `ToolDef`:
 * when set, the tool's text came from outside (a page, a call, a sandbox) and is wrapped with
 * `asData(external, text)` before the agent sees it.
 */
export type AppTool<I extends z.ZodType = z.ZodType> = ToolDef<I> & { external?: string };

export function defineTool<I extends z.ZodType>(t: AppTool<I>): AppTool<I> {
  return t;
}
