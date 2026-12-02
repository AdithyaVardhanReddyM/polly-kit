// Shared logic for the real providers: one playwright-core Page per conversation.
// Snapshots use `page.ariaSnapshotJSON({ mode: "ai" })` (playwright-core 1.65), whose nodes
// carry Playwright refs; we renumber them e1..eN and act through the `aria-ref=` selector.

import type { Page } from "playwright-core";
import {
  BrowserError, MAX_NODES, SCREENSHOT_QUALITY, noPage, unknownRef,
  type BrowserAdapter, type FieldKind, type PageInfo, type Screenshot, type ScrollDirection, type Snapshot, type SnapshotNode,
} from "./adapter.ts";

const ACTION_TIMEOUT = 10_000;
const NAV_TIMEOUT = 30_000;
/** Roles that are layout only; their children move up a level. */
const SKIP_ROLES = new Set(["generic", "none", "presentation"]);
const FIELD_ROLES = new Set(["textbox", "searchbox", "combobox", "spinbutton", "checkbox", "radio", "listbox"]);
const MAX_FIELD_CHECKS = 60;

interface AriaNode {
  role?: string;
  name?: string;
  text?: string;
  ref?: string;
  url?: string;
  placeholder?: string;
  children?: (AriaNode | string)[];
}

export interface Tab {
  page: Page;
  /** Our ref -> Playwright's ref (absent for text fragments). */
  refs: Map<string, { pw?: string; node: SnapshotNode }>;
  shot?: Screenshot;
  info: PageInfo;
  at: number;
}

/** Runs in the page (serialized by Playwright, so it must not use anything from this module). */
function fieldKind(el: Element): string {
  const t = el.tagName;
  if (t === "TEXTAREA") return "textarea";
  if (t === "SELECT") return "select";
  if (t === "INPUT") return (el.getAttribute("type") || "text").toLowerCase();
  return (el as HTMLElement).isContentEditable ? "text" : "";
}

const KINDS = new Set<FieldKind>(["text", "password", "email", "search", "number", "tel", "url", "checkbox", "radio", "select", "textarea"]);
function toKind(raw: string): FieldKind | undefined {
  if (!raw) return undefined;
  return KINDS.has(raw as FieldKind) ? (raw as FieldKind) : "text";
}

export abstract class PlaywrightBrowser implements BrowserAdapter {
  abstract readonly provider: string;
  protected tabs = new Map<string, Tab>();

  /** A page for this conversation (new session or reused). */
  protected abstract openPage(cid: string): Promise<Page>;
  /** Free what openPage made. */
  protected abstract release(cid: string, tab: Tab): Promise<void>;
  /** Called on every call, so providers can track idle time. */
  protected touch(_cid: string): void {}

