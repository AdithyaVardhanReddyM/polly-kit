---
inclusion: fileMatch
fileMatchPattern: ["apps/web/**", "capabilities/*/ui/**"]
---

# Web UI (`apps/web`)

Written from `.kiro/specs/starter-template/design.md`, `docs/contracts.md` and the UI rules of the app this template's lessons come from, 2026-12-02.

## Look

A light, professional work app: neutral surfaces, hairline edges, one sans type family, one accent used sparingly.

- **Tokens only.** Every colour, radius and shadow is a CSS variable from `apps/web/src/theme/tokens.css`: `--pk-font`, `--pk-bg`, `--pk-surface`, `--pk-surface-2`, `--pk-border`, `--pk-text`, `--pk-text-muted`, `--pk-accent`, `--pk-accent-soft`, `--pk-green-soft`, `--pk-yellow-soft`, `--pk-blue-soft`, `--pk-danger`, `--pk-danger-soft`, `--pk-radius` (12px), `--pk-radius-sm` (8px), `--pk-shadow`. A hex colour anywhere else is a bug (the `check-rules` hook flags it).
- **Light theme only.** No dark styles, no theme variants.
- **No status dots and no pulsing.** State is a word, and only when something is wrong ("Offline", "Not signed in"). Nothing says "Online". No `@keyframes` named pulse, blink or ping.
- **One main button per surface** (accent fill). Everything else is a bordered or text button. Hover changes fill only; no bounce or scale.
- Radii: 8px for buttons, inputs and tabs; 12px for cards. Pills only for counts.
- Type: `--pk-font` (Urbanist, system sans fallback). Weights 400 to 700; 600 for labels and titles. No serif or italic. Never load fonts from the internet.
- No gradients on text, sparkles, decorative glows or toy-like shapes.

## Layout

Three parts: the conversation list, the chat, and one side panel slot that capabilities fill. `apps/web/src/app/slots.ts` loads `capabilities/<id>/ui/index.ts` for each capability in `app.config.ts`; nothing is edited by hand.

## Chat

- CopilotKit headless: the `/v2` provider pointed at the local runtime URL, `useAgent`, `useRenderToolCall`, `useRenderActivityMessage`. No `react-ui`, no CopilotKit stylesheet.
- A step arrives as a tool call named `acp_<kind>` whose arguments are the whole step JSON; the render registry draws it by name. A plan arrives as an activity of type `PLAN`. Capability tools render through `ui.renderers` keyed by tool name.
- Approvals arrive as CUSTOM `approval.requested`; draw the card (or the capability's `ui.cards[approval.card]`) and answer through `POST /api/approvals/:id`.
- Steps left open when a turn ends show as failed. Failed steps stay visible.
- Diffs: harnesses often send only the changed part of a file, so show no line numbers.
- Agent-written HTML renders only in `<iframe sandbox>` with no network.

## Dev hook

Dev builds expose `window.__app = { ready, state(), go(route) }` (`state()` returns `{ route, conversationId, items, approvals, panel }`). app-dev reads it (#dev-mcp). Keep it small and never put secrets in it.

## Tests

- vitest for the render registry and chat blocks (pure `.ts` beside the component, tests in `__tests__/`): `pnpm --filter @polly-kit/web test`.
- Look at the change: `stack_up`, `page_open`, `screenshot` through app-dev, and read the picture before calling it done.
