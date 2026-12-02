// Browserbase: one cloud session per conversation, driven by playwright-core over CDP.
// Docs: https://docs.browserbase.com/welcome/quickstarts/playwright.md (checked 2026-12-02,
// @browserbasehq/sdk 2.30.0, playwright-core 1.65.2).

import Browserbase from "@browserbasehq/sdk";
import { chromium, type Browser, type Page } from "playwright-core";
import type { ProviderConfig } from "@polly-kit/capability-kit";
import type { BrowserAdapter } from "./adapter.ts";
import { PlaywrightBrowser, type Tab } from "./playwright-page.ts";

/** A CDP socket with no traffic closes after 10 min, so ping well inside that. */
export const HEARTBEAT_MS = 4 * 60_000;
/** Release a session nobody used for this long (sessions are billed per minute). */
export const IDLE_MS = 10 * 60_000;
/** Hard cap Browserbase enforces even if this process dies. */
const SESSION_TIMEOUT_S = 30 * 60;

interface Cloud {
  id: string;
  browser: Browser;
  last: number;
  timer: NodeJS.Timeout;
}

export class BrowserbaseBrowser extends PlaywrightBrowser {
  readonly provider = "browserbase";
  private bb: Browserbase;
  private clouds = new Map<string, Cloud>();

  constructor(private cfg: ProviderConfig) {
    super();
    this.bb = new Browserbase({ apiKey: cfg.keys.BROWSERBASE_API_KEY });
  }

  protected async openPage(cid: string): Promise<Page> {
    const session = await this.bb.sessions.create({
      keepAlive: false, // a dropped connection ends the session
      api_timeout: SESSION_TIMEOUT_S,
      userMetadata: { installId: this.cfg.installId },
    });
    let browser: Browser | undefined;
    try {
      browser = await chromium.connectOverCDP(session.connectUrl);
      // Reuse the default context and page: a new context loses the session's settings.
      const context = browser.contexts()[0] ?? (await browser.newContext());
      const page = context.pages()[0] ?? (await context.newPage());
      const timer = setInterval(() => void this.tick(cid), HEARTBEAT_MS);
      timer.unref();
      this.clouds.set(cid, { id: session.id, browser, last: Date.now(), timer });
      return page;
    } catch (e) {
      await browser?.close().catch(() => undefined);
      await this.releaseSession(session.id);
      throw e;
    }
  }

  protected override touch(cid: string): void {
    const c = this.clouds.get(cid);
    if (c) c.last = Date.now();
  }

  protected async release(cid: string, _tab: Tab): Promise<void> {
    const c = this.clouds.get(cid);
    if (!c) return;
    this.clouds.delete(cid);
    clearInterval(c.timer);
    await c.browser.close().catch(() => undefined);
    await this.releaseSession(c.id);
  }

  private async tick(cid: string) {
    const c = this.clouds.get(cid);
    const tab = this.tabs.get(cid);
    if (!c || !tab) return;
    if (Date.now() - c.last > IDLE_MS) return void (await this.close(cid));
    await tab.page.evaluate(() => undefined).catch(() => undefined);
  }

  private async releaseSession(id: string) {
    await this.bb.sessions.update(id, { status: "REQUEST_RELEASE" }).catch(() => undefined);
  }
}

export function createBrowserbase(cfg: ProviderConfig): BrowserAdapter {
  return new BrowserbaseBrowser(cfg);
}
