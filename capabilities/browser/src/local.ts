// Local Chrome through playwright-core: the installed Chrome (`channel: "chrome"`), one tab per
// conversation, one profile folder in the app's data dir so sign-ins persist between runs.
// Docs: https://playwright.dev/docs/browsers , https://playwright.dev/docs/api/class-browsertype
// (playwright-core 1.65.2, checked 2026-12-02).

import { join } from "node:path";
import { chromium, type BrowserContext, type Page } from "playwright-core";
import type { ProviderConfig } from "@polly-kit/capability-kit";
import type { BrowserAdapter } from "./adapter.ts";
import { PlaywrightBrowser, type Tab } from "./playwright-page.ts";

export class LocalBrowser extends PlaywrightBrowser {
  readonly provider = "local";
  private context?: Promise<BrowserContext>;
  readonly profileDir: string;

  constructor(cfg: ProviderConfig, private headless = process.env.APP_BROWSER_HEADLESS === "1") {
    super();
    this.profileDir = join(cfg.dataDir, "browser-profile");
  }

  protected async openPage(_cid: string): Promise<Page> {
    // A persistent context is how Playwright keeps a profile folder; it launches Chrome too.
    this.context ??= chromium.launchPersistentContext(this.profileDir, {
      channel: "chrome",
      headless: this.headless,
      viewport: { width: 1280, height: 800 },
    });
    try {
      return await (await this.context).newPage();
    } catch (e) {
      this.context = undefined;
      throw e;
    }
  }

  protected async release(_cid: string, tab: Tab): Promise<void> {
    await tab.page.close().catch(() => undefined);
    if (this.tabs.size === 0 && this.context) {
      const ctx = this.context;
      this.context = undefined;
      await (await ctx).close().catch(() => undefined);
    }
  }
}

export function createLocal(cfg: ProviderConfig): BrowserAdapter {
  return new LocalBrowser(cfg);
}
