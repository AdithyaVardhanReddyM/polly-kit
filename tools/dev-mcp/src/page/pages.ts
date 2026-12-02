// Headless Chrome pages on the Vite dev server: installed Chrome (`channel: "chrome"`), never a
// download, with Chrome's own fake camera and mic. Each page waits for `window.__app.ready`.

import { join } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import { z } from "zod";
import type { Context, LogLevel } from "../context.ts";
import { DevError, errorWords } from "../run.ts";

export const CHROME_ARGS = ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"];

export type AppState = { route: string; conversationId: string | null; items: number; approvals: number; panel: string };

type Entry = { id: string; name: string; page: Page; openedAt: number; errors: string[]; shots: number };

const CONSOLE_LEVEL: Record<string, LogLevel> = { error: "error", warning: "warn", debug: "debug" };

// ---- do steps --------------------------------------------------------------------------------

export const StepSchema = z.union([
  z.object({ click: z.union([z.string().min(1), z.object({ text: z.string().min(1) }).strict()]) }).strict(),
  z.object({ type: z.object({ selector: z.string().min(1), text: z.string() }).strict() }).strict(),
  z.object({ key: z.string().min(1) }).strict(),
  z.object({ wait: z.union([z.number().int().min(0).max(120_000), z.string().min(1)]) }).strict(),
]);
export type DoStep = z.infer<typeof StepSchema>;
export const STEP_HELP = '{click: "<selector>" | {text}} | {type: {selector, text}} | {key: "Enter"} | {wait: ms | "<selector>"}';

const stepKind = (s: DoStep) => Object.keys(s)[0]!;
const STEP_TIMEOUT = 10_000;

async function runStep(page: Page, s: DoStep): Promise<void> {
  if ("click" in s) {
    const target = typeof s.click === "string" ? page.locator(s.click) : page.getByText(s.click.text);
    await target.first().click({ timeout: STEP_TIMEOUT });
  } else if ("type" in s) {
    await page.locator(s.type.selector).first().click({ timeout: STEP_TIMEOUT });
    await page.keyboard.type(s.type.text);
  } else if ("key" in s) {
    await page.keyboard.press(s.key);
  } else if (typeof s.wait === "number") {
    await page.waitForTimeout(s.wait);
  } else {
    await page.locator(s.wait).first().waitFor({ state: "visible", timeout: STEP_TIMEOUT });
  }
}

/** Playwright's errors carry a call log after the first line; the first line is the words. */
const firstLine = (e: unknown) => errorWords(e).split("\n")[0]!;

export class Pages {
  private pages = new Map<string, Entry>();
  private browser: Browser | null = null;
  private next = 1;

  constructor(private ctx: Context) {
    ctx.onShutdown(() => this.closeAll());
  }

  get(id?: string): Entry {
    if (id) {
      const p = this.pages.get(id);
      if (!p) throw new DevError(`No page "${id}". Open pages: ${[...this.pages.keys()].join(", ") || "none (call page_open)"}.`);
      return p;
    }
    const last = [...this.pages.values()].at(-1);
    if (!last) throw new DevError("No page is open. Call page_open first.");
    return last;
  }

  ids(): string[] {
    return [...this.pages.keys()];
  }

  private async chrome(): Promise<Browser> {
    if (this.browser?.isConnected()) return this.browser;
    try {
      this.browser = await chromium.launch({ channel: "chrome", headless: true, args: CHROME_ARGS });
    } catch (e) {
      throw new DevError(`Could not start Google Chrome (channel "chrome"): ${firstLine(e)}. Install Chrome; app-dev never downloads a browser.`);
    }
    return this.browser;
  }

  async open(opts: { base: string; token: string | null; route?: string; width?: number; height?: number; name?: string }) {
    const browser = await this.chrome();
    const id = `p${this.next++}`;
    const name = opts.name?.trim() || id;
    const context = await browser.newContext({ viewport: { width: opts.width ?? 1280, height: opts.height ?? 800 } });
    const page = await context.newPage();
    const entry: Entry = { id, name, page, openedAt: Date.now(), errors: [], shots: 0 };
    const source = `page:${id}`;
    page.on("console", (m) => {
      const level = CONSOLE_LEVEL[m.type()] ?? "info";
      if (level === "error") entry.errors.push(m.text());
      this.ctx.log.add(source, m.text(), level);
    });
    page.on("pageerror", (e) => {
      entry.errors.push(`pageerror: ${firstLine(e)}`);
      this.ctx.log.add(source, `pageerror: ${firstLine(e)}`, "error");
    });
    page.on("response", (r) => {
      if (r.status() >= 400) this.ctx.log.add(source, `HTTP ${r.status()} ${r.request().method()} ${r.url()}`, "warn");
    });
    this.pages.set(id, entry);
    const url = new URL("/", opts.base);
    if (opts.token) url.searchParams.set("token", opts.token);
    const t0 = Date.now();
    try {
      await page.goto(url.toString(), { waitUntil: "domcontentloaded", timeout: 30_000 });
      await page.waitForFunction(() => (window as unknown as { __app?: { ready?: boolean } }).__app?.ready === true, null, { timeout: 30_000 });
    } catch (e) {
      const words = /Timeout/.test(errorWords(e)) ? "window.__app.ready did not turn true in 30 s (is this a dev build, and did the app start?)" : firstLine(e);
      await this.close(id).catch(() => undefined);
      throw new DevError(`page_open failed: ${words}. Console errors: ${entry.errors.slice(0, 5).join(" | ") || "none"}`);
    }
    if (opts.route) await page.evaluate((r) => (window as unknown as { __app: { go(r: string): void } }).__app.go(r), opts.route);
    return { ok: true, id, name, loadMs: Date.now() - t0, state: await this.state(id), consoleErrors: entry.errors.slice(0, 20) };
  }

  async state(id?: string): Promise<AppState> {
    const p = this.get(id);
    const s = await p.page.evaluate(() => (window as unknown as { __app?: { state(): unknown } }).__app?.state() ?? null);
    if (!s) throw new DevError("window.__app is missing on this page (not a dev build?).");
    return s as AppState;
  }

  /** Runs steps in order; stops at the first failure and names it. */
  async do(id: string | undefined, steps: DoStep[]) {
    const p = this.get(id);
    for (const [i, s] of steps.entries()) {
      try {
        await runStep(p.page, s);
      } catch (e) {
        return { ok: false, error: `step ${i + 1} (${stepKind(s)}) failed: ${firstLine(e)}`, ran: i, page: p.id };
      }
    }
    return { ok: true, ran: steps.length, page: p.id, state: await this.state(p.id).catch(() => null) };
  }

  async screenshot(id: string | undefined, name?: string, selector?: string) {
    const p = this.get(id);
    const file = join(this.ctx.run().shots, `${p.id}-${(name ?? `shot${++p.shots}`).replace(/[^A-Za-z0-9_.-]/g, "_")}.png`);
    try {
      if (selector) await p.page.locator(selector).first().screenshot({ path: file, timeout: STEP_TIMEOUT });
      else await p.page.screenshot({ path: file, fullPage: true });
    } catch (e) {
      throw new DevError(`screenshot failed: ${firstLine(e)}`);
    }
    return { ok: true, page: p.id, path: file, note: "Read the image before saying how it looks." };
  }

  async close(id: string): Promise<void> {
    const p = this.get(id);
    this.pages.delete(id);
    await p.page.context().close().catch(() => undefined);
  }

  async closeAll(): Promise<void> {
    for (const id of this.ids()) await this.close(id);
    await this.browser?.close().catch(() => undefined);
    this.browser = null;
  }
}
