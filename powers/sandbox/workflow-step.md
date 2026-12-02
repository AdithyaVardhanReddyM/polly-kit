# add-capability: sandbox

What the `add-capability` workflow does for the sandbox.

1. Add `"sandbox"` to `capabilities` in `app.config.ts`.
2. Keys: ask which provider the user wants, or none for the stand-in.
   - Daytona (default): `DAYTONA_API_KEY` from the Daytona dashboard (Keys).
     Optional `DAYTONA_TARGET` (region). SDK 2.x talks only to Daytona Cloud.
   - E2B: `E2B_API_KEY` (starts `e2b_`) from the E2B dashboard (Keys).
   - exe.dev: `EXE_TOKEN`, minted with
     `ssh exe.dev ssh-key generate-api-key --label=polly-kit --tag=polly-kit --exp=30d '--cmds="new,ls,ssh,rm,pause,resume"'`.
     The account needs a plan that allows standalone VMs.
   Keys go in Settings (or env). Never into `.env.example`, a test or a commit.
3. UI slots in `apps/web/src/app/slots.ts`: `panel` (files and last command) and `settings`
   from `@polly-kit/cap-sandbox/ui`. No renderers or cards.
4. Preamble: `PREAMBLE` in `capability.ts` is added to the first prompt of each session.
5. Tools on the app MCP server: `sandbox_run` (write), `sandbox_read_file` (read),
   `sandbox_write_file` (write).
6. Run `pnpm vitest --run capabilities/sandbox` and `pnpm --filter @polly-kit/cap-sandbox typecheck`.
7. Removing it: delete `capabilities/sandbox/`, `powers/sandbox/`, its line in `app.config.ts` and
   its lines in `slots.ts`, run `pnpm install`, then the whole test suite.
