// Shared logic for the real providers: one playwright-core Page per conversation.
// Snapshots use `page.ariaSnapshotJSON({ mode: "ai" })` (playwright-core 1.65), whose nodes
// carry Playwright refs; we renumber them e1..eN and act through the `aria-ref=` selector.

import type { Page } from "playwright-core";
import {
  BrowserError, MAX_NODES, SCREENSHOT_QUALITY, noPage, unknownRef,
  type BrowserAdapter, type FieldKind, type Focused, type PageInfo, type Screenshot, type ScrollDirection, type Snapshot, type SnapshotNode,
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

/** Runs in the page: whether the element is in a form, and the attributes that say what a field is for. */
function fieldFacts(el: Element): { inForm: boolean; hints: string } {
  const f = (el as HTMLInputElement).form ?? el.closest("form");
  const hints = ["name", "id", "autocomplete", "placeholder", "aria-label", "data-testid"].map((a) => el.getAttribute(a) ?? "").filter(Boolean).join(" ");
  return { inForm: !!f, hints: hints.slice(0, 300) };
}

/**
 * Runs in the page: the focused element, its label, and whether Enter there submits a form
 * (and which button that presses). The label never falls back to what was typed into a field.
 * No named inner functions: the runner may wrap those in a helper the page does not have.
 */
function focusFacts(): { name: string; kind: string; submits: boolean; submitLabel: string | null } | null {
  const el = document.activeElement as HTMLElement | null;
  if (!el || el === document.body) return null;
  const t = el.tagName;
  const type = (el.getAttribute("type") || "text").toLowerCase();
  const kind = t === "TEXTAREA" ? "textarea" : t === "SELECT" ? "select" : t === "INPUT" ? type : el.isContentEditable ? "text" : "";
  const editable = t === "TEXTAREA" || el.isContentEditable;
  const textInput = t === "INPUT" && !["submit", "button", "reset", "image", "checkbox", "radio", "file", "hidden", "range", "color"].includes(type);
  const form = (el as HTMLInputElement).form ?? el.closest("form");
  const inForm = !!form && (textInput || editable);
  const btn = inForm
    ? Array.from(form!.elements).find(
        (e) => (e.tagName === "BUTTON" && (e as HTMLButtonElement).type === "submit") || (e.tagName === "INPUT" && ["submit", "image"].includes((e.getAttribute("type") || "").toLowerCase())),
      )
    : undefined;
  const [name = "", submitName = ""] = [el, btn].map((e) => {
    if (!e) return "";
    const own = e.getAttribute("aria-label") || (e as HTMLInputElement).labels?.[0]?.textContent || "";
    if (own.trim()) return own;
    const et = (e.getAttribute("type") || "text").toLowerCase();
    if (e.tagName === "INPUT" && ["submit", "button", "reset", "image"].includes(et)) return (e as HTMLInputElement).value || e.getAttribute("alt") || "";
    if (e.tagName === "BUTTON" || e.tagName === "A" || e.getAttribute("role") === "button") return e.textContent || e.getAttribute("title") || "";
    return e.getAttribute("placeholder") || e.getAttribute("title") || "";
  });
  return {
    name: name.trim().slice(0, 200),
    kind,
    submits: inForm || editable,
    submitLabel: inForm ? submitName.trim().slice(0, 200) : null,
  };
}

const KINDS = new Set<FieldKind>(["text", "password", "email", "search", "number", "tel", "url", "checkbox", "radio", "select", "textarea"]);
function toKind(raw: string): FieldKind | undefined {
  if (!raw) return undefined;
  return KINDS.has(raw as FieldKind) ? (raw as FieldKind) : "text";
}

export abstract class PlaywrightBrowser implements BrowserAdapter {
  abstract readonly provider: string;
  protected tabs = new Map<string, Tab>();
  /** A tab being opened, so concurrent opens of one conversation share one page (and session). */
  private opening = new Map<string, Promise<Tab>>();

  /** A page for this conversation (new session or reused). */
  protected abstract openPage(cid: string): Promise<Page>;
  /** Free what openPage made. */
  protected abstract release(cid: string, tab: Tab): Promise<void>;
  /** Called on every call, so providers can track idle time. */
  protected touch(_cid: string): void {}

  async open(cid: string, url: string): Promise<PageInfo> {
    if (!/^https?:\/\//i.test(url) && !url.startsWith("data:")) throw new BrowserError(`Only http, https and data URLs open: ${url}`);
    const tab = await this.tabFor(cid);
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
    if (!hit.pw) return { ...hit.node };
    // Check the field live: the page may have changed since the snapshot.
    const kind = (await this.kindOf(tab.page, hit.pw)) ?? hit.node.kind;
    const facts = await tab.page
      .locator(`aria-ref=${hit.pw}`)
      .evaluate(fieldFacts, undefined, { timeout: 2_000 })
      .catch(() => undefined);
    // Unknown form membership counts as in a form, so an unlabeled button still asks.
    return { ...hit.node, kind, inForm: facts?.inForm ?? true, hints: facts?.hints ?? "" };
  }

  async focused(cid: string): Promise<Focused | undefined> {
    const tab = this.tab(cid);
    const got = await tab.page.evaluate(focusFacts);
    if (!got) return undefined;
    const out: Focused = { name: got.name, kind: toKind(got.kind), submits: got.submits };
    if (got.submitLabel !== null) out.submitLabel = got.submitLabel;
    return out;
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
    // A tab still opening is closed once it is there.
    await this.opening.get(cid)?.catch(() => undefined);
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

  /** The conversation's tab, opening it once even when several calls ask at the same time. */
  private tabFor(cid: string): Promise<Tab> {
    const have = this.tabs.get(cid);
    if (have) return Promise.resolve(have);
    let p = this.opening.get(cid);
    if (!p) {
      p = (async () => {
        const page = await this.openPage(cid);
        const tab: Tab = { page, refs: new Map(), info: { url: "about:blank", title: "" }, at: Date.now() };
        this.tabs.set(cid, tab);
        return tab;
      })();
      const mine = p;
      this.opening.set(cid, mine);
      void mine.then(
        () => this.opening.get(cid) === mine && this.opening.delete(cid),
        () => this.opening.get(cid) === mine && this.opening.delete(cid),
      );
    }
    return p;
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
