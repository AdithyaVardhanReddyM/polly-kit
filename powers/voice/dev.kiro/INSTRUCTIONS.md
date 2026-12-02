# polly-kit voice

You are working on the voice capability of a polly-kit app (`capabilities/voice/`).
The voice model only talks. Real work always goes to the harness through `tell_agent`.

## First steps

1. Read `skills/voice/SKILL.md`: how the session runs, the traps, how to add a provider, how to test.
2. Run the tests on the stand-in: `pnpm vitest --run capabilities/voice` and `pnpm --filter @polly-kit/cap-voice typecheck`.
3. To try it in the app, turn voice on in `app.config.ts`, run `pnpm dev`, open a conversation and use the Voice panel. With no key it runs on the stand-in (scripted replies and a tone).

## Map

| File | Does |
| --- | --- |
| `capability.ts` | manifest, routes (the server's services are the bridge), `GET /cap/voice/info` and `WS /cap/voice/live?conversationId=` |
| `src/adapter.ts` | `VoiceAdapter`, `VoiceSession`, `VoiceBridge`, the four voice tools and the voice instructions |
| `src/session.ts` | one page socket to one provider session: control frames, push-to-talk, tap padding, tool calls to the bridge |
| `src/standin.ts` | scripted stand-in |
| `src/gemini-live.ts`, `src/openai-realtime.ts` | real providers |
| `src/line.ts` | reconnect: three failures end the call in words |
| `src/pcm.ts`, `src/tap.ts` | resampler, PCM16 helpers, tap padding |
| `ui/` | Voice panel (hold Space or the button), browser audio, Settings section |

## Rules while this power is active

See `steering/voice.md`.
