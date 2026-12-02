# add-capability: phone

What the `add-capability` workflow does when `capability` is `phone`.

1. **Enable.** Add `"phone"` to `capabilities` in `app.config.ts` (skip if it is there).
2. **Wire the UI.** In `apps/web/src/app/slots.ts`, import `{ ui }` from `@polly-kit/cap-phone/ui` and register:
   - `ui.cards["phone.call"]` as the approval card for `Approval.card === "phone.call"` (pass the
     capability's `api` too, so brief edits are saved),
   - `ui.renderers.app_place_call` as the renderer of the `app_place_call` step,
   - `ui.panel` as the "Calls" side panel tab,
   - `ui.settings` as the Phone section of Settings.
3. **Keys.** Ask whether the user wants real calls now. If not, the stand-in runs and nothing else
   is needed. For real calls they need, from their own accounts (both bill them):
   - `ELEVENLABS_API_KEY` (ElevenLabs, Agents enabled)
   - `TWILIO_ACCOUNT_SID` and `TWILIO_AUTH_TOKEN` (Twilio)
   - in Settings > Phone: the Twilio number calls come from, their own phone (for Take over), and
     the name the assistant calls for.
   Add the three key names, with empty values, to `.env.example`. Never write a value.
4. **Preamble.** Nothing to do: the manifest's `preamble` tells the agent how to write a brief,
   that secrets are refused and that the user approves every call.
5. **Test on stand-ins.**
   - `pnpm vitest --run capabilities/phone`
   - `pnpm --filter @polly-kit/cap-phone typecheck`
   - the core tests (`pnpm test`) with `APP_STANDINS=all`
6. **Check by hand (optional, stand-in).** Start the app, ask the agent to book a table by phone,
   edit the goal on the card, press Call now, and watch the scripted call in the Calls panel end
   with reference `PL-4821`. Try a number ending `0000` (no answer) and `1111` (busy).

Removing phone: delete `capabilities/phone/`, `powers/phone/`, the `"phone"` line in
`app.config.ts` and its lines in `slots.ts` and `.env.example`.
