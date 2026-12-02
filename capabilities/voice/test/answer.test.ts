import type { WaitingApproval } from "@polly-kit/capability-kit";
import { describe, expect, it } from "vitest";
import type { ConnectOptions, VoiceAdapter, VoiceBridge } from "../src/adapter.ts";
import { NOT_WAITING, ON_SCREEN, runVoiceLive, voiceMayAnswer } from "../src/session.ts";
import { FakeSocket, until } from "./helpers.ts";

const w = (id: string, title: string, card?: string, data?: unknown): WaitingApproval => ({
  id,
  source: card ? "app" : "harness",
  title,
  ...(card ? { card } : {}),
  ...(data !== undefined ? { data } : {}),
  options: ["allow", "deny"],
});

const WAITING: WaitingApproval[] = [
  w("apr-1", "Allow sandbox_run?", "tool.sandbox_run"),
  w("apr-2", "Call Corner Bistro?", "phone.call"),
  w("apr-3", 'Click button "Pay now"?', "browser.action"),
  w("apr-4", "Allow GMAIL_SEND_EMAIL in Gmail?", "integrations.run", { class: "ask" }),
  w("apr-5", "Allow place_call?", "tool.place_call"),
  w("apr-6", "Let the agent change things in Notion?", "integrations.run", { class: "write" }),
  w("apr-7", "Link Notion?", "integrations.connect"),
  w("apr-8", "Allow browser_click?", "tool.browser_click"),
  w("apr-9", "Write notes.md"), // a harness ask
  w("apr-10", "Allow notes_add?", "some.future_card"),
  // A title shaped like a harmless ask cannot unlock a phone call: the card decides.
  w("apr-11", "Allow sandbox_run?", "phone.call"),
  w("apr-12", "Allow GMAIL_SEND_EMAIL in Gmail?", "integrations.run", {}),
];

describe("which approvals the voice may answer", () => {
  it.each([
    ["apr-1", "allow", true], // the gate's plain card for an ordinary tool
    ["apr-6", "allow", true], // a grant to change things
    ["apr-9", "allow", true], // a harness ask
    ["apr-1", "custom_option", true],
    ["apr-2", "allow", false], // phone call
    ["apr-3", "allow", false], // browser action
    ["apr-4", "allow", false], // an integration action that always asks
    ["apr-12", "allow", false], // no class: treated as one that always asks
    ["apr-5", "allow", false], // the gate card of place_call
    ["apr-7", "allow", false], // linking happens on screen
    ["apr-8", "allow", false],
    ["apr-10", "allow", false], // a card voice does not know
    ["apr-11", "allow", false], // spoofed title
    ["apr-2", "deny", true], // saying no is always fine
    ["apr-99", "allow", false], // not waiting
    ["apr-99", "deny", false],
  ] as const)("%s %s -> %s", (id, decision, ok) => expect(voiceMayAnswer(WAITING, id, decision)).toBe(ok));
});

describe("the answer tool", () => {
  it("leaves screen-only approvals alone, answers the rest, and says when one is gone", async () => {
    let opts!: ConnectOptions;
    const responses: string[] = [];
    const adapter: VoiceAdapter = {
      provider: "test",
      model: "test",
      async connect(o) {
        opts = o;
        return { sendAudio() {}, activityStart() {}, activityEnd() {}, toolResponse: (_id, _n, r) => void responses.push(r), close() {} };
      },
    };
    const answered: unknown[][] = [];
    const bridge: VoiceBridge = {
      sendToAgent: async () => {},
      status: async () => "State: waiting for the user",
      waiting: async () => WAITING,
      answer: async (...a) => void answered.push(a),
      cancel: async () => {},
    };
    const sock = new FakeSocket();
    runVoiceLive(sock, adapter, bridge, "c1");
    sock.put({ type: "start" });
    await until(() => sock.states().includes("ready"));
    opts.onToolCall({ id: "t1", name: "answer", args: { approval_id: "apr-2", decision: "allow" } });
    await until(() => responses.length === 1);
    expect(responses[0]).toBe(ON_SCREEN);
    expect(answered).toEqual([]);
    opts.onToolCall({ id: "t2", name: "answer", args: { approval_id: "apr-1", decision: "allow" } });
    opts.onToolCall({ id: "t3", name: "answer", args: { approval_id: "apr-2", decision: "deny" } });
    await until(() => responses.length === 3);
    expect(answered).toHaveLength(2);
    expect(answered).toContainEqual(["apr-1", "allow", "c1"]);
    expect(answered).toContainEqual(["apr-2", "deny", "c1"]);
    opts.onToolCall({ id: "t4", name: "answer", args: { approval_id: "apr-99", decision: "allow" } });
    await until(() => responses.length === 4);
    expect(responses[3]).toBe(NOT_WAITING);
  });
});
