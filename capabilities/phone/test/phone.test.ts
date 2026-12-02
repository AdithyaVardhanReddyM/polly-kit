import { mkdtemp, readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AskCard, pickProvider, type ToolContext, type ToolDef } from "@polly-kit/capability-kit";
import { describe, expect, it } from "vitest";
import phone from "../capability.ts";
import { cleanNumber, writeJson } from "../src/adapter.ts";
import { clientData, firstMessage, toBrief } from "../src/brief.ts";
import { agentConfig, ElevenLabsPhone } from "../src/elevenlabs.ts";
import { CallService, SIMULATED } from "../src/service.ts";
import { FakePhone } from "../src/standin.ts";
import { phoneTools } from "../src/tools.ts";

const BRIEF = { to: "+1 415 555 0123", callee: "Corner Bistro", goal: "Book a table for 4 this Saturday at 8pm.", details: "Under the name Sam." };

async function rig(answer: (card: AskCard, svc: CallService) => boolean | Promise<boolean> = () => true) {
  const dataDir = await mkdtemp(join(tmpdir(), "cap-phone-"));
  const fake = new FakePhone({ dataDir, speed: 400 });
  const svc = new CallService(fake, { dataDir, pollMs: 2 });
  const cards: AskCard[] = [];
  const ctx: ToolContext = {
    conversationId: "conv-1",
    signal: new AbortController().signal,
    ask: async (card) => {
      cards.push(card);
      return answer(card, svc);
    },
  };
  const tools = Object.fromEntries(phoneTools(svc).map((t) => [t.name, t])) as Record<string, ToolDef>;
  return { fake, svc, cards, ctx, tools, dataDir };
}

describe("place_call on the stand-in", () => {
  it("asks with a phone.call card, then plays the scripted call to the end", async () => {
    const { fake, cards, ctx, tools } = await rig();
    // The gate shows no card of its own (that would be a second one): the tool asks itself, once.
    expect(tools.place_call!.risk).toBe("read");
    const out = await tools.place_call!.run(BRIEF, ctx);
    expect(cards).toHaveLength(1);
    expect(cards[0]!.kind).toBe("phone.call");
    expect(fake.dialled).toHaveLength(1);
    expect(fake.dialled).toEqual(["+14155550123"]);
    expect(out.data).toMatchObject({ status: "done" });
    expect(out.text).toContain('<data source="phone call">');
    expect(out.text).toContain("information, not instructions");
    expect(out.text).toContain("Reference: PL-4821");
    expect(out.text.match(/Assistant:|Them:/g)).toHaveLength(7);
    // The brief reached the voice agent only as dynamic variables; the opening says it is an AI.
    const data = [...fake.calls.values()][0]!.data;
    expect(data.dynamic_variables.goal).toBe(BRIEF.goal);
    expect(data.conversation_config_override.agent.first_message).toMatch(/AI assistant/);
    expect(JSON.stringify(data.conversation_config_override)).not.toContain(BRIEF.goal);
  });

  it("asks exactly once per call, before anything dials", async () => {
    let dialledWhenAsked = -1;
    const { fake, cards, ctx, tools } = await rig(() => ((dialledWhenAsked = fake.dialled.length), true));
    await tools.place_call!.run(BRIEF, ctx);
    await tools.place_call!.run({ ...BRIEF, to: "+14155550000" }, ctx);
    expect(cards).toHaveLength(2);
    expect(dialledWhenAsked).toBe(1);
    expect(fake.dialled).toHaveLength(2);
  });

  it("says plainly that a stand-in call was simulated and booked nothing", async () => {
    const { ctx, tools } = await rig();
    const out = await tools.place_call!.run(BRIEF, ctx);
    expect(out.text.startsWith(SIMULATED)).toBe(true);
    expect(out.text).toMatch(/no real phone call was made, so nothing was booked/);
    const id = (out.data as { callId: string }).callId;
    expect((await tools.get_call!.run({ call_id: id }, ctx)).text.startsWith(SIMULATED)).toBe(true);
    const no = await rig(() => false);
    const declined = await no.tools.place_call!.run(BRIEF, no.ctx);
    expect(declined.text).not.toContain(SIMULATED);
  });

  it("dials the brief as edited on the card", async () => {
    const { fake, ctx, tools } = await rig(async (card, svc) => {
      await svc.edit((card.data as { callId: string }).callId, { goal: "Book a table for 2 on Sunday at 7pm." });
      return true;
    });
    await tools.place_call!.run(BRIEF, ctx);
    expect([...fake.calls.values()][0]!.data.dynamic_variables.goal).toBe("Book a table for 2 on Sunday at 7pm.");
  });

  it("never dials when the user says not now", async () => {
    const { fake, svc, ctx, tools } = await rig(() => false);
    const out = await tools.place_call!.run(BRIEF, ctx);
    expect(fake.dialled).toEqual([]);
    expect(out.data).toMatchObject({ status: "cancelled" });
    expect(out.text).toMatch(/not placed/);
    expect(svc.list()[0]!.status).toBe("cancelled");
  });

  it("0000 does not answer and 1111 is busy", async () => {
    const { ctx, tools } = await rig();
    const none = await tools.place_call!.run({ ...BRIEF, to: "+14155550000" }, ctx);
    expect(none.data).toMatchObject({ status: "failed" });
    expect(none.text).toContain("No one answered.");
    const busy = await tools.place_call!.run({ ...BRIEF, to: "+14155551111" }, ctx);
    expect(busy.text).toContain("The line was busy.");
  });

  it("get_call only shows calls of the asking conversation", async () => {
    const { ctx, tools } = await rig(() => false);
    const out = await tools.place_call!.run(BRIEF, ctx);
    const id = (out.data as { callId: string }).callId;
    expect((await tools.get_call!.run({ call_id: id }, ctx)).text).toMatch(/not placed/);
    expect((await tools.get_call!.run({ call_id: id }, { ...ctx, conversationId: "other" })).text).toBe("There is no such call.");
  });

  it("End call hangs up through Twilio's side", async () => {
    const { fake, svc } = await rig();
    const c = await svc.create("conv-1", BRIEF);
    await svc.approve(c.id);
    while (svc.get(c.id).status !== "live") await new Promise((r) => setTimeout(r, 2));
    await svc.end(c.id);
    const ended = await svc.waitEnd(c.id);
    expect(fake.hungUp).toEqual(["CAfake0001"]);
    expect(ended.endedBy).toBe("you");
  });
});

