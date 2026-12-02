---
name: "phone"
description: "Work on the phone capability of a polly-kit app: the PhoneClient interface, the call flow from place_call through the editable phone.call card to the watch loop and the result as data, the secret screen, E.164 numbers, ElevenLabs Agents over a Twilio number (REST via fetch) with the brief only as dynamic variables, Twilio REST for hang-up and hand-over, the scripted stand-in, how to add a provider and how to test with no key and no network. Use when changing capabilities/phone or turning phone calls on in an app."
license: "MIT"
metadata:
  author: "polly-kit contributors"
  version: "0.1.0"
---

# Phone

## Overview

The agent asks for a call with `place_call`. The user sees the brief on a `phone.call` card, may
edit it, and presses **Call now** or **Not now**. Only Call now dials. `place_call` is declared
risk `read`, so the shared gate shows no card of its own; the tool asks through `phone.call`
itself, once per call, before anything dials. A voice assistant on
ElevenLabs Agents makes the call over the user's own Twilio number; the app follows it, shows the
transcript live, and hands the result back to the agent as data.

| Provider | Id | Keys | What it is |
| --- | --- | --- | --- |
| ElevenLabs + Twilio | `elevenlabs` | `ELEVENLABS_API_KEY`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` | ElevenLabs carries the call; Twilio hangs up and hands over |
| Stand-in | `standin` | none | `FakePhone`: a scripted call, no network |

`APP_STANDINS=all` (or `phone`) forces the stand-in. The real provider runs only with all three keys.
Both accounts bill the user.

## The adapter

```ts
interface PhoneClient {
  provider: string;
  setup(): Promise<SetupStatus>;            // hasKey flags, from/my number, caller name, ready, problem in words
  saveSetup(u: SetupUpdate): Promise<SetupStatus>;
  ensureAgent(): Promise<string>;           // create or PATCH the one voice agent (config stamp)
  importNumber(number: string): Promise<string>; // ElevenLabs phone_number_id (reuses an existing import)
  outbound(to: string, data: ClientData): Promise<{ conversationId; callSid }>;
  conversation(id: string): Promise<ConversationData>;
  hangUp(callSid: string): Promise<void>;   // Twilio Status=completed
  handOver(callSid: string): Promise<void>; // Twilio TwiML <Say> + <Dial> to the user's own phone
}
```

`CallService` (`src/service.ts`) owns the records (`<dataDir>/phone/calls.json`, 200 kept, 0600),
the watch loop (poll every 1.5 s; `initiated` -> ringing, `in-progress` -> live, `processing` ->
wrapping; waits up to 12 polls for the analysis after `done`; gives up after 45 minutes or 40 failed
polls) and `report()`, the text the agent gets. A call on the stand-in is stored with
`simulated: true`; once it has started, its report opens with `SIMULATED` (no real call was made,
nothing was booked, changed or asked, and a real call needs the phone keys in Settings). Setup (from-number, own number, caller name, agent
and number ids) lives in `<dataDir>/phone/setup.json` (0600, no keys).

Statuses: `waiting` -> `ringing` -> `live` -> `wrapping` -> `done` | `failed` | `cancelled`.

## Routes (`/cap/phone/`)

`GET /setup`, `POST /setup {fromNumber?, myNumber?, callerName?}`, `GET /calls?conversationId=`,
`GET /call?id=`, `POST /calls/brief {id, brief}` (card edits, screened again), `POST /calls/end {id}`,
`POST /calls/takeover {id}`, `WS /live?conversationId=` (`{ type: "call", call }` on every change).

## UI (`ui/index.ts`)

- `cards["phone.call"]`: `CallCard`, the editable brief with Call now / Not now. It saves edits
  through `api` before answering allow.
- `panel`: `CallsPanel`, this conversation's calls as live cards.
- `renderers.app_place_call`: `PlaceCallStep`; a live card when given `api` and `callId`.
- `settings`: `PhoneSettings`, the three keys (saved through the shell's settings API), the
  from-number, your own number and the caller name.

## Traps

1. **ElevenLabs cannot hang up or hand over a live call.** Use Twilio's REST API with the call SID
   from the outbound response (`callSid`).
2. **Brief in the prompt gets talked out of its rules.** The voice agent's prompt is fixed with
   `{{blanks}}`; the brief goes only into `conversation_initiation_client_data.dynamic_variables`.
   The agent config declares `dynamic_variable_placeholders` so every blank has a default.
3. **A brief with secrets can be read out.** The other side can ask for "the card number to hold
   the booking". `screenSecrets` refuses the brief before any card shows; card edits are screened
   again on the server.
4. **Say it is an AI.** `firstMessage` always opens with the disclosure, also for other languages
   and custom openings.
5. **Some accounts reject the built-in `end_call` tool.** `ensureAgent` retries without it once and
   remembers (`noEndCall`); the call then ends when the other side hangs up.
6. **`agent_phone_number_id` is ElevenLabs' id** from the import, not the Twilio SID or the number.
   `importNumber` reuses an existing import of the same number (`GET /v1/convai/phone-numbers`).
7. **`conversation_id` and `callSid` can be null** on a failed start; the call then ends `failed`
   in words.
8. **`done` comes before the analysis.** Wait a few polls for `analysis`, showing the transcript.
9. **Never pass provider error bodies on.** They are reduced to one sentence (`say()`), never the
   raw body, and keys never appear in any text.
10. **Twilio trial accounts dial only verified numbers.** The safe real test is a call to your own
    verified phone. You own consent, do-not-call and calling-hours rules.
11. **LLM and TTS enums change often.** The agent config pins neither, so the account defaults
    apply; re-check the enum in the agents/create doc before pinning one.

## Add a provider

1. Write `src/<provider>.ts` implementing `PhoneClient` from the provider's current docs; record
   the doc URLs and the version here.
2. Add a `ProviderSpec` in `capability.ts` with its env key names and a dynamic `import()`.
3. Add the key names to `secrets` and to the key list in `vitest.setup.ts` (shared file; ask the
   owner of the contracts).
4. Test request shapes with a fake `fetch`, never the network.

## Test

- `pnpm vitest --run capabilities/phone`
- `pnpm --filter @polly-kit/cap-phone typecheck`

`FakePhone({ dataDir, speed })` plays 7 scripted lines (ring 2.0 s, 2.4 s between lines, wrap
1.5 s, all divided by `speed`) ending with reference `PL-4821`. A number ending `0000` does not
answer; `1111` is busy. It records `dialled`, `hungUp` and `handedOver` for assertions. Use
`new CallService(fake, { dataDir, pollMs: 2 })` and `speed: 400` for fast tests.

## Docs checked (2026-12-02)

- Outbound call: https://elevenlabs.io/docs/api-reference/twilio/outbound-call (`POST /v1/convai/twilio/outbound-call`, `xi-api-key`; body `agent_id`, `agent_phone_number_id`, `to_number`, `conversation_initiation_client_data.dynamic_variables`; answer `success`, `message`, `conversation_id`, `callSid`)
- Import number: https://elevenlabs.io/docs/api-reference/phone-numbers/create (`provider: "twilio"`, `phone_number`, `label`, `sid`, `token`; answer `phone_number_id`)
- List numbers: https://elevenlabs.io/docs/api-reference/phone-numbers/list
- Create agent: https://elevenlabs.io/docs/api-reference/agents/create (`POST /v1/convai/agents/create`, answer `agent_id`)
- Update agent: https://elevenlabs.io/docs/api-reference/agents/update (`PATCH /v1/convai/agents/{agent_id}`)
- Conversation: https://elevenlabs.io/docs/api-reference/conversations/get (status `initiated`, `in-progress`, `processing`, `done`, `failed`)
- Native Twilio integration: https://elevenlabs.io/docs/eleven-agents/phone-numbers/twilio-integration/native-integration
- Twilio call update: https://www.twilio.com/docs/voice/api/call-resource and https://www.twilio.com/docs/voice/tutorials/how-to-modify-calls-in-progress (`Status=completed`, `Twiml=`)
- No SDK is used (REST via `fetch`). For reference: `@elevenlabs/elevenlabs-js` 2.81.0, `twilio` 6.3.1 (npm, 2026-12-02).
