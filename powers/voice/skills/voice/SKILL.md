---
name: "voice"
description: "How the polly-kit voice capability works and how to change it: the server-held realtime session, the page WebSocket protocol (16 kHz PCM16 up, 24 kHz PCM16 down), push-to-talk and tap padding, the four talk-only voice tools and the VoiceBridge to the harness, reconnects, the Gemini Live and OpenAI Realtime providers, traps, adding a provider, and testing on the stand-in. Use when editing capabilities/voice or wiring voice into the server."
license: "MIT"
metadata:
  version: "0.1.0"
---

# Voice

## Overview

One realtime voice session per open Voice panel, held in the server. The page streams mic audio and plays the reply. It never sees a key. The voice model only talks. Anything that needs doing goes to the conversation's harness through `tell_agent`, and the harness's reply reaches the user in the chat.

```
page (ui/panel.tsx) ──WS /cap/voice/live?conversationId=──► src/session.ts ──► VoiceAdapter (stand-in | gemini | openai)
     binary 16 kHz PCM16, {type:start|stop|ptt.down|ptt.up}          │
     ◄── binary 24 kHz PCM16, {type:transcript,who,text}             └── tool calls ──► VoiceBridge ──► harness
         {type:error,message}, {type:state,state}
```

States: `connecting`, `ready`, `listening`, `thinking`, `speaking`, `reconnecting`, `heard_nothing`, `ended`. The page shows words only for `reconnecting`, `heard_nothing` and errors.

Limits at the socket: JSON frames over 4096 characters and binary frames over 64 KB or of odd length are dropped. Audio counts only between `ptt.down` and `ptt.up`. A bad or missing `conversationId` closes with 1008.

## Wiring it into the server (for the integrator)

The manifest's `routes(router, adapter)` has no slot for server services, so the server hands the bridge over once, before it mounts the routes:

```ts
import voice, { setVoiceBridge } from "@polly-kit/cap-voice";
setVoiceBridge({
  sendToAgent: (conversationId, text) => conversations.send(conversationId, text),   // like POST /messages; resolve once queued
  status: (conversationId) => conversations.statusText(conversationId),               // state, step, last reply (clipped), waiting approvals as "id: title (options: ...)"
  answer: (approvalId, decision, conversationId) => approvals.answer(approvalId, decision, { mustBelongTo: conversationId }),
  cancel: (conversationId) => conversations.cancel(conversationId),
});
```

- `answer` gets an approval id from the voice model. The server must check that the approval is waiting and belongs to `conversationId`.
- Without a bridge, `status` says "No agent is connected." and the other tools tell the voice that it did not work.
- `GET /cap/voice/info` answers `{ provider, model }` for the Settings section.

## The voice tools (`src/adapter.ts`)

| Tool | Bridge call | Result to the voice |
| --- | --- | --- |
| `tell_agent {instruction}` | `sendToAgent` | "Passed to the agent. Its reply comes later." |
| `check_work {}` | `status` | the status wrapped with `asData` |
| `answer {approval_id, decision}` | `answer` | "Answered." |
| `stop_work {}` | `cancel` | "Stopped." (the instructions make it confirm first) |

A failing bridge call gives fixed words, never the error text.

## Traps (from Polly)

1. **Gemini closes the session with 1007 "No audio present in the turn"** when a turn has no audio. A push-to-talk tap shorter than 0.3 s is padded with 0.2 s of silence (`src/tap.ts`). The reply to that turn is muted and the page is told `heard_nothing`.
2. **Manual activity detection for push-to-talk.** Gemini: `realtimeInputConfig.automaticActivityDetection.disabled: true` with `START_OF_ACTIVITY_INTERRUPTS`, then `activityStart` / `activityEnd`. Do not send `audioStreamEnd` in this mode. OpenAI: `turn_detection: null`. On key down send `response.cancel` (if a response is running) and `input_audio_buffer.clear`. On key up send `input_audio_buffer.commit` and `response.create`.
3. **Keep the line.** On `goAway` or a drop, renew with the latest `sessionResumptionUpdate.newHandle`. If the user is holding the key, send `activityStart` again. Three failed opens in a row, or three drops with no finished turn, end the call with "The voice line dropped and could not reconnect." (`src/line.ts`). OpenAI has no resume handle: a renewal is a fresh session with the same setup, and the earlier context is lost.
4. **One Gemini event can carry several parts** (audio and a transcript). Read every part.
5. **Gemini 3.8 Live setup fails** with `thinkingConfig` / `thinkingLevel`, with `proactivity.proactiveAudio: false`, or with `enableAffectiveDialog`. Leave all three out. Audio is the only response modality, so use output transcription for words.
6. **OpenAI GA shapes:** no `OpenAI-Beta` header, `session.type: "realtime"`, audio settings under `session.audio.input|output`, events `response.output_audio.delta` and `response.output_audio_transcript.delta`. Older `response.audio.delta` snippets are stale. The voice cannot change after the model has spoken once.
7. **Never put a key in the page.** Browser-direct Gemini needs an ephemeral token and OpenAI needs a client secret. This kit does neither: the server holds the session.
8. **Mic capture:** an AudioWorklet posts raw blocks. Resample in the page to 16 kHz and keep the resampler running even while not sending, so it keeps its place. Send frames of about 40 ms. A muted gain node to the destination keeps the worklet running on every browser.
9. **Playback:** queue chunks back to back with about 40 ms of lead. Flush the queue when the user presses to talk.
10. **Cold SDK import** delayed Polly's first voice call. If the first `start` is slow, warm `import("@google/genai")` when the server starts (not under tests or the stand-in).
11. **Status in words**, with no dot, glow, waveform or pulse. Errors in words, pointing to Settings when the key is missing.

