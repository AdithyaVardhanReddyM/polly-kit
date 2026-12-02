// Built-in pages served from memory, so the whole browser path runs with no key and no network.
// Pages: /search (search box), /form (email, password, Submit), /list (links and a Delete button),
// /long (more nodes than one snapshot holds), /checkout (card fields, Pay now), /chat (a message
// box that sends on Enter), /subscribe (a form whose only button has no label).
// Any other URL opens the stand-in home page.

import type { ProviderConfig } from "@polly-kit/capability-kit";
import {
  BrowserError, MAX_NODES, noPage, unknownRef,
  type BrowserAdapter, type FieldKind, type Focused, type PageInfo, type Screenshot, type ScrollDirection, type Snapshot, type SnapshotNode,
} from "./adapter.ts";
import { isEnter } from "./risk.ts";
import { STANDIN_JPEG } from "./standin-image.ts";

export const STANDIN_ORIGIN = "https://standin.test";

interface El {
  role: string;
  name: string;
  field?: { id: string; kind: FieldKind; hints?: string };
  url?: string; // links
  go?: (f: Fields) => string; // buttons
  submit?: boolean; // the button Enter presses in its form
  form?: string; // id of the form the element sits in
  enter?: (f: Fields) => string; // a field that sends on Enter by itself (a chat box)
  children?: El[];
}
type Fields = Record<string, string>;
interface Page { title: string; body: El[] }

const link = (name: string, path: string): El => ({ role: "link", name, url: STANDIN_ORIGIN + path });
const heading = (name: string): El => ({ role: "heading", name });
const text = (name: string): El => ({ role: "text", name });

function render(url: URL): Page {
  const p = url.pathname;
  if (p === "/search") return {
    title: "Search",
    body: [heading("Search"), { role: "textbox", name: "Search", form: "search", field: { id: "q", kind: "search" } },
      { role: "button", name: "Search", form: "search", submit: true, go: (v) => `/results?q=${encodeURIComponent(v.q ?? "")}` }],
  };
  if (p === "/results") {
    const q = url.searchParams.get("q") ?? "";
    return {
      title: `Results for ${q}`,
      body: [heading(`Results for "${q}"`), { role: "list", name: "", children: [1, 2, 3].map((n) => ({ role: "listitem", name: "", children: [link(`${q || "Result"} ${n}`, `/item/${n}`)] })) }],
    };
  }
  if (p === "/form") return {
    title: "Sign in",
    body: [heading("Sign in"),
      { role: "textbox", name: "Email", form: "signin", field: { id: "email", kind: "email" } },
      { role: "textbox", name: "Password", form: "signin", field: { id: "password", kind: "password" } },
      { role: "button", name: "Submit", form: "signin", submit: true, go: (v) => `/done?email=${encodeURIComponent(v.email ?? "")}` }],
  };
  if (p === "/checkout") return {
    title: "Checkout",
    body: [heading("Checkout"),
      { role: "textbox", name: "Name on card", form: "pay", field: { id: "name", kind: "text", hints: "name cc-name" } },
      { role: "textbox", name: "Number", form: "pay", field: { id: "card", kind: "text", hints: "cardnumber cc-number" } },
      { role: "button", name: "Pay now", form: "pay", submit: true, go: () => "/checkout/paid" }],
  };
  if (p === "/checkout/paid") return { title: "Paid", body: [heading("Paid"), text("The stand-in took no money.")] };
  if (p === "/chat") return {
    title: "Chat",
    body: [heading("Chat"),
      { role: "textbox", name: "Message", field: { id: "msg", kind: "textarea" }, enter: (v) => `/chat/sent?m=${encodeURIComponent(v.msg ?? "")}` },
      { role: "button", name: "Send", go: (v) => `/chat/sent?m=${encodeURIComponent(v.msg ?? "")}` }],
  };
  if (p === "/chat/sent") return { title: "Chat", body: [heading("Chat"), text(`Sent: ${url.searchParams.get("m") ?? ""}`)] };
  if (p === "/subscribe") return {
    title: "Newsletter",
    body: [heading("Newsletter"),
      { role: "textbox", name: "Email", form: "news", field: { id: "email", kind: "email" } },
      { role: "button", name: "", form: "news", submit: true, go: () => "/subscribe/done" }],
  };
  if (p === "/subscribe/done") return { title: "Newsletter", body: [heading("Newsletter"), text("Subscribed.")] };
  if (p === "/done") return { title: "Signed in", body: [heading("Signed in"), text(`Welcome, ${url.searchParams.get("email") || "guest"}.`)] };
  if (p === "/list") return {
    title: "Items",
    body: [heading("Items"), { role: "list", name: "", children: [1, 2, 3, 4, 5].map((n) => ({ role: "listitem", name: "", children: [link(`Item ${n}`, `/item/${n}`)] })) },
      { role: "button", name: "Delete list", go: () => "/list/deleted" }],
  };
  if (p === "/list/deleted") return { title: "Items", body: [heading("Items"), text("The list is empty.")] };
  if (p === "/long") return {
    title: "Long page",
    body: [heading("Long page"), { role: "list", name: "", children: Array.from({ length: 300 }, (_, i) => ({ role: "listitem", name: `Row ${i + 1}` })) }],
  };
  const item = /^\/item\/(\d+)$/.exec(p);
  if (item) return { title: `Item ${item[1]}`, body: [heading(`Item ${item[1]}`), text(`Details for item ${item[1]}.`), link("Back to list", "/list")] };
  const asked = url.origin === STANDIN_ORIGIN ? "" : ` You asked for ${url.href}; the stand-in opens no real site.`;
  return {
    title: "Stand-in browser",
    body: [heading("Stand-in browser"), text(`Built-in pages only.${asked}`), link("Search", "/search"), link("Sign-in form", "/form"), link("Item list", "/list"),
      link("Checkout", "/checkout"), link("Chat", "/chat"), link("Newsletter", "/subscribe")],
  };
}

