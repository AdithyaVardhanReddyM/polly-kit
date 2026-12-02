# add-capability: voice

What the `add-capability` workflow does for `voice`.

## Ask the user

- Which provider: Gemini Live (`GEMINI_API_KEY`) or OpenAI Realtime (`OPENAI_API_KEY`). Either can wait: with no key the stand-in runs. Keys go in Settings or the env, never in a file in the repo.
- Hold Space to talk on or off by default. It is on by default and the user can change it in Settings.

## Steps

1. Add `"voice"` to `capabilities` in `app.config.ts`.
2. No UI wiring: `apps/web/src/app/slots.ts` loads `ui/index.ts` (Voice panel and settings) once the id is in `app.config.ts`.
3. Nothing to wire in the server: it hands `routes` its `CapabilityServices`, which the voice uses as its bridge (see `skills/voice/SKILL.md`, "Wiring it into the server").
4. Add to `.env.example`, empty:
   ```
   # Voice (one of these; none = stand-in)
   GEMINI_API_KEY=
   OPENAI_API_KEY=
   ```
5. Desktop shell only: the mic needs `NSMicrophoneUsageDescription` and the audio-input entitlement on macOS.

## Check

- `pnpm vitest --run capabilities/voice` and `pnpm --filter @polly-kit/cap-voice typecheck` pass.
- The core tests pass on stand-ins (`pnpm test`).
- In `pnpm dev` on the stand-in: open a conversation, open Voice, start it, hold Space, release. A transcript line, a short tone, and a "Start on the first task." message to the agent appear.
- Removal check: deleting `capabilities/voice/`, `powers/voice/` and the `app.config.ts` line still builds and passes.