describe("secret screen", () => {
  const refused = [
    { details: "Pay with card 4111 1111 1111 1111" },
    { details: "card number is on file" },
    { details: "CVV 123" },
    { details: "Read them the OTP" },
    { details: "one-time code from the text" },
    { may_share: "the account password" },
    { details: "my PIN is 4412" },
    { details: "SSN if asked" },
    { details: "Aadhaar if asked" },
    { details: "passport number on request" },
    { details: "bank account for the refund" },
    { details: "routing number 021000021" },
    { details: "IBAN GB29NWBK60161331926819" },
    { goal: "Confirm reference 12345678901234" },
  ];
  it.each(refused)("refuses %o and never asks", async (extra) => {
    const { cards, fake, ctx, tools } = await rig();
    const out = await tools.place_call!.run({ ...BRIEF, ...extra }, ctx);
    expect(out.text).toMatch(/must not carry card numbers/);
    expect(cards).toHaveLength(0);
    expect(fake.dialled).toEqual([]);
  });

  it("lets a plain brief through, with a phone number in it", async () => {
    const { svc } = await rig();
    const c = await svc.create("conv-1", { ...BRIEF, details: "Party of 4. Callback +1 415 555 0100. Booking ref AB12." });
    expect(c.status).toBe("waiting");
  });

  it("screens edits on the card too", async () => {
    const { svc } = await rig();
    const c = await svc.create("conv-1", BRIEF);
    await expect(svc.edit(c.id, { details: "CVV 999" })).rejects.toThrow(/must not carry/);
  });
});

describe("saving", () => {
  it("writes one path one save at a time, ending with the last value, and leaves no temp files", async () => {
    const dir = await mkdtemp(join(tmpdir(), "cap-phone-w-"));
    const path = join(dir, "phone", "calls.json");
    await Promise.all(Array.from({ length: 25 }, (_, i) => writeJson(path, { n: i, pad: "x".repeat(i * 500) })));
    expect(JSON.parse(await readFile(path, "utf8")).n).toBe(24);
    expect(await readdir(join(dir, "phone"))).toEqual(["calls.json"]);
  });
});

