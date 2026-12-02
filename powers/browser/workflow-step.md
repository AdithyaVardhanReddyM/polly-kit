# add-capability: browser

1. Add `"browser"` to `capabilities` in `app.config.ts`.
2. Ask which provider the user wants:
   - Browserbase (cloud): ask for `BROWSERBASE_API_KEY` and save it through Settings, never in a file in the repo.
   - Local Chrome: set `APP_BROWSER_LOCAL=1` (needs Google Chrome installed; the profile folder lives in the app data dir).
   - Neither: the stand-in pages run, with no key.
3. Wire the UI in `apps/web/src/app/slots.ts` from `@polly-kit/cap-browser/ui`:
   - panel `browser` -> `ui.panel` (URL and last screenshot)
   - renderers -> `ui.renderers` (keys `app_browser_open` ... `app_browser_screenshot`)
   - settings -> `ui.settings`
4. The preamble and the eight `browser_*` tools come from the manifest; nothing to add by hand.
5. Run:
   ```bash
   pnpm install
   pnpm vitest --run capabilities/browser
   pnpm --filter @polly-kit/cap-browser typecheck
   ```
6. Tell the user that typing a password and clicking send, pay, buy, delete or submit will always ask them first.