## Providers (checked 2026-12-02)

| Provider | Key | SDK / transport | Model | Docs |
| --- | --- | --- | --- | --- |
| Gemini Live | `GEMINI_API_KEY` (the SDK also reads `GOOGLE_API_KEY`, so it is a declared secret too) | `@google/genai` 3.6.1 (Node >= 22), `ai.live.connect`, `apiVersion: "v1beta"` | `gemini-3.8-live` | https://aistudio.google.com/docs/live-api/get-started-sdk, https://aistudio.google.com/docs/live-api/capabilities, https://aistudio.google.com/docs/live-api/session-management, https://aistudio.google.com/docs/models/gemini-3.8-live |
| OpenAI Realtime | `OPENAI_API_KEY` | `ws` 8.23.1 to `wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1`, 24 kHz PCM in and out (the 16 kHz input is resampled), input transcription `gpt-transcribe` (committed-turn), voice `marin`, `OpenAI-Safety-Identifier` = sha256 of the install id | `gpt-realtime-2.1` | https://developers.openai.com/api/docs/guides/voice-websockets?api=realtime, https://developers.openai.com/api/docs/guides/realtime-conversations, https://developers.openai.com/api/docs/guides/realtime-vad, https://developers.openai.com/api/docs/guides/realtime-transcription, https://developers.openai.com/api/docs/models/gpt-realtime-2.1 |

Not run against the real services. Both providers are written from the docs above. The `@google/genai` 3.6.1 type definitions were checked, and `tsc` passes against them.

## Adding a provider

1. Add `src/<provider>.ts` that exports `create<Provider>(cfg: ProviderConfig, transport?)` and returns a `VoiceAdapter`. Take the transport (SDK connect or socket factory) as an optional argument so tests can pass a fake.
2. Inside `connect(opts)`: send `opts.instructions` and `opts.tools`. Map audio to `onAudio` (24 kHz PCM16, resample if needed), words to `onTranscript`, function calls to `onToolCall`, and a finished turn to `onStatus("ready")` plus `line.healthy()`. Use `Line` for reconnects. Never pass provider error text to `onEnd`.
3. Add it to `providers` in `capability.ts` with its `keys`, `docs` and a dynamic `load()`. Add its key to `secrets`, and to `REAL_KEYS` in the root `vitest.setup.ts` (owner of that file).
4. Pin the SDK exactly (`pnpm --filter @polly-kit/cap-voice add <sdk>@<ver>`). Record the docs and version in the table above.
5. Add a key-guard case with a fake transport: the key is used server side and appears in no page frame.

## Testing

- `pnpm vitest --run capabilities/voice`: a stand-in call end to end through the route (states, transcripts, tone bytes, `tell_agent` once), the resampler (length, pitch, chunk independence), tap padding (bytes and order, muted reply), the key guard, and line renewal.
- `pnpm --filter @polly-kit/cap-voice typecheck`.
- The package's `vitest.config.ts` loads the root `vitest.setup.ts`, so tests run with `APP_STANDINS=all` and refuse to start with a real voice key in env.
- Not covered by tests: the browser audio path (`ui/audio.ts`) and the React panel. Check them by hand in `pnpm dev` with the stand-in: hold Space, hear the tone, read the transcript.
