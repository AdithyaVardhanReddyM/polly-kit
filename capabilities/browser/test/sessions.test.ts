// One page (and on Browserbase one cloud session) per conversation, even under concurrent opens,
// and a deleted conversation closes its tab. Runs on a fake Playwright page: no browser starts.
import type { Page } from "playwright-core";
import { describe, expect, it } from "vitest";
import cap from "../capability.ts";
import { PlaywrightBrowser, type Tab } from "../src/playwright-page.ts";
import { STANDIN_ORIGIN, StandinBrowser } from "../src/standin.ts";

function fakePage(): Page {
  let url = "about:blank";
  return {
    goto: async (u: string) => void (url = u),
    waitForLoadState: async () => undefined,
    url: () => url,
    title: async () => "Fake",
  } as unknown as Page;
}

class FakeBrowser extends PlaywrightBrowser {
  readonly provider = "fake";
  opened = 0;
  released = 0;
  protected async openPage(): Promise<Page> {
    this.opened++;
    await new Promise((r) => setTimeout(r, 20));
    return fakePage();
  }
  protected async release(_cid: string, _tab: Tab): Promise<void> {
    this.released++;
  }
}

describe("browser sessions", () => {
  it("concurrent opens of one conversation share one session", async () => {
    const b = new FakeBrowser();
    await Promise.all([b.open("c1", "https://a.test/"), b.open("c1", "https://b.test/"), b.open("c2", "https://c.test/")]);
    expect(b.opened).toBe(2);
    await b.open("c1", "https://d.test/");
    expect(b.opened).toBe(2);
    await b.closeAll();
    expect(b.released).toBe(2);
  });

  it("a close during an open still releases the session", async () => {
    const b = new FakeBrowser();
    const opening = b.open("c1", "https://a.test/");
    await b.close("c1");
    await opening;
    expect(b.released).toBe(1);
    expect(b.view("c1")).toBeUndefined();
  });

  it("closes a conversation's tab when the conversation is deleted", async () => {
    const b = new StandinBrowser();
    await b.open("c1", `${STANDIN_ORIGIN}/list`);
    let removed: ((id: string) => void) | undefined;
    const noop = async () => {};
    cap.routes!({ get: () => {}, post: () => {}, ws: () => {} }, b, {
      sendToAgent: noop, status: async () => "", waiting: async () => [], answer: noop, cancel: noop,
      onConversationRemoved: (cb) => ((removed = cb), () => {}),
    });
    expect(b.view("c1")).toBeDefined();
    removed!("c1");
    await new Promise((r) => setTimeout(r, 10));
    expect(b.view("c1")).toBeUndefined();
  });
});