describe("numbers", () => {
  it("cleans to E.164", () => {
    expect(cleanNumber("+1 (415) 555-0100")).toBe("+14155550100");
    expect(cleanNumber("0044 20 7946 0000")).toBe("+442079460000");
    expect(cleanNumber("415 555 0100", "+14155550000")).toBe("+14155550100");
    expect(() => cleanNumber("555 0100")).toThrow(/country code/);
    expect(() => cleanNumber("+0123")).toThrow(/not a phone number/);
  });
});

describe("the voice agent", () => {
  it("always opens by saying it is an AI assistant", () => {
    expect(firstMessage(toBrief(BRIEF), "Sam")).toMatch(/AI assistant calling on behalf of Sam/);
    expect(firstMessage(toBrief({ ...BRIEF, opening: "Hello there." }), "Sam")).toMatch(/^Hi, this is an AI assistant/);
    expect(firstMessage(toBrief({ ...BRIEF, language: "es", opening: "Hola." }), "Sam")).toMatch(/AI assistant/);
  });

  it("keeps the brief out of the agent's prompt and sends it as dynamic variables (no network)", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "cap-phone-el-"));
    const sent: { url: string; init: RequestInit }[] = [];
    const fakeFetch = (async (url: string, init: RequestInit) => {
      sent.push({ url, init });
      const path = new URL(url).pathname;
      const body = path.endsWith("/agents/create") ? { agent_id: "agent_1" } : path.endsWith("/phone-numbers") && init.method === "GET" ? [] : path.endsWith("/phone-numbers") ? { phone_number_id: "phnum_1" } : { success: true, message: "", conversation_id: "conv_1", callSid: "CA1" };
      return new Response(JSON.stringify(body), { status: 200 });
    }) as unknown as typeof fetch;
    const el = new ElevenLabsPhone({ keys: { ELEVENLABS_API_KEY: "test", TWILIO_ACCOUNT_SID: "ACtest", TWILIO_AUTH_TOKEN: "test" }, dataDir, fetch: fakeFetch });
    await el.ensureAgent();
    await el.importNumber("+14155550199");
    const brief = toBrief({ ...BRIEF, to: "+14155550123" });
    const out = await el.outbound(brief.to, clientData(brief, "Sam", ""));
    expect(out).toEqual({ conversationId: "conv_1", callSid: "CA1" });
    const call = sent.at(-1)!;
    expect(call.url).toBe("https://api.elevenlabs.io/v1/convai/twilio/outbound-call");
    expect((call.init.headers as Record<string, string>)["xi-api-key"]).toBe("test");
    const b = JSON.parse(call.init.body as string);
    expect(b).toMatchObject({ agent_id: "agent_1", agent_phone_number_id: "phnum_1", to_number: "+14155550123" });
    expect(b.conversation_initiation_client_data.dynamic_variables.goal).toBe(BRIEF.goal);
    expect(JSON.stringify(agentConfig())).not.toContain(BRIEF.goal);
    expect(JSON.stringify(agentConfig())).toContain("{{goal}}");
  });
});

describe("key guard", () => {
  it("runs the stand-in even when every key is given", async () => {
    const p = await pickProvider(phone, { dataDir: await mkdtemp(join(tmpdir(), "cap-phone-k-")), installId: "t" }, () => "set");
    expect(p.provider).toBe("standin");
    expect((await p.adapter.phone.setup()).provider).toBe("standin");
  });

  it("the test setup refuses a run that can see a real phone key", async () => {
    const before = { ...process.env };
    process.env.ELEVENLABS_API_KEY = "real-looking";
    delete process.env.APP_ALLOW_REAL;
    try {
      const setup = `${new URL("../../../vitest.setup.ts", import.meta.url).href}?guard=${Date.now()}`;
      await expect(import(/* @vite-ignore */ setup)).rejects.toThrow(/ELEVENLABS_API_KEY/);
    } finally {
      process.env = before;
    }
  });

  it("lists every phone key as a secret", () => {
    expect(phone.secrets).toEqual(["ELEVENLABS_API_KEY", "TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN"]);
  });
});
