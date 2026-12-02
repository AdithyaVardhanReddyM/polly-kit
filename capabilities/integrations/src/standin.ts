// Stand-in for Composio: no key, no network. Two linked apps (`mail`, `notes`) with canned
// actions, and `calendar`, which is not linked: `connect` returns a local link and the app
// counts as linked `linkMs` later (2 s by default), as if the user had signed in.

import type { ProviderConfig } from "@polly-kit/capability-kit";
import { type ActionInfo, type AppInfo, type IntegrationsAdapter, IntegrationsError } from "./adapter.ts";

export interface StandinOptions {
  /** Pretend sign-in time after `connect`. */
  linkMs?: number;
}

type Run = (args: Record<string, unknown>) => unknown;
interface FakeAction extends ActionInfo { run: Run }

const NAMES: Record<string, string> = { mail: "Mail", notes: "Notes", calendar: "Calendar" };

export function createStandin(cfg: ProviderConfig, opts: StandinOptions = {}): IntegrationsAdapter {
  const linkMs = opts.linkMs ?? 2000;
  const linked = new Set(["mail", "notes"]);
  const linking = new Map<string, ReturnType<typeof setTimeout>>();
  const notes: { id: string; title: string; text: string }[] = [
    { id: "n1", title: "Groceries", text: "Oat milk, apples, rice." },
    { id: "n2", title: "Trip ideas", text: "Lakes in May; book trains early." },
  ];
  const messages = [
    { id: "m1", from: "team@example.com", subject: "Weekly notes", snippet: "Here is what moved this week." },
    { id: "m2", from: "billing@example.com", subject: "Your receipt", snippet: "Thanks for your order." },
  ];

  const act = (app: string, slug: string, description: string, hints: string[], input: Record<string, unknown>, run: Run): FakeAction => ({
    slug, app, description, hints, input: { type: "object", properties: input }, run,
  });
  const actions: FakeAction[] = [
    act("mail", "MAIL_LIST_MESSAGES", "List recent messages in the inbox.", ["readOnlyHint"], { limit: { type: "number" } }, (a) =>
      ({ messages: messages.slice(0, typeof a.limit === "number" ? a.limit : 10) })),
    act("mail", "MAIL_GET_MESSAGE", "Read one message by id.", ["readOnlyHint"], { id: { type: "string" } }, (a) => {
      const m = messages.find((x) => x.id === a.id);
      if (!m) throw new IntegrationsError("There is no message with that id.");
      return { ...m, body: `${m.snippet} (stand-in body)` };
    }),
    act("mail", "MAIL_CREATE_DRAFT", "Save a draft without sending it.", ["createHint"], { to: { type: "string" }, subject: { type: "string" }, body: { type: "string" } }, (a) =>
      ({ draftId: "d1", to: a.to, subject: a.subject })),
    act("mail", "MAIL_SEND_MESSAGE", "Send an email.", [], { to: { type: "string" }, subject: { type: "string" }, body: { type: "string" } }, (a) =>
      ({ sent: true, to: a.to, id: "m-sent-1" })),
    act("mail", "MAIL_DELETE_MESSAGE", "Delete a message.", ["destructiveHint"], { id: { type: "string" } }, (a) => ({ deleted: a.id })),
    act("notes", "NOTES_SEARCH", "Search notes by words.", ["readOnlyHint"], { query: { type: "string" } }, (a) => {
      const q = String(a.query ?? "").toLowerCase();
      return { notes: notes.filter((n) => `${n.title} ${n.text}`.toLowerCase().includes(q)) };
    }),
    act("notes", "NOTES_CREATE_NOTE", "Create a note.", ["createHint"], { title: { type: "string" }, text: { type: "string" } }, (a) => {
      const n = { id: `n${notes.length + 1}`, title: String(a.title ?? "Untitled"), text: String(a.text ?? "") };
      notes.push(n);
      return n;
    }),
    act("notes", "NOTES_UPDATE_NOTE", "Change a note's text.", ["updateHint"], { id: { type: "string" }, text: { type: "string" } }, (a) => {
      const n = notes.find((x) => x.id === a.id);
      if (!n) throw new IntegrationsError("There is no note with that id.");
      n.text = String(a.text ?? "");
      return n;
    }),
    act("notes", "NOTES_SHARE_NOTE", "Share a note with someone.", [], { id: { type: "string" }, with: { type: "string" } }, (a) => ({ shared: a.id, with: a.with })),
    act("calendar", "CALENDAR_LIST_EVENTS", "List upcoming events.", ["readOnlyHint"], {}, () =>
      ({ events: [{ id: "e1", title: "Planning", start: "2026-12-03T10:00:00Z" }] })),
    act("calendar", "CALENDAR_CREATE_EVENT", "Add an event.", ["createHint"], { title: { type: "string" }, start: { type: "string" } }, (a) =>
      ({ id: "e2", title: a.title, start: a.start })),
  ];

  const known = (app: string) => {
    if (!(app in NAMES)) throw new IntegrationsError(`There is no app called ${app}. Call app_list to see the apps.`);
  };
  const info = ({ run: _run, ...a }: FakeAction): ActionInfo => a;

  return {
    kind: "standin",
    userId: cfg.installId,
    dataDir: cfg.dataDir,
    async apps(): Promise<AppInfo[]> {
      return Object.entries(NAMES).map(([slug, name]) => ({ slug, name, linked: linked.has(slug) }));
    },
    async findActions(_u, app, query) {
      known(app);
      const words = query.toLowerCase().split(/\W+/).filter(Boolean);
      const mine = actions.filter((a) => a.app === app);
      const hits = mine.filter((a) => words.some((w) => `${a.slug} ${a.description}`.toLowerCase().includes(w)));
      return (hits.length ? hits : mine).map(info);
    },
    async action(_u, app, slug) {
      known(app);
      const a = actions.find((x) => x.app === app && x.slug === slug);
      return a && info(a);
    },
    async run(_u, app, slug, args) {
      known(app);
      if (!linked.has(app)) throw new IntegrationsError(`${NAMES[app]} is not linked yet.`);
      const a = actions.find((x) => x.app === app && x.slug === slug);
      if (!a) throw new IntegrationsError(`${NAMES[app]} has no action ${slug}. Call app_find_actions first.`);
      return a.run(args);
    },
    async connect(_u, app) {
      known(app);
      if (!linked.has(app) && !linking.has(app)) {
        const t = setTimeout(() => {
          linked.add(app);
          linking.delete(app);
        }, linkMs);
        t.unref?.();
        linking.set(app, t);
      }
      return { url: `https://connect.example.invalid/standin/${app}` };
    },
    async linked(_u, app) {
      known(app);
      return linked.has(app);
    },
  };
}
