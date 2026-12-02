---
name: "browser"
description: "Work on the polly-kit browser capability: the BrowserAdapter (open, accessibility snapshot with refs e1..eN, click, type, press, scroll, back, screenshot, close), the stand-in pages, Browserbase over CDP and local Chrome through playwright-core, the password, sensitive-field, danger-word and private-host risk table, and how to add a provider or test it. Use when changing capabilities/browser or adding a browser provider."
license: "MIT"
metadata:
  version: "0.1.0"
---

# Browser capability

## Overview

The agent gets eight tools: `browser_open`, `browser_snapshot`, `browser_click`,
`browser_type`, `browser_press`, `browser_scroll`, `browser_back`, `browser_screenshot`.
Each conversation has its own tab. The app reads pages as an accessibility outline:

```
Page: Sign in
URL: https://standin.test/form
- heading "Sign in" [ref=e1]
- textbox "Email" (email) value="" [ref=e2]
- textbox "Password" (password) [ref=e3]
- button "Submit" [ref=e4]
```

Refs are `e1`..`eN` in document order, at most 250 nodes (`MAX_NODES`), and are valid until the
next snapshot or navigation. Password values are never printed. Every tool result that holds
page text goes through `asData("browser", ...)`.

## Providers

| Id | Chosen when | Package (pinned) | Docs (checked 2026-12-02) |
| --- | --- | --- | --- |
| `browserbase` | `BROWSERBASE_API_KEY` set | `@browserbasehq/sdk` 2.30.0 + `playwright-core` 1.65.2 | https://docs.browserbase.com/welcome/quickstarts/playwright.md , https://docs.browserbase.com/platform/browser/getting-started/manage-browser-session.md |
| `local` | `APP_BROWSER_LOCAL=1` | `playwright-core` 1.65.2 | https://playwright.dev/docs/browsers , https://playwright.dev/docs/aria-snapshots |
| `standin` | no key, or `APP_STANDINS` forces it | none | (built in) |

Local Chrome has no key, so it is opt-in through `APP_BROWSER_LOCAL`; otherwise a fresh
checkout would launch Chrome on first use. `APP_BROWSER_HEADLESS=1` runs it headless.

### How the real providers work

- `src/playwright-page.ts` holds all page logic. Snapshots call
  `page.ariaSnapshotJSON({ mode: "ai" })`; its nodes carry Playwright refs, which we renumber to
  `e1..eN` and act on with `page.locator("aria-ref=<playwright ref>")`. Layout roles
  (`generic`, `none`, `presentation`) with no name are skipped and their children moved up.
- The aria tree has no input type, so field kinds come from one `evaluate` per field (up to 60
  per snapshot), and again live in `describe(ref)` before a type.
- Browserbase: `sessions.create({ keepAlive: false, api_timeout: 1800, userMetadata: { installId } })`,
  then `chromium.connectOverCDP(session.connectUrl)`, reusing `contexts()[0].pages()[0]`.
  Close does `browser.close()` and `sessions.update(id, { status: "REQUEST_RELEASE" })`.
- Local: `chromium.launchPersistentContext(<dataDir>/browser-profile, { channel: "chrome" })`
  (a persistent context is how Playwright keeps a profile folder), one page per conversation,
  the context closes with the last tab.

## Risk

`src/risk.ts`, tested by a table in `test/risk.test.ts`:

| Action | Risk |
| --- | --- |
| type into a `password` field, or one whose label or attributes look like a card number, security code (CVC), password or SSN | ask |
| click on a label with a danger word (`DANGER_WORDS`, any case, with forms like "payment", "booking", "resend", "sign up") | ask |
| click on an unlabeled button, link or menu item inside a form | ask |
| Enter / NumpadEnter on an element whose label has a danger word | ask |
| Enter in a text input, textarea or editable area inside a form: the form's submit button decides (danger word, missing or unlabeled: ask) | ask or write |
| Enter in a textarea or editable area with no form | ask |
| open a localhost or private-network address with local Chrome | ask |
| anything else that changes the page (click, type, press) | write |
| open (otherwise), snapshot, scroll, back, screenshot | read |

The danger words are pay, checkout, purchase, order, buy, confirm, submit, send, post, publish,
book, reserve, reply, share, place, delete, remove, transfer, subscribe, sign, agree and accept.
Whole words only, so "Sender", "Ordering guide" and "Bookmark" stay plain; "Sign in", "Sign out"
and "Sign on" are navigation.

The gate's per-call `risk(input)` only sees the tool input, not the conversation, so it cannot
look up what a ref points at. Click, type and press are declared `write` and call `ctx.ask`
themselves when the table says ask. `browser_open` is the exception: its `risk(input)` reads the
URL and says ask for a private host when the provider is `local` (a cloud browser cannot reach
those). With Settings › Safety › "Ask before every change" on, a risky click asks twice.

## Traps

- A CDP socket with no traffic closes after 10 minutes; we ping every 4 minutes
  (`HEARTBEAT_MS`) and release a session after 10 idle minutes (`IDLE_MS`).
- With `keepAlive: false` a dropped connection ends the cloud session; open again.
- Hitting the plan's concurrency or create-per-minute limit returns 429 from `sessions.create`.
- The docs spell the timeout `api_timeout` (snake case); the SDK type agrees.
- Creating a new context on Browserbase loses the session's settings; reuse the default one.
- Playwright refs go stale after navigation; the tools tell the agent to snapshot again.
- Enterprise Chrome policies can block Playwright from driving the installed Chrome.
- Enter in a plain field of a form presses the form's submit button, so it asks when that
  button says "Pay" or has no label, even though the field itself is harmless.

## Add a provider

1. Add `src/<id>.ts` exporting `create<Id>(cfg: ProviderConfig): BrowserAdapter`. If it drives
   a playwright-core `Page`, extend `PlaywrightBrowser` and implement `openPage`, `release` and
   optionally `touch`.
2. Add it to `providers` in `capability.ts` with its env key names and a dynamic `import()`.
3. Add its key to `secrets` and to `REAL_KEYS` in the root `vitest.setup.ts` (owners of that file).
4. Pin its SDK with `pnpm --filter @polly-kit/cap-browser add <pkg>@<exact>` and record the
   version and doc URLs in the table above.

## Test

```bash
pnpm vitest --run capabilities/browser
pnpm --filter @polly-kit/cap-browser typecheck
APP_TEST_LOCAL_BROWSER=1 pnpm vitest --run capabilities/browser/test/local.test.ts  # installed Chrome, data: URL
```

The stand-in serves `https://standin.test/search`, `/results?q=`, `/form`, `/done`, `/list`,
`/item/<n>`, `/long` (300 rows, for the node cap), `/checkout` (card fields and a "Pay now"
button), `/chat` (a textarea with no form) and `/subscribe` (a form whose submit button has no
label); any other URL opens its home page.
Tests never create a Browserbase session.
