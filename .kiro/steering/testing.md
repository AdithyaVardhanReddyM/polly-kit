---
inclusion: fileMatch
fileMatchPattern: ["**/__tests__/**", "**/*.test.ts", "**/*.test.tsx", "**/test/**", "**/standin.ts", "**/fake-agent.ts", "vitest.config.ts", "vitest.setup.ts", "tools/dev-mcp/scenarios/**"]
---

# Testing

## Rules

- **Tests never need a real key, socket or network.** Every outside service has a stand-in. `vitest.setup.ts` sets `APP_STANDINS=all` and fails the run if any capability's key (any name in a manifest's `secrets`) is set in env.
- **The fake agent, not a real harness.** Core tests drive `packages/acp/src/fake-agent.ts` through the real SDK and a real child process. A real harness runs only in the opt-in probe (initialize and `session/new`, no prompt) or when the owner says so.
- **Light tests, build-critical facts.** Test what would break the app: the wire, the gate, the env deny list, provider choice, the stand-in's adapter shape. Skip snapshot tests of markup.
- **Pure logic in plain files with tests beside it** (`__tests__/` or `test/`).
- **Report what was not run.** If a check needs a real key, a real harness, a desktop build or a device, say "not run" and why; never call it passed.

## Stand-ins

| Setting | Does |
| --- | --- |
| `APP_STANDINS=all` | every capability uses its stand-in (tests, app-dev, CI) |
| `APP_STANDINS=voice,phone` | only those use stand-ins; the rest pick a real provider when its keys are set |
| unset | the provider the user chose in Settings; if one of its keys is missing, `pickProvider` throws `ProviderKeysMissing` (shown as the capability's problem in Settings), never a quiet stand-in. With none chosen: the first provider with all its keys set, else the stand-in |
| `APP_DEV_STANDINS_ONLY=1` | app-dev refuses to turn any stand-in off (set for every custom agent) |
| `APP_ALLOW_REAL=1` | the owner's explicit opt-out of that lock; never set it yourself |

`pickProvider(manifest, settings)` implements this; `standinsForced(id)` answers the first two rows.

| Capability | Stand-in |
| --- | --- |
| sandbox | in-memory files + scripted shell |
| voice | scripted transcript + 24 kHz tone |
| phone | scripted call; numbers ending `0000` do not answer, `1111` are busy |
| browser | built-in pages in memory |
| memory | file memory in a temp folder |
| integrations | two linked fake apps |
| harness | `fake` (`fake-agent.ts`): reply, think, plan, tool, write then ask, empty, fail, auth, crash, slow |

## Key guard

- The `guard-secrets` hook blocks writes whose content looks like a key (`AIza...`, `sk-...`, `xi-...`, an `AC...` SID with a token, `e2b_...`, `bb_...`, private key blocks). Test fixtures under `test/`, `tests/`, `__tests__/` or `fixtures/` may hold fake ones.
- Use obvious placeholders in tests (`"test-key"`), never something key-shaped.

## Commands

| Where | Command |
| --- | --- |
| everything | `pnpm test` (vitest) and `pnpm typecheck` |
| one folder | `pnpm vitest --run <folder>` |
| one package | `pnpm --filter <pkg> test`, `pnpm --filter <pkg> typecheck` |
| Kiro hooks | `node --test .kiro/hooks/scripts/app-hooks.test.mjs` |
| acp Power server | `uv run --script powers/acp-app-kit/mcp/test_server.py` |
| desktop | `tauri build --debug` in `shells/desktop` (build only; see its README for the exact script) |
| macOS | XCTest on `shells/macos/KitCore` fixtures |

## Beyond unit tests

- Drive the running app with app-dev (#dev-mcp): `stack_up` on stand-ins, `page_open`, `screenshot`, `agent_send`, `scenario_run`.
- `harness-matrix` workflow: the scenarios against the fake agent, and against signed-in harnesses only after the owner says yes.