interface Tab {
  history: string[];
  page: Page;
  fields: Fields;
  focus?: string; // field id
  refs: Map<string, El>;
  scrollY: number;
  shot?: Screenshot;
  at: number;
}

export class StandinBrowser implements BrowserAdapter {
  readonly provider = "standin";
  private tabs = new Map<string, Tab>();

  async open(cid: string, url: string): Promise<PageInfo> {
    const tab: Tab = { history: [], page: { title: "", body: [] }, fields: {}, refs: new Map(), scrollY: 0, at: Date.now() };
    this.tabs.set(cid, tab);
    return this.go(tab, url);
  }

  async snapshot(cid: string): Promise<Snapshot> {
    const tab = this.tab(cid);
    tab.refs.clear();
    const nodes: SnapshotNode[] = [];
    let truncated = false;
    const walk = (els: El[], depth: number) => {
      for (const el of els) {
        if (nodes.length >= MAX_NODES) { truncated = true; return; }
        const ref = `e${nodes.length + 1}`;
        tab.refs.set(ref, el);
        nodes.push(this.node(tab, el, ref, depth));
        if (el.children) walk(el.children, depth + 1);
      }
    };
    walk(tab.page.body, 0);
    return { ...this.info(tab), nodes, truncated };
  }

  async describe(cid: string, ref: string): Promise<SnapshotNode | undefined> {
    const tab = this.tab(cid);
    const el = tab.refs.get(ref);
    return el && { ...this.node(tab, el, ref, 0), inForm: !!el.form, hints: el.field?.hints ?? "" };
  }

  async focused(cid: string): Promise<Focused | undefined> {
    const tab = this.tab(cid);
    const el = this.focusedEl(tab);
    if (!el) return undefined;
    const out: Focused = { name: el.name, kind: el.field?.kind };
    if (el.form) {
      const submit = this.find(tab.page.body, (e) => !!e.submit && e.form === el.form);
      out.submits = true;
      out.submitLabel = submit?.name ?? "";
    } else if (el.field?.kind === "textarea" || el.enter) {
      out.submits = true;
    }
    return out;
  }

