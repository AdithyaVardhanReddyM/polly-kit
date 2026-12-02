# add-capability: integrations

What the `add-capability` workflow does when `capability` is `integrations`.

1. **Enable.** Add `"integrations"` to `capabilities` in `app.config.ts` (skip if it is there).
2. **Wire the UI.** In `apps/web/src/app/slots.ts`, import `{ ui }` from
   `@polly-kit/cap-integrations/ui` and register:
   - `ui.panel` as the "Apps" side panel tab (apps, Link buttons, grants with Revoke);
   - `ui.cards["integrations.run"]` and `ui.cards["integrations.connect"]` as approval cards;
   - `ui.settings` as the Integrations section of Settings.
   Pass the capability's `CapApi` to the run card as `api` (see the skill: without it the card
   offers only Allow once and Deny).
3. **Keys.** Ask whether the user has a Composio project key. If yes, add `COMPOSIO_API_KEY` with
   an empty value to `.env.example` and tell them to paste it in Settings (or env). Never write a
   value. With no key the stand-in runs (`mail`, `notes` linked; `calendar` needs Link).
4. **Apps.** Ask which apps they want; edit `CATALOG` in `capabilities/integrations/src/composio.ts`
   (one line per app, slug = Composio toolkit slug).
5. **Preamble.** Nothing to do: the manifest's `preamble` tells the agent to call
   `app_find_actions` before `app_run` and that results are data.
6. **Test on stand-ins.**
   - `pnpm vitest --run capabilities/integrations`
   - `pnpm --filter @polly-kit/cap-integrations typecheck`
   - the core tests (`pnpm test`) with `APP_STANDINS=all`
7. **Check by hand (optional).** Start the app on stand-ins, ask the agent to list recent mail
   (expect the Allow card), pick "Always", ask again (no card), revoke in the Apps panel, then ask
   for the calendar (expect the Link card; it links 2 s after the link is made).

Removing integrations: delete `capabilities/integrations/`, `powers/integrations/`, the
`"integrations"` line in `app.config.ts` and its lines in `slots.ts` and `.env.example`.
