## What and why

<!-- One or two sentences. Link the issue or spec task. -->

## Checks

- [ ] `pnpm check` passes (typecheck, every suite on stand-ins, Kiro hook tests)
- [ ] New env vars are in `.env.example` and in the capability manifest's `secrets` (so the agent never sees them)
- [ ] New agent tools have a risk (`read`, `write` or `ask`) and a stand-in test
- [ ] Steering or Power docs updated if behaviour changed
- [ ] No keys, tokens or personal paths in the diff

## Screenshots

<!-- For UI changes: before and after, light theme. -->
