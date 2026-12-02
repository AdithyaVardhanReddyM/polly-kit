// page_open, page_close, do, state, screenshot.

import { z } from "zod";
import type { Stack } from "../stack/stack.ts";
import { defineTool, type ToolSpec } from "../tools.ts";
import { STEP_HELP, StepSchema, type Pages } from "./pages.ts";

export function pageTools(stack: Stack, pages: Pages): ToolSpec[] {
  return [
    defineTool(
      "page_open",
      "Open the app in headless Chrome (installed Chrome, fake camera and mic) with the server's token, wait for window.__app.ready; returns the page id, load time, state and console errors.",
      {
        route: z.string().optional().describe('Passed to window.__app.go after ready: "chat", "chat/<id>", "new".'),
        width: z.number().int().min(200).max(4000).optional().describe("Default 1280."),
        height: z.number().int().min(200).max(4000).optional().describe("Default 800."),
        name: z.string().optional(),
      },
      (args) => pages.open({ base: stack.web(), token: stack.pageToken(), ...args }),
    ),
    defineTool("page_close", "Close one page.", { id: z.string() }, async ({ id }) => {
      await pages.close(id);
      return { ok: true, closed: id, open: pages.ids() };
    }),
    defineTool(
      "do",
      `Real input on a page, in order; stops at the first failure and names it. Steps: ${STEP_HELP}. A click string is a Playwright selector (CSS, text=..., role=tab[name="Memory"]); {text} clicks the first element with that text.`,
      { page: z.string().optional().describe("Default: the newest page."), steps: z.array(StepSchema).min(1).max(100) },
      ({ page, steps }) => pages.do(page, steps),
    ),
    defineTool("state", "window.__app.state(): route, conversationId, items, approvals, panel.", { page: z.string().optional() }, async ({ page }) => ({ ok: true, ...(await pages.state(page)) })),
    defineTool(
      "screenshot",
      "PNG of the whole page, or of one element, in the run folder; returns its path.",
      { page: z.string().optional(), name: z.string().optional(), selector: z.string().optional().describe("Only this element.") },
      ({ page, name, selector }) => pages.screenshot(page, name, selector),
    ),
  ];
}
