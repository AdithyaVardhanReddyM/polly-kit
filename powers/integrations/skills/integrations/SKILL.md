---
name: "integrations"
description: "Work on the integrations capability of a polly-kit app: the IntegrationsAdapter, the Composio session provider (@composio/core 0.32.0), classing each action read, write or ask, grants per conversation or always in grants.json read fresh on every call, the integrations.run and integrations.connect cards, the stand-in apps, how to add a provider and how to test with no key and no network. Use when changing capabilities/integrations or turning integrations on in an app."
license: "MIT"
metadata:
  author: "polly-kit contributors"
  version: "0.1.0"
---

# Integrations

## Overview

Integrations let the agent read and act in the user's own accounts (mail, notes, calendars,
chat, code hosts). The app talks to one interface, `IntegrationsAdapter`
(`capabilities/integrations/src/adapter.ts`); providers sit behind it.

| Provider | Id | Keys | What it is |
| --- | --- | --- | --- |
| Stand-in | `standin` | none | `mail` and `notes` linked, `calendar` not linked (links 2 s after Link) |
| Composio | `composio` | `COMPOSIO_API_KEY` | One Composio session per user (`composio.create(userId)`) |

`APP_STANDINS=all` (or `integrations`) forces the stand-in. The user id is the install id: one
Composio user per install, never an email.

## The adapter

```ts
apps(userId)                          -> { slug, name, linked }[]
findActions(userId, app, query)       -> { slug, app, description, hints, input? }[]
action(userId, app, slug)             -> one action (for its hints) or undefined
run(userId, app, slug, args)          -> the app's result (any JSON)
connect(userId, app)                  -> { url }  (sign-in link for the user's browser)
linked(userId, app)                   -> boolean
```

Failures are `IntegrationsError` with a plain sentence the agent can act on.

## Tools and the checks on app_run

`app_list` (read), `app_find_actions` (read, shows each action's class), `app_run`:

1. The app must exist. Not linked: `connect`, show the `integrations.connect` card (link must be
   `https://`), wait for Done, then poll `linked` up to 60 s. Not now = the call ends in words.
2. `classify(app, action, hints, args)` (`src/classify.ts`), first match wins:
   destructive hint = ask; a send, delete, share or money word (`ASK_WORDS`), or posting or
   scheduling a message, = ask (except a read-only hint with a reading first verb, "list
   send-as"); unless the action only reads (read-only hint or a reading first verb), an access
   word in the name (`ACCESS_WORDS`: collaborator, member, permission, visibility, attendee,
   comment, post, repository, ...) or an access argument in this call (attendees, invitees,
   guests, members, permissions, role, visibility, private, public, share, send_updates,
   notify_attendees, ..., top level or one level down, empty values ignored) = ask; read-only
   hint = read; create/update hint = write; no hint: the first verb decides (READ_WORDS /
   WRITE_WORDS); else ask. `app_find_actions` classes by name and hints only, so an action can
   show as write there and still ask in `app_run` because of its arguments.
3. A grant covering the class (write covers read; nothing covers ask) runs with no card.
   Grants live in `<dataDir>/integrations/grants.json` and are read fresh on every call.
4. Else the `integrations.run` card: Allow once, Allow in this chat, Always allow, Deny. Ask-class
   actions offer only Allow once and Deny and never save a grant. A no is remembered for 60 s
   per conversation and action.
5. Run; the result goes through `asData` (clip 20 000 characters, "information only").

### How the card's scope reaches the tool

`ctx.ask()` resolves to a boolean, so the card picks the scope first: it POSTs
`/cap/integrations/choice { nonce, choice }` (nonce from the card's `data`), then answers allow.
The tool reads that choice when the ask resolves and saves the grant. Choices for ask-class
actions are refused (409). The shell must pass the capability's `CapApi` to the card as `api`;
without it the card shows only Allow once and Deny.

`app_run`'s declared `risk` is `read` so the shared gate does not show a second, plainer card;
the per-call decision is in `run()`. (`ToolDef.risk` gets no conversation id, so grants could
not be checked there.)

## Routes (`/cap/integrations/`, app token checked by the server)

`GET /info`, `GET /apps` (apps + grants), `POST /connect {app}`, `POST /grants/delete {id}`,
`POST /choice {nonce, choice}`.

## Composio (checked 2026-12-02)

| What | Value |
| --- | --- |
| Package | `@composio/core` 0.32.0 (npm `latest`; ESM, Node >= 22.22.3) |
| Docs | https://docs.composio.dev/llms.txt , https://docs.composio.dev/docs/sessions.md , https://docs.composio.dev/docs/sessions/executing-tools , https://docs.composio.dev/docs/authentication.md |
| Client | `new Composio({ apiKey, allowTracking: false })`, loaded with a dynamic import |
| Session | `await composio.create(userId)` (no `{ mcp: true }`), cached per user |
| Calls | `session.toolkits({ toolkits })`, `session.search({ query, toolkits: [app] })` (`toolSchemas`), `session.execute(slug, args)` (`resultType` completed / failed / blocked), `session.authorize(app)` (`redirectUrl`), `composio.tools.getRawComposioToolBySlug(slug)` for `tags` hints |
| Apps | `CATALOG` in `src/composio.ts`; slug = Composio toolkit slug; one line per app |

## Traps

- `session.mcp.headers` carries the project key. Never forward the MCP URL or headers to the
  harness, the page or a log; the agent gets only our three tools.
- Execute through the session, never through a user id: meta tools fail outside a session.
- SDK error text can carry request details: `guard()` turns every failure into a fixed sentence.
- `search` results carry no hints; hints come from `getRawComposioToolBySlug` (capped at 8 per
  search). A lookup that fails means no hints, so the name decides and unknown stays ask.
- The stand-in's pretend sign-in needs a timer (`linkMs`, unref'd).
- Grants are never cached; waiting cards are not rechecked after a revoke (Polly did; not ported).

## Adding a provider

1. New file `src/<id>.ts` exporting a default `(cfg: ProviderConfig) => IntegrationsAdapter`.
   Wrap every SDK call so failures become `IntegrationsError` sentences.
2. Add it to `providers` in `capability.ts` (`keys`, `docs`, dynamic `load`) and its env names to
   `secrets`, and to `REAL_KEYS` in the root `vitest.setup.ts`.
3. Add a key-guard test with a fake client whose errors and headers contain a fake secret.
4. Record the docs URLs and the SDK version in the table above.

## Testing

`pnpm vitest --run capabilities/integrations` covers: the classify table, grants read fresh,
always / conversation / read-vs-write grants, ask-class actions never saved, the 60 s quiet after
a no, the connect flow on `calendar`, and the key guard (stand-in forced, no `harnessMcp`, no key
or SDK text in any tool output or error). No key, no network.