  async open(cid: string, url: string): Promise<PageInfo> {
    if (!/^https?:\/\//i.test(url) && !url.startsWith("data:")) throw new BrowserError(`Only http, https and data URLs open: ${url}`);
    let tab = this.tabs.get(cid);
    if (!tab) {
      const page = await this.openPage(cid);
      tab = { page, refs: new Map(), info: { url: "about:blank", title: "" }, at: Date.now() };
      this.tabs.set(cid, tab);
    }
    this.touch(cid);
    await tab.page.goto(url, { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT });
    tab.refs.clear();
    return this.settle(tab);
  }

  async snapshot(cid: string): Promise<Snapshot> {
    const tab = this.tab(cid);
    const raw = (await tab.page.ariaSnapshotJSON({ mode: "ai", timeout: ACTION_TIMEOUT })) as unknown;
    const roots = (Array.isArray(raw) ? raw : [raw]) as (AriaNode | string)[];
    tab.refs.clear();
    const nodes: SnapshotNode[] = [];
    let truncated = false;
    let checks = 0;
    const walk = async (list: (AriaNode | string)[], depth: number) => {
      for (const item of list) {
        if (nodes.length >= MAX_NODES) { truncated = true; return; }
        const n: AriaNode = typeof item === "string" ? { role: "text", text: item } : item;
        const role = n.role ?? "text";
        const name = (n.name ?? n.text ?? "").trim();
        if (SKIP_ROLES.has(role) && !name) {
          if (n.children) await walk(n.children, depth);
          continue;
        }
        const node: SnapshotNode = { ref: `e${nodes.length + 1}`, role, name: name || n.placeholder || "", depth };
        if (n.url) node.url = n.url;
        if (FIELD_ROLES.has(role) && n.ref && checks++ < MAX_FIELD_CHECKS) node.kind = await this.kindOf(tab.page, n.ref);
        tab.refs.set(node.ref, { pw: n.ref, node });
        nodes.push(node);
        if (n.children) await walk(n.children, depth + 1);
      }
    };
    await walk(roots, 0);
    tab.info = await this.info(tab.page);
    this.touch(cid);
    return { ...tab.info, nodes, truncated };
  }

  async describe(cid: string, ref: string): Promise<SnapshotNode | undefined> {
    const tab = this.tab(cid);
    const hit = tab.refs.get(ref);
    if (!hit) return undefined;
    // Check the field kind live: the page may have changed since the snapshot.
    const kind = hit.pw ? (await this.kindOf(tab.page, hit.pw)) ?? hit.node.kind : hit.node.kind;
    return { ...hit.node, kind };
  }

  async focused(cid: string) {
    const tab = this.tab(cid);
    const got = await tab.page.evaluate(() => {
      const el = document.activeElement as HTMLInputElement | null;
      if (!el || el === document.body) return null;
      const label = el.getAttribute("aria-label") || el.labels?.[0]?.textContent || el.value || el.textContent || "";
      const t = el.tagName;
      const kind = t === "TEXTAREA" ? "textarea" : t === "SELECT" ? "select" : t === "INPUT" ? (el.getAttribute("type") || "text").toLowerCase() : "";
      return { name: String(label).trim().slice(0, 200), kind };
    });
    return got ? { name: got.name, kind: toKind(got.kind) } : undefined;
  }

  async click(cid: string, ref: string): Promise<PageInfo> {
    const tab = this.tab(cid);
    await this.locate(tab, ref).click({ timeout: ACTION_TIMEOUT });
    this.touch(cid);
    return this.settle(tab);
  }

  async type(cid: string, ref: string, text: string): Promise<PageInfo> {
    const tab = this.tab(cid);
    await this.locate(tab, ref).fill(text, { timeout: ACTION_TIMEOUT });
    this.touch(cid);
    return this.settle(tab);
  }

  async press(cid: string, key: string): Promise<PageInfo> {
    const tab = this.tab(cid);
    await tab.page.keyboard.press(key);
    this.touch(cid);
    return this.settle(tab);
  }

  async scroll(cid: string, direction: ScrollDirection, pixels = 600): Promise<PageInfo> {
    const tab = this.tab(cid);
    await tab.page.mouse.wheel(0, direction === "down" ? pixels : -pixels);
    this.touch(cid);
    return this.settle(tab);
  }

  async back(cid: string): Promise<PageInfo> {
    const tab = this.tab(cid);
    await tab.page.goBack({ waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT });
    tab.refs.clear();
    this.touch(cid);
    return this.settle(tab);
  }

  async screenshot(cid: string): Promise<Screenshot> {
    const tab = this.tab(cid);
    const buf = await tab.page.screenshot({ type: "jpeg", quality: SCREENSHOT_QUALITY, timeout: ACTION_TIMEOUT });
    tab.shot = { mime: "image/jpeg", base64: buf.toString("base64") };
    tab.at = Date.now();
    this.touch(cid);
    return tab.shot;
  }

  view(cid: string) {
    const tab = this.tabs.get(cid);
    return tab && { ...tab.info, shot: tab.shot, at: tab.at };
  }

  async close(cid: string): Promise<void> {
    const tab = this.tabs.get(cid);
    if (!tab) return;
    this.tabs.delete(cid);
    await this.release(cid, tab);
  }

  async closeAll(): Promise<void> {
    await Promise.allSettled([...this.tabs.keys()].map((cid) => this.close(cid)));
  }

  protected tab(cid: string): Tab {
    return this.tabs.get(cid) ?? noPage();
  }

  private locate(tab: Tab, ref: string) {
    const hit = tab.refs.get(ref) ?? unknownRef(ref);
    if (!hit.pw) throw new BrowserError(`${ref} is plain text; pick an element with a role.`);
    return tab.page.locator(`aria-ref=${hit.pw}`);
  }

  private async kindOf(page: Page, pwRef: string): Promise<FieldKind | undefined> {
    try {
      const raw = await page.locator(`aria-ref=${pwRef}`).evaluate(fieldKind, undefined, { timeout: 2_000 });
      return toKind(raw);
    } catch {
      return undefined;
    }
  }

  /** After an action: short wait for a navigation it may have started, then read url and title. */
  private async settle(tab: Tab): Promise<PageInfo> {
    await tab.page.waitForLoadState("domcontentloaded", { timeout: 5_000 }).catch(() => undefined);
    tab.info = await this.info(tab.page);
    tab.at = Date.now();
    return tab.info;
  }

  private async info(page: Page): Promise<PageInfo> {
    return { url: page.url(), title: await page.title().catch(() => "") };
  }
}
