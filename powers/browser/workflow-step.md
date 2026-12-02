# add-capability: browser

1. Add `"browser"` to `capabilities` in `app.config.ts`.
2. Ask which provider the user wants:
   - Browserbase (cloud): ask for `BROWSERBASE_API_KEY` and save it through Settings, never in a file in the repo.
   - Local Chrome: set `APP_BROWSER_LOCAL=1` (needs Google Chrome installed; the profile folder lives in the app data dir).
   - Neither: the stand-in pages run, with no key.
3. No UI wiring: `apps/web/src/app/slots.ts` loads `ui/index.ts` (panel, step renderers, settings) once the id is in `app.config.ts`.
4. The preamble and the eight `browser_*` tools come from the manifest; nothing to add by hand.
5. Run:
   ```bash
   pnpm install
   pnpm vitest --run capabilities/browser
   pnpm --filter @polly-kit/cap-browser typecheck
   ```
6. Tell the user that typing a password or card details, clicking or pressing Enter on anything that would pay, buy, order, book, send, post, delete, submit, sign up or confirm, and (with local Chrome) opening a localhost or private-network address will always ask them first.
