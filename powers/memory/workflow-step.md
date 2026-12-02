# add-capability: memory

What the `add-capability` workflow does when `capability` is `memory`.

1. **Enable.** Add `"memory"` to `capabilities` in `app.config.ts` (skip if it is there).
2. **Wire the UI.** In `apps/web/src/app/slots.ts`, import `{ ui }` from `@polly-kit/cap-memory/ui`
   and register `ui.panel` as the "Memory" side panel tab and `ui.settings` as the Memory section
   of Settings. Memory has no tool renderers or approval cards.
3. **Keys.** None are needed: file memory is the default and the stand-in. Ask only if the user
   wants a cloud provider (`provider` input):
   - `mem0`: `MEM0_API_KEY`
   - `zep`: `ZEP_API_KEY`
   - `glen`: `GLEN_API_KEY` and `GLEN_ORG_ID` (team memory for coding agents; say so)
   Add the names, with empty values, to `.env.example`. Never write a value.
4. **Preamble.** Nothing to do: the manifest's `preamble` tells the agent how to use memory and
   to call `recall` first.
5. **Test on stand-ins.**
   - `pnpm vitest --run capabilities/memory`
   - `pnpm --filter @polly-kit/cap-memory typecheck`
   - the core tests (`pnpm test`) with `APP_STANDINS=all`
6. **Check by hand (optional).** Start the app, ask the agent to remember something, open the
   Memory panel, edit and delete the entry, and confirm `<dataDir>/memory/default/facts.md`
   changed.

Removing memory: delete `capabilities/memory/`, `powers/memory/`, the `"memory"` line in
`app.config.ts` and its lines in `slots.ts` and `.env.example`.
