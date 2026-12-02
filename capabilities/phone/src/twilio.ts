// Twilio REST for the two things ElevenLabs cannot do to a live call: hang up and hand over.
// Docs: https://www.twilio.com/docs/voice/api/call-resource
//       https://www.twilio.com/docs/voice/tutorials/how-to-modify-calls-in-progress
// POST /2010-04-01/Accounts/{AccountSid}/Calls/{CallSid}.json, basic auth (SID, auth token),
// form body: `Status=completed` ends the call; `Twiml=<Response>...` replaces what it runs.

import { CallError } from "./adapter.ts";

export const TWILIO = "https://api.twilio.com/2010-04-01";
const TIMEOUT_MS = 20_000;

export interface TwilioAuth {
  sid: string; // Account SID, AC...
  token: string;
}

export async function updateCall(auth: TwilioAuth, callSid: string, form: Record<string, string>, f: typeof fetch = fetch): Promise<void> {
  if (!/^CA[0-9a-zA-Z]+$/.test(callSid)) throw new CallError("This call has no Twilio call id to act on.");
  let res: Response;
  try {
    res = await f(`${TWILIO}/Accounts/${encodeURIComponent(auth.sid)}/Calls/${callSid}.json`, {
      method: "POST",
      headers: {
        authorization: `Basic ${Buffer.from(`${auth.sid}:${auth.token}`).toString("base64")}`,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams(form).toString(),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    throw new CallError(`Could not reach Twilio (${(err as Error).name}).`);
  }
  if (res.status === 401) throw new CallError("Twilio did not accept the Account SID and Auth Token. Check them in Settings.");
  if (res.status >= 400) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new CallError(body.message ? `Twilio said: ${body.message}` : `Twilio answered ${res.status}.`);
  }
}

export const hangUp = (auth: TwilioAuth, callSid: string, f?: typeof fetch) => updateCall(auth, callSid, { Status: "completed" }, f);

export const redirect = (auth: TwilioAuth, callSid: string, twiml: string, f?: typeof fetch) => updateCall(auth, callSid, { Twiml: twiml }, f);

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

/** What the other side hears while the user's phone rings, then the user on the line. */
export function takeoverTwiml(callerName: string, myNumber: string, fromNumber: string): string {
  return (
    "<Response>" +
    `<Say>One moment please, I am connecting you to ${esc(callerName.trim() || "them")} now.</Say>` +
    `<Dial callerId="${esc(fromNumber)}" timeout="30">${esc(myNumber)}</Dial>` +
    "</Response>"
  );
}
