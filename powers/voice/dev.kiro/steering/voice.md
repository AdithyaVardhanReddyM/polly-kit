---
inclusion: fileMatch
fileMatchPattern: ["capabilities/voice/**", "powers/voice/**"]
---

# Rules for the voice capability

1. **The key never reaches the page.** The server holds the realtime session. The page gets PCM, transcripts, state words and fixed error words. It never gets an SDK error text, a key, or a token. `test/key-guard.test.ts` must keep passing.
2. **The voice only talks.** Its tools are `tell_agent`, `check_work`, `answer` and `stop_work`, nothing else. Never give it harness tools, app tools or keys.
3. **Ids come from the server.** The conversation id comes from the socket URL the server authenticated, never from the voice model. `answer`'s approval id does come from the model, so the server's bridge checks it belongs to the conversation.
4. **Tool results are data.** `check_work` output is wrapped with `asData`. The instructions say so too.
5. **Push-to-talk is the default.** Pad taps under 0.3 s with 0.2 s of silence and mute that reply. Keep provider voice detection off.
6. **Three failures end the call with words.** Do not retry forever. Do not show a spinner without words.
7. **Stand-ins in tests.** No test opens a real socket or reads a real key. A run that sees `GEMINI_API_KEY`, `GOOGLE_API_KEY` or `OPENAI_API_KEY` fails.
8. **UI:** design-token CSS variables only. No status dots, no pulsing. Words appear only when something is wrong.
9. **Check docs before changing a provider.** Model ids and event names move. Record the URL and the SDK version in the skill.
