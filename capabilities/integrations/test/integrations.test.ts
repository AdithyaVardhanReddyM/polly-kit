import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AskCard, ToolContext, ToolDef } from "@polly-kit/capability-kit";
import { pickProvider } from "@polly-kit/capability-kit";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../capability.ts";
import type { IntegrationsAdapter } from "../src/adapter.ts";
import { classify } from "../src/classify.ts";
import { type ClientLike, createComposio } from "../src/composio.ts";
import { GrantStore } from "../src/grants.ts";
import { createStandin } from "../src/standin.ts";
import { accessFor, integrationTools } from "../src/tools.ts";

let dir: string;
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), "pk-int-"))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A context whose `ask` records the card and answers with `reply(card)`. */
function ctx(reply: (card: AskCard) => boolean | Promise<boolean>, conversationId = "c1") {
  const cards: AskCard[] = [];
  const c: ToolContext = { conversationId, signal: new AbortController().signal, ask: async (card) => (cards.push(card), reply(card)) };
  return { c, cards };
}
function tools(a: IntegrationsAdapter) {
  const all = integrationTools(a);
  const get = (n: string) => all.find((t) => t.name === n) as ToolDef;
  return { run: (input: unknown, c: ToolContext) => get("app_run").run(get("app_run").input.parse(input), c), get };
}

describe("classify", () => {
  const table: [string, string, string[], string][] = [
    ["mail", "MAIL_LIST_MESSAGES", ["readOnlyHint"], "read"],
    ["mail", "MAIL_FETCH_EMAILS", [], "read"],
    ["mail", "MAIL_CREATE_DRAFT", ["createHint"], "write"],
    ["notes", "NOTES_UPDATE_NOTE", [], "write"],
    ["mail", "MAIL_SEND_MESSAGE", [], "ask"],
    ["mail", "MAIL_SEND_MESSAGE", ["createHint"], "ask"],
    ["mail", "MAIL_DELETE_MESSAGE", ["readOnlyHint"], "ask"],
    ["mail", "MAIL_MODIFY_THREAD", ["destructiveHint"], "ask"],
    ["gmail", "GMAIL_LIST_SEND_AS", ["readOnlyHint"], "read"],
    ["slack", "SLACK_POST_MESSAGE", [], "ask"],
    ["shop", "SHOP_CREATE_ORDER", ["createHint"], "ask"],
    ["bank", "BANK_TRANSFER_FUNDS", [], "ask"],
    ["notes", "NOTES_SHARING_SETTINGS", [], "ask"],
    ["notes", "NOTES_FROBNICATE", [], "ask"],
    ["notes", "", [], "ask"],
    ["github", "githubListRepos", [], "read"],
    ["calendar", "CALENDAR_BOOK_ROOM", [], "ask"],
    // who can see or reach something
    ["github", "GITHUB_ADD_A_REPOSITORY_COLLABORATOR", [], "ask"],
    ["github", "GITHUB_ADD_A_REPOSITORY_COLLABORATOR", ["createHint"], "ask"],
    ["github", "GITHUB_UPDATE_A_REPOSITORY", ["updateHint"], "ask"],
    ["github", "GITHUB_CREATE_AN_ISSUE_COMMENT", ["createHint"], "ask"],
    ["github", "GITHUB_CREATE_AN_ISSUE", ["createHint"], "write"],
    ["github", "GITHUB_LIST_REPOSITORY_COLLABORATORS", [], "read"],
    ["github", "GITHUB_LIST_ISSUE_COMMENTS", ["readOnlyHint"], "read"],
    ["github", "GITHUB_REPOSITORY_COLLABORATORS", ["readOnlyHint"], "read"],
    ["slack", "SLACK_INVITE_USERS_TO_A_CHANNEL", [], "ask"],
    ["notion", "NOTION_CREATE_COMMENT", [], "ask"],
    ["notion", "NOTION_COMMENT_ON_PAGE", [], "ask"],
    ["googledrive", "GOOGLEDRIVE_ADD_FILE_SHARING_PREFERENCE", [], "ask"],
    ["googledrive", "GOOGLEDRIVE_UPDATE_PERMISSIONS", [], "ask"],
    ["linkedin", "LINKEDIN_CREATE_LINKED_IN_POST", ["createHint"], "ask"],
    ["twitter", "TWITTER_CREATION_OF_A_POST", [], "ask"],
    ["slack", "SLACK_ADD_MEMBER_TO_GROUP", [], "ask"],
    ["github", "GITHUB_SET_REPOSITORY_VISIBILITY", [], "ask"],
    ["notes", "NOTES_GRANT_ACCESS", [], "ask"],
    ["googlecalendar", "GOOGLECALENDAR_CREATE_EVENT", ["createHint"], "write"],
  ];
  it.each(table)("%s %s %j -> %s", (app, action, hints, want) => expect(classify(app, action, hints)).toBe(want));

  it("asks when the call's arguments invite people or change who can see something", () => {
    const create = (args: unknown) => classify("googlecalendar", "GOOGLECALENDAR_CREATE_EVENT", ["createHint"], args);
    expect(create({ summary: "Lunch", start_datetime: "2026-12-03T12:00" })).toBe("write");
    expect(create({ summary: "Lunch", attendees: ["sam@example.com"] })).toBe("ask");
    expect(create({ summary: "Lunch", attendees: [] })).toBe("write");
    expect(create({ event: { send_updates: "all" } })).toBe("ask");
    expect(classify("notes", "NOTES_UPDATE_NOTE", [], { title: "x", visibility: "public" })).toBe("ask");
    expect(classify("notes", "NOTES_UPDATE_NOTE", [], { title: "x", is_private: false })).toBe("ask");
    // A read stays a read whatever its filters say.
    expect(classify("github", "GITHUB_LIST_REPOS", [], { visibility: "public" })).toBe("read");
  });
});