  async click(cid: string, ref: string): Promise<PageInfo> {
    const tab = this.tab(cid);
    const el = tab.refs.get(ref) ?? unknownRef(ref);
    if (el.field) {
      tab.focus = el.field.id;
      return this.info(tab);
    }
    if (el.url) return this.go(tab, el.url);
    if (el.go) return this.go(tab, STANDIN_ORIGIN + el.go(tab.fields));
    return this.info(tab);
  }

  async type(cid: string, ref: string, value: string): Promise<PageInfo> {
    const tab = this.tab(cid);
    const el = tab.refs.get(ref) ?? unknownRef(ref);
    if (!el.field) throw new BrowserError(`${ref} is a ${el.role}, not a text field.`);
    tab.fields[el.field.id] = value;
    tab.focus = el.field.id;
    return this.info(tab);
  }

  async press(cid: string, key: string): Promise<PageInfo> {
    const tab = this.tab(cid);
    const el = isEnter(key) ? this.focusedEl(tab) : undefined;
    if (el?.enter) return this.go(tab, STANDIN_ORIGIN + el.enter(tab.fields));
    if (el?.form) {
      const submit = this.find(tab.page.body, (e) => !!e.submit && e.form === el.form);
      if (submit?.go) return this.go(tab, STANDIN_ORIGIN + submit.go(tab.fields));
    }
    return this.info(tab);
  }

  async scroll(cid: string, direction: ScrollDirection, pixels = 600): Promise<PageInfo> {
    const tab = this.tab(cid);
    tab.scrollY = Math.max(0, tab.scrollY + (direction === "down" ? pixels : -pixels));
    return this.info(tab);
  }

  async back(cid: string): Promise<PageInfo> {
    const tab = this.tab(cid);
    if (tab.history.length > 1) {
      tab.history.pop();
      this.load(tab, tab.history[tab.history.length - 1]!);
    }
    return this.info(tab);
  }

  async screenshot(cid: string): Promise<Screenshot> {
    const tab = this.tab(cid);
    tab.shot = { mime: "image/jpeg", base64: STANDIN_JPEG };
    tab.at = Date.now();
    return tab.shot;
  }

  view(cid: string) {
    const tab = this.tabs.get(cid);
    return tab && { ...this.info(tab), shot: tab.shot, at: tab.at };
  }

  async close(cid: string): Promise<void> {
    this.tabs.delete(cid);
  }

  async closeAll(): Promise<void> {
    this.tabs.clear();
  }

  private tab(cid: string): Tab {
    return this.tabs.get(cid) ?? noPage();
  }

  private go(tab: Tab, href: string): PageInfo {
    let url: URL;
    try { url = new URL(href); } catch { throw new BrowserError(`Not a URL: ${href}`); }
    tab.history.push(url.href);
    this.load(tab, url.href);
    return this.info(tab);
  }

  private load(tab: Tab, href: string) {
    tab.page = render(new URL(href));
    tab.fields = {};
    tab.focus = undefined;
    tab.refs.clear();
    tab.scrollY = 0;
    tab.at = Date.now();
  }

  private info(tab: Tab): PageInfo {
    return { url: tab.history[tab.history.length - 1] ?? "about:blank", title: tab.page.title };
  }

  private node(tab: Tab, el: El, ref: string, depth: number): SnapshotNode {
    const n: SnapshotNode = { ref, role: el.role, name: el.name, depth };
    if (el.field) { n.kind = el.field.kind; n.value = tab.fields[el.field.id] ?? ""; }
    if (el.url) n.url = el.url;
    return n;
  }

  private focusedEl(tab: Tab): El | undefined {
    return tab.focus ? this.find(tab.page.body, (e) => e.field?.id === tab.focus) : undefined;
  }

  private find(els: El[], pred: (e: El) => boolean): El | undefined {
    for (const e of els) {
      if (pred(e)) return e;
      const hit = e.children && this.find(e.children, pred);
      if (hit) return hit;
    }
    return undefined;
  }
}

export function createStandin(_cfg?: ProviderConfig): BrowserAdapter {
  return new StandinBrowser();
}
