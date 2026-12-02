# Security

Polly Kit runs coding agents on your computer and hands them tools that can browse, call, pay for sandboxes and send messages. Security is part of the template, not an afterthought. This page says what the template protects, what it doesn't, and how to report a problem.

## Reporting a vulnerability

Please report privately through [GitHub security advisories](https://github.com/AdithyaVardhanReddyM/polly-kit/security/advisories/new). Don't open a public issue. You'll get an acknowledgement within 72 hours and a plan within a week.

Include the version (commit), your OS, the agent CLI involved, and the smallest steps that show the problem. A wire tap (`APP_ACP_TAP=1`) helps; remove keys from it first.

## What the template protects

| Boundary | How |
| --- | --- |
| **The server is local** | It listens on `127.0.0.1` only, refuses other sites' pages (Origin check), and needs a token made fresh for each launch on every HTTP route and WebSocket. The compare is timing-safe. |
| **The agent never sees your keys** | Agent CLIs start with a cleaned environment (`harnessEnv()` in `packages/acp/src/env.ts`): every capability's secrets and anything shaped like a key or token is removed. The agent keeps only its own sign-in. |
| **Remote MCP keys stay here** | A remote MCP server that needs a key (Glen) is reached through the server's relay: the agent gets a local URL and its session's tool token, and the server adds the key on the way out to the one URL the capability declared. |
| **Keys at rest** | Keys saved in Settings go to a file only your user can read (mode `0600`, data folder `0700`). A key set in the environment wins and is never written. The API never sends a key back, only whether one is set. |
| **The agent works outside the data folder** | Its working folder is not inside the folder that holds settings and capability data. |
| **Risky actions ask first** | Every app tool has a risk: `read` runs, `write` runs (or asks, with "Ask before every change" on), `ask` always shows a card. Calls, sends, payments, deletes and sharing ask. Anything unknown asks: the gate fails closed. |
| **Asks die with their turn** | When a turn ends (finished, stopped, crashed), its waiting asks are cancelled, so a late "Allow" never runs a tool. |
| **Outside text is data** | Web pages, call transcripts, sandbox output and integration results reach the agent wrapped by `asData()`, which tells it not to follow instructions inside and can't be closed from inside. |
| **Kiro can't read your secrets** | `.kiroignore` keeps `.env` files, private keys, certificates and the app's `settings.json` out of the agent that builds the app; the guard hooks block writes to them. |
| **Stand-ins by default** | A capability with no key runs on a stand-in that calls nothing. Tests fail if a real key is in the environment. |

## Known limits

- **Prompt injection is reduced, not solved.** A page or message can still try to steer the agent; the approval gate is the backstop for anything that matters.
- **Same-user processes.** Anything running as your user can read the server's environment and the settings file. The token stops other sites and other users, not malware you already run.
- **The agent CLI's own tools** (file edits, shell commands) follow that CLI's permission rules. The app answers its permission asks with your choice, but what each CLI asks about is up to it.
- **Real providers** (Daytona, E2B, exe.dev, Gemini, OpenAI, ElevenLabs, Twilio, Browserbase, Mem0, Zep, Glen, Composio) are written against their current SDKs and docs but are not exercised in CI. Turn them on one at a time.

## In scope

The server, the packages, the capabilities, the web app, the desktop and macOS shells, and the Kiro hooks in this repo.

## Out of scope

Bugs in the agent CLIs themselves, in provider services, or in a fork's own changes.