describe("grants", () => {
  it("are read fresh from the file on every call", () => {
    const g = new GrantStore(dir);
    expect(g.allows("c1", "mail", "read")).toBeUndefined();
    g.add("mail", "write", "always");
    expect(g.allows("c1", "mail", "read")?.level).toBe("write");
    expect(g.allows("c1", "mail", "ask")).toBeUndefined();
    writeFileSync(g.path, JSON.stringify({ version: 1, grants: [] })); // edited by hand
    expect(g.allows("c1", "mail", "read")).toBeUndefined();
  });

  it("asks once, saves 'always', then runs without asking; revoke brings the card back", async () => {
    const a = createStandin({ keys: {}, dataDir: dir, installId: "i1" });
    const t = tools(a);
    const acc = accessFor(a);
    const first = ctx((card) => acc.choose((card.data as { nonce: string }).nonce, "always") && true);
    const out = await t.run({ app: "notes", action: "NOTES_SEARCH", args: { query: "trip" } }, first.c);
    expect(first.cards.map((c) => c.kind)).toEqual(["integrations.run"]);
    expect(out.text).toMatch(/^<data source="integrations:notes">/);
    expect(out.text).toContain("Trip ideas");

    const again = ctx(() => false, "c2");
    await t.run({ app: "notes", action: "NOTES_SEARCH", args: { query: "milk" } }, again.c);
    expect(again.cards).toHaveLength(0);

    const [grant] = acc.grants.list();
    expect(acc.grants.remove(grant!.id)).toBe(true);
    const third = ctx(() => true);
    await t.run({ app: "notes", action: "NOTES_SEARCH", args: { query: "milk" } }, third.c);
    expect(third.cards).toHaveLength(1);
  });

  it("a conversation grant counts only in that conversation; a read grant does not cover writes", async () => {
    const a = createStandin({ keys: {}, dataDir: dir, installId: "i1" });
    const t = tools(a);
    accessFor(a).grants.add("notes", "read", "conversation", "c1");
    const same = ctx(() => true);
    await t.run({ app: "notes", action: "NOTES_SEARCH", args: { query: "a" } }, same.c);
    expect(same.cards).toHaveLength(0);
    const other = ctx(() => true, "c2");
    await t.run({ app: "notes", action: "NOTES_SEARCH", args: { query: "a" } }, other.c);
    expect(other.cards).toHaveLength(1);
    const write = ctx(() => true);
    await t.run({ app: "notes", action: "NOTES_CREATE_NOTE", args: { title: "x" } }, write.c);
    expect(write.cards).toHaveLength(1);
  });

  it("send, delete and money actions ask every time and never save a grant", async () => {
    const a = createStandin({ keys: {}, dataDir: dir, installId: "i1" });
    const t = tools(a);
    const acc = accessFor(a);
    acc.grants.add("mail", "write", "always");
    for (let i = 0; i < 2; i++) {
      const x = ctx((card) => {
        const d = card.data as { nonce: string; choices: string[] };
        expect(d.choices).toEqual(["once"]);
        expect(acc.choose(d.nonce, "always")).toBe(false);
        return true;
      });
      await t.run({ app: "mail", action: "MAIL_SEND_MESSAGE", args: { to: "a@example.com" } }, x.c);
      expect(x.cards).toHaveLength(1);
    }
    expect(acc.grants.list()).toHaveLength(1);
  });

  it("a write grant does not cover a call whose arguments share or invite", async () => {
    const a = createStandin({ keys: {}, dataDir: dir, installId: "i1" });
    const t = tools(a);
    accessFor(a).grants.add("notes", "write", "always");
    const quiet = ctx(() => true);
    await t.run({ app: "notes", action: "NOTES_UPDATE_NOTE", args: { id: "n1", text: "x" } }, quiet.c);
    expect(quiet.cards).toHaveLength(0);
    const asked = ctx(() => false);
    await expect(t.run({ app: "notes", action: "NOTES_UPDATE_NOTE", args: { id: "n1", text: "x", visibility: "public" } }, asked.c)).rejects.toThrow(/said no/);
    expect(asked.cards).toHaveLength(1);
    expect((asked.cards[0]!.data as { class: string }).class).toBe("ask");
  });

  it("a no is final for a minute", async () => {
    const a = createStandin({ keys: {}, dataDir: dir, installId: "i1" });
    const t = tools(a);
    await expect(t.run({ app: "mail", action: "MAIL_DELETE_MESSAGE", args: { id: "m1" } }, ctx(() => false).c)).rejects.toThrow("The user said no");
    const x = ctx(() => true);
    await expect(t.run({ app: "mail", action: "MAIL_DELETE_MESSAGE", args: { id: "m1" } }, x.c)).rejects.toThrow("less than a minute ago");
    expect(x.cards).toHaveLength(0);
  });
});

