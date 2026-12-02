---
inclusion: always
---

# Rules for apps on ACP harnesses

These hold for any code that starts, talks to or tests a coding-agent CLI over ACP.

1. **No agent loop and no model calls in the app.** Work goes to the user's harness. If a
   feature seems to need a model call, it is a prompt to the harness.
2. **Advertise no fs or terminal client capability** unless the user asks for it. The harness
   then uses its own tools and asks permission through `session/request_permission`.
3. **Start every harness without the app's secrets.** Build its env from the parent env minus
   the app's own tokens and keys; keep only the key the chosen provider signs in with.
4. **Identity comes from the tool server's env, never from tool arguments.** A model can pass
   any id it likes.
5. **Every permission ask reaches the user** unless a rule the user set allows it. Never
   auto-allow execute, delete or network tools.
6. **New session per conversation start, with a start timeout.** Do not rely on resume.
7. **Kill harness processes when the app exits.** No agent keeps running on the user's account.
8. **Tests run on the fake agent.** Never on a real CLI or a real account. Report what was not
   run instead of claiming it passed.
9. **Agent-written HTML runs only in a sandboxed iframe** with no network.
10. **Map every `session/update` kind,** and treat unknown kinds and extension calls as normal,
    not as errors. Close open tool steps as failed when a turn ends.

Before writing against an ACP SDK, an adapter or a harness flag, check its current docs; the
adapters change often.
