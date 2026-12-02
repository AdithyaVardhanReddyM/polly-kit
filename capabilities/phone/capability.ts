import { type CapabilityRouter, defineCapability } from "@polly-kit/capability-kit";
import { z } from "zod";
import { CallError, KEYS } from "./src/adapter.ts";
import { BriefEdit } from "./src/brief.ts";
import { CallService } from "./src/service.ts";
import { FakePhone } from "./src/standin.ts";
import { phoneTools, PREAMBLE } from "./src/tools.ts";

export type { PhoneClient, SetupStatus, SetupUpdate } from "./src/adapter.ts";
export type { Brief, BriefInput } from "./src/brief.ts";
export type { Call, CallStatus, Line, Result } from "./src/service.ts";
export { CallService, report } from "./src/service.ts";
export { FakePhone } from "./src/standin.ts";
export { screenSecrets } from "./src/brief.ts";
export { cleanNumber } from "./src/adapter.ts";

const json = (body: unknown, status = 200) => Response.json(body, { status });

const Id = z.object({ id: z.string().min(1).max(40) });
const EditBody = Id.extend({ brief: BriefEdit });
const SetupBody = z.object({ fromNumber: z.string().max(40).optional(), myNumber: z.string().max(40).optional(), callerName: z.string().max(60).optional() });

async function body<T>(req: Request, schema: z.ZodType<T>): Promise<T> {
  const parsed = schema.safeParse(await req.json().catch(() => undefined));
  if (!parsed.success) throw new CallError("That request is not valid.");
  return parsed.data;
}

async function guarded(fn: () => Promise<unknown>): Promise<Response> {
  try {
    return json(await fn());
  } catch (err) {
    if (err instanceof CallError) return json({ error: err.message }, 400);
    throw err;
  }
}

/** Routes for the call card, the live card and Settings, under /cap/phone/. Never returns a key. */
function routes(r: CapabilityRouter, svc: CallService): void {
  r.get("/setup", () => guarded(() => svc.phone.setup()));
  r.post("/setup", (req) => guarded(async () => svc.phone.saveSetup(await body(req, SetupBody))));
  r.get("/calls", (req) =>
    guarded(async () => {
      await svc.load();
      return svc.list(new URL(req.url).searchParams.get("conversationId") ?? undefined);
    }),
  );
  r.get("/call", (req) => guarded(async () => svc.get(new URL(req.url).searchParams.get("id") ?? "")));
  r.post("/calls/brief", (req) =>
    guarded(async () => {
      const b = await body(req, EditBody);
      return svc.edit(b.id, b.brief);
    }),
  );
  r.post("/calls/end", (req) => guarded(async () => svc.end((await body(req, Id)).id)));
  r.post("/calls/takeover", (req) => guarded(async () => svc.takeOver((await body(req, Id)).id)));
  // Live updates: every change to a call, as `{ type: "call", call }`.
  r.ws("/live", (socket, req) => {
    const only = new URL(req.url).searchParams.get("conversationId");
    const off = svc.onChange((call) => {
      if (!only || call.conversationId === only) socket.send(JSON.stringify({ type: "call", call }));
    });
    socket.onClose(off);
  });
}

export default defineCapability<CallService>({
  id: "phone",
  name: "Phone",
  secrets: [...KEYS],
  providers: [
    {
      id: "elevenlabs",
      name: "ElevenLabs + Twilio",
      keys: [...KEYS],
      docs: "https://elevenlabs.io/docs/eleven-agents/phone-numbers/twilio-integration/native-integration",
      load: async () => {
        const { ElevenLabsPhone } = await import("./src/elevenlabs.ts");
        return (cfg) => new CallService(new ElevenLabsPhone({ keys: cfg.keys, dataDir: cfg.dataDir }), { dataDir: cfg.dataDir });
      },
    },
  ],
  standin: (cfg) => new CallService(new FakePhone({ dataDir: cfg.dataDir }), { dataDir: cfg.dataDir }),
  tools: (svc) => phoneTools(svc),
  preamble: PREAMBLE,
  routes,
});