describe("connect", () => {
  it("an unlinked app shows the connect card, waits for the link, then asks to run", async () => {
    const a = createStandin({ keys: {}, dataDir: dir, installId: "i1" }, { linkMs: 50 });
    expect(await a.linked("i1", "calendar")).toBe(false);
    const t = tools(a);
    const x = ctx(() => true);
    const out = await t.run({ app: "calendar", action: "CALENDAR_LIST_EVENTS" }, x.c);
    expect(x.cards.map((c) => c.kind)).toEqual(["integrations.connect", "integrations.run"]);
    expect((x.cards[0]!.data as { url: string }).url).toMatch(/^https:\/\//);
    expect(out.text).toContain("Planning");
    expect(await a.linked("i1", "calendar")).toBe(true);
  });

  it("not linking ends the call in words", async () => {
    const a = createStandin({ keys: {}, dataDir: dir, installId: "i1" }, { linkMs: 50 });
    await expect(tools(a).run({ app: "calendar", action: "CALENDAR_LIST_EVENTS" }, ctx(() => false).c)).rejects.toThrow("The user did not link Calendar.");
  });
});

describe("key guard", () => {
  const SECRET = "ak_test_do_not_leak_123";

  function fakeClient(fail = false): ClientLike {
    const boom = () => Promise.reject(new Error(`401 for x-api-key ${SECRET} at https://backend.composio.dev`));
    const session = {
      mcp: { url: "https://backend.composio.dev/tool_router/s1/mcp", headers: { "x-api-key": SECRET } },
      toolkits: async () => (fail ? boom() : { items: [{ slug: "gmail", name: "Gmail", isNoAuth: false, connection: { isActive: true } }] }),
      search: async () => (fail ? boom() : { toolSchemas: { GMAIL_FETCH_EMAILS: { toolSlug: "GMAIL_FETCH_EMAILS", toolkit: "gmail", description: "Fetch" } } }),
      execute: async () => (fail ? boom() : { data: { ok: true }, error: null, resultType: "completed" as const }),
      authorize: async () => (fail ? boom() : { redirectUrl: "https://connect.composio.dev/link/abc" }),
    };
    return {
      create: async () => session,
      tools: { getRawComposioToolBySlug: async (slug) => ({ slug, tags: ["readOnlyHint"], toolkit: { slug: "gmail" } }) },
    };
  }

  it("runs on the stand-in under test, with the key kept out of the harness", async () => {
    expect(process.env.APP_STANDINS).toBe("all");
    expect(manifest.secrets).toContain("COMPOSIO_API_KEY");
    expect(manifest.harnessMcp).toBeUndefined();
    const p = await pickProvider(manifest, { dataDir: dir, installId: "i1" }, () => SECRET);
    expect(p.provider).toBe("standin");
  });

  it("never passes the key, the MCP headers or SDK error text to the agent", async () => {
    const ok = createComposio({ keys: { COMPOSIO_API_KEY: SECRET }, dataDir: dir, installId: "i1" }, async () => fakeClient());
    accessFor(ok).grants.add("gmail", "read", "always");
    const t = tools(ok);
    const texts: string[] = [];
    texts.push((await t.get("app_list").run({}, ctx(() => true).c)).text);
    texts.push((await t.get("app_find_actions").run({ app: "gmail", query: "mail" }, ctx(() => true).c)).text);
    texts.push((await t.run({ app: "gmail", action: "GMAIL_FETCH_EMAILS" }, ctx(() => true).c)).text);
    for (const s of texts) expect(s).not.toContain(SECRET);

    const bad = createComposio({ keys: { COMPOSIO_API_KEY: SECRET }, dataDir: dir, installId: "i1" }, async () => fakeClient(true));
    const errs: string[] = [];
    for (const f of [() => bad.apps("i1"), () => bad.findActions("i1", "gmail", "x"), () => bad.run("i1", "gmail", "GMAIL_FETCH_EMAILS", {}), () => bad.connect("i1", "gmail")]) {
      await f().then(() => errs.push("no error"), (e: Error) => errs.push(e.message));
    }
    expect(errs).toHaveLength(4);
    for (const m of errs) {
      expect(m).not.toContain(SECRET);
      expect(m).not.toMatch(/401|composio\.dev/);
    }
    expect(readFileSync(accessFor(ok).grants.path, "utf8")).not.toContain(SECRET);
  });
});
