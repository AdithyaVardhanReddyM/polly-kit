<div align="center">

<img src="docs/media/banner.png" alt="Polly Kit: the Kiro starter for agent apps" width="100%">

<h3>Build apps where your own coding agent does the work.<br>Kiro sets them up, grows them, and runs inside them.</h3>

<p>
  <a href="#quick-start"><b>Quick start</b></a> ·
  <a href="#try-it-in-60-seconds"><b>Try it</b></a> ·
  <a href="#how-it-works"><b>How it works</b></a> ·
  <a href="#capabilities"><b>Capabilities</b></a> ·
  <a href="#built-with-kiro-runs-on-kiro"><b>Kiro setup</b></a> ·
  <a href="#testing-and-scenarios"><b>Testing</b></a> ·
  <a href="#security"><b>Security</b></a>
</p>

<p>
  <a href="https://kiro.dev"><img alt="Built with Kiro" src="https://img.shields.io/badge/Built_with-Kiro-9046FF?style=for-the-badge&labelColor=16141f&logo=data:image/svg%2bxml;base64,PHN2ZyB3aWR0aD0iMjQiIGhlaWdodD0iMjQiIHZpZXdCb3g9IjAgMCAyNCAyNCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48cGF0aCBkPSJNMTguOCAwSDUuMkE1LjIgNS4yIDAgMDAwIDUuMnYxMy42QTUuMiA1LjIgMCAwMDUuMiAyNGgxMy42YTUuMiA1LjIgMCAwMDUuMi01LjJWNS4yQTUuMiA1LjIgMCAwMDE4LjggMHoiIGZpbGw9IiM5MDQ2RkYiPjwvcGF0aD48cGF0aCBkPSJNNy45NyAxNi4zNzZjLTEuNjQ0IDMuNjQyIDEuODYgNC41NTYgNC40NDMgMi40MjQuNzYgMi4zOSAzLjYwOC42MDcgNC42MzEtMS4yNDcgMi4yNTEtNC4wODQgMS4zNDItOC4yNDkgMS4xMDgtOS4xMDgtMS42LTUuODU5LTkuNi01Ljg2OS0xMC45NzYuMDMtLjMyMyAxLjAzMy0uMzI4IDIuMjA2LS41MDcgMy4zOTgtLjA5LjYwMS0uMTU5Ljk4NC0uMzg1IDEuNjAzLS4xMy4zNTgtLjMxLjY3OC0uNTkgMS4yLS40MzQuODA2LS4yNTYgMi4zNTEgMS45MzMgMS42MDNsLjAwMS4wMDF6IiBmaWxsPSIjZmZmIj48L3BhdGg+PHBhdGggZD0iTTEzLjgzMiAxMC4xODdjLTEuMTk3IDAtMS4zMzYtMS40MzctMS4zMzYtMi4yOTEgMC0uNzcyLjE0LTEuMzg1LjQwMy0xLjc3NWEuOTk3Ljk5NyAwIDAxLjg2LS40NmMuMzc3IDAgLjY5OC4xNTguOTMuNDU5LjI2Mi4zNC40MTEuODk1LjQxMSAxLjc3MiAwIC44NTQtLjExNiAyLjI5NS0xLjI2NyAyLjI5NWguMDAxem0zLjExNy0uMDAyYy0uMzI3IDAtLjQ5Ni0uMzE3LS40OTYtLjk0MiAwLS41OTUuMTQ1LTEuMDg2LjQ4Ni0xLjA4Ni4zMDIgMCAuNTI1LjM5NC41MjUgMS4wOTUgMCAuNjI2LS4xOC45MzMtLjUxNS45MzN6IiBmaWxsPSIjMDAwIj48L3BhdGg+PC9zdmc+"></a>
  <a href="https://github.com/AdithyaVardhanReddyM/polly-kit/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/AdithyaVardhanReddyM/polly-kit/ci.yml?branch=main&style=for-the-badge&label=CI&labelColor=16141f"></a>
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/License-MIT-6a5cf5?style=for-the-badge&labelColor=16141f"></a>
  <a href="CONTRIBUTING.md"><img alt="PRs welcome" src="https://img.shields.io/badge/PRs-welcome-6a5cf5?style=for-the-badge&labelColor=16141f"></a>
</p>

<p>
  <img alt="Node 22.22+" src="https://img.shields.io/badge/Node-22.22%2B-5FA04E?style=flat-square&logo=nodedotjs&logoColor=white">
  <img alt="pnpm 12" src="https://img.shields.io/badge/pnpm-12-F69220?style=flat-square&logo=pnpm&logoColor=white">
  <img alt="TypeScript 7" src="https://img.shields.io/badge/TypeScript-7-3178C6?style=flat-square&logo=typescript&logoColor=white">
  <img alt="ACP" src="https://img.shields.io/badge/Protocol-ACP-16141f?style=flat-square">
  <img alt="AG-UI" src="https://img.shields.io/badge/Protocol-AG--UI-16141f?style=flat-square">
  <img alt="MCP" src="https://img.shields.io/badge/Protocol-MCP-16141f?style=flat-square&logo=modelcontextprotocol&logoColor=white">
  <img alt="macOS, Windows, Linux" src="https://img.shields.io/badge/Runs_on-macOS%20%C2%B7%20Windows%20%C2%B7%20Linux-6a5cf5?style=flat-square">
  <img alt="No keys needed" src="https://img.shields.io/badge/First_run-no_keys_needed-1f7a4a?style=flat-square">
</p>

</div>

<br>

<p align="center">
  <img src="docs/media/tour.gif" alt="The practice agent's tour in the app: it thinks, makes a plan, reads a file, runs a command, asks before writing NOTES.md, shows the diff once allowed, and sums up in a table." width="100%">
  <br>
  <sub>The practice agent's tour, recorded from the real app: thinking, a plan that moves, steps, an approval, a diff and a summary. No model, no keys.</sub>
</p>

---

**Polly Kit is a template for apps built on the coding-agent CLIs people already have**: AI video and image editors, design canvases, voice assistants, ops consoles, anything where an agent does real work and the user stays in charge. Your app talks to the agent over [ACP](https://agentclientprotocol.com), shows its work through [AG-UI](https://docs.ag-ui.com) in a [CopilotKit](https://copilotkit.ai) chat, and hands it your app's own actions as [MCP](https://modelcontextprotocol.io) tools behind an approval gate.

The app has **no agent loop and no model account of its own**. [Kiro CLI](https://kiro.dev/cli) is the default agent; Claude Code, Codex, Cursor, Gemini CLI, OpenCode and Goose work too. Each runs on the user's computer with the user's own sign-in.

And it's **Kiro-first**: open the folder in [Kiro](https://kiro.dev) and it asks what you're building, writes your steering docs and first spec, adds the capabilities you need with a workflow, and builds it task by task with custom agents and guard hooks.

## Why Polly Kit

- **Runs on a fresh clone.** Every capability has a stand-in that calls nothing. `pnpm install && pnpm dev:practice` gives you the whole app end to end with no keys and no model.
- **The agent never holds your keys.** Agent CLIs start with a cleaned environment. Your app's keys stay with the server, and the agent gets tools instead of credentials.
- **Nothing risky happens behind your back.** Every app tool declares a risk. Calls, sends, payments, deletes and invites wait for a card in the chat; anything unknown asks too.
- **Swap providers with a setting, not a rewrite.** Each capability is one adapter interface with a stand-in and real providers behind it: Gemini Live or OpenAI Realtime, Daytona or E2B or exe.dev, Mem0 or Zep or Glen.
- **Any agent, one UI.** Seven agent CLIs behind one ACP client, one AG-UI mapping and one chat: messages, thinking, plans, tool steps, diffs, terminals and approvals.
- **Web, desktop and Mac.** The same React app runs in a browser, in a Tauri window with a tray and hotkey, or in a native SwiftUI shell that grows out of the MacBook notch.
- **Kiro all the way down.** Steering, specs, hooks, custom agents, workflows, Powers and two MCP servers ship in the repo, so building with Kiro is the fastest path, not an add-on.

## Quick start

### In Kiro (recommended)

1. Clone it as your app:
   ```bash
   git clone https://github.com/AdithyaVardhanReddyM/polly-kit.git my-app && cd my-app
   ```
2. Open the folder in [Kiro](https://kiro.dev) and start a chat.
3. Answer **"What are you building?"** Kiro fills in `.kiro/steering/product.md` and `tech.md`, picks the capabilities you need, adds them, and writes the first spec for your app in `.kiro/specs/`.
4. Review the spec, then build it task by task. Run onboarding again any time with `#onboard`.

> [!TIP]
> Want your app's own agent to be Kiro too? Install [Kiro CLI](https://kiro.dev/cli) and run `kiro-cli login` once. New chats use it by default.

### From a terminal

```bash
pnpm install
pnpm dev:practice   # the practice agent: scripted, no model, no keys
```

Open <http://127.0.0.1:5173>. When you're ready for a real agent:

```bash
pnpm dev            # Kiro CLI if installed, else the first agent CLI it finds
```

Requires **Node 22.22+** and **pnpm 12** (`corepack enable` picks the pinned version). `uv` is only needed for the vendored `acp-app-kit` Power's MCP server.

## Try it in 60 seconds

On the practice agent, click a starter or type one of these. Each plays one scripted turn so you can see every part of the chat without spending anything.

| Type | You'll see |
| --- | --- |
| `Tour: show me every part of a turn` | Thinking, a plan that moves, a read, a command, an approval, a diff and a summary table |
| `Plan a small change` | The plan strip filling in, cell by cell |
| `Tool: list the files` | A command step with its output in the terminal block |
| `Write notes.md` | An approval card; Allow shows the diff, Reject fails the step |
| `Think` | A thinking step |
| `Slow`, then <kbd>Esc</kbd> | A long turn you stop; messages typed meanwhile queue up for the next turn |
| `apptool notes_add {"text":"Call the plumber"}` | Your app's own tool called over MCP, through the gate |

Keyboard: <kbd>⌘</kbd><kbd>⇧</kbd><kbd>O</kbd> new chat · <kbd>⌘</kbd><kbd>,</kbd> Settings · <kbd>⌘</kbd><kbd>.</kbd> side panel · <kbd>/</kbd> write · <kbd>Esc</kbd> stop (<kbd>Ctrl</kbd> on Windows and Linux).

## Screenshots

<table>
  <tr>
    <td width="50%"><img src="docs/media/approval.png" alt="A permission card in the chat: the agent wants to write NOTES.md, with Allow, Always allow and Reject."><br><sub><b>Approvals</b> where the action would happen, with a dithered band and one ink button.</sub></td>
    <td width="50%"><img src="docs/media/tour.png" alt="A finished turn: steps folded to one summary line, the diff of NOTES.md, and a summary table."><br><sub><b>A finished turn</b>: steps fold to one line, edits show as diffs, replies render tables and code.</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/media/empty.png" alt="An empty chat with a dithered field, the app's diamond mark and four starter prompts."><br><sub><b>First run</b>: starters for the practice agent, or your app's own from <code>app.config.ts</code>.</sub></td>
    <td width="50%"><img src="docs/media/settings.png" alt="Settings: agent CLIs with their logos and install state, model and effort, safety and keys."><br><sub><b>Settings</b>: pick the agent, model and effort; keys stay on this computer.</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/media/panel-memory.png" alt="The Memory side panel listing entries in sections."><br><sub><b>Capability panels</b>: each capability can add a side panel, settings, step renderers and cards.</sub></td>
    <td width="50%"><img src="docs/media/notch.png" alt="The macOS notch surface: a compact chat growing from an ink bar at the top of the screen."><br><sub><b>The macOS shell</b>: the same app in a panel that grows out of the notch.</sub></td>
  </tr>
</table>

## How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/architecture-dark.svg">
  <img src="docs/media/architecture-light.svg" alt="Architecture: the browser, desktop and macOS shells host apps/web, which talks AG-UI to apps/server on 127.0.0.1. The server holds packages/acp, packages/agui, packages/app-tools and the capabilities; it drives the agent CLI over ACP on stdio, and the agent calls the app's tools over MCP. Capabilities run on stand-ins until a key is set." width="100%">
</picture>

| Part | What it does |
| --- | --- |
| [`apps/web`](apps/web) | React 19 + CopilotKit headless. Chat with a render registry for tool steps, diffs, terminals, the plan strip, approval cards, capability panels and Settings. One token file for the whole look. |
| [`apps/server`](apps/server) | Node on `127.0.0.1` with a token per launch. Conversations (saved across restarts), settings and keys, capability routes, the events socket, an MCP relay so remote servers' keys stay here, and the built web app for the shells. |
| [`packages/acp`](packages/acp) | The ACP client: the harness table, sessions, streaming, cancel, permission asks, the practice agent, a wire tap, and `harnessEnv()`, which cleans the agent's environment. |
| [`packages/agui`](packages/agui) | ACP updates → AG-UI events and messages, plus the chat blocks the UI draws. |
| [`packages/app-tools`](packages/app-tools) | Your app's actions as a stdio MCP server the agent connects to, with the approval gate on the server side. |
| [`packages/capability-kit`](packages/capability-kit) | `defineApp`, `defineCapability`, provider picking and `asData()`. |
| [`capabilities/*`](capabilities) | Sandbox, voice, phone, browser, memory, integrations. Each is an adapter, a stand-in, real providers, agent tools, server routes and UI. |
| [`shells/desktop`](shells/desktop) | Tauri v2: window, tray, global hotkey, file picker and mic, with the server as a sidecar. macOS, Windows, Linux. |
| [`shells/macos`](shells/macos) | SwiftUI + WKWebView: a notch panel, screen capture, Accessibility and permission walkthroughs. |
| [`tools/dev-mcp`](tools/dev-mcp) | `app-dev`, an MCP server for the agent building the app: start the stack, drive the page, screenshot, read the ACP wire, run scenarios. |

<details>
<summary><b>One turn, end to end</b></summary>
<br>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/turn-dark.svg">
  <img src="docs/media/turn-light.svg" alt="Sequence: you send a message, the web UI starts an AG-UI run, the server prompts the agent over ACP, the agent calls an app tool over MCP, the gate asks, the approval card appears, you allow it, the tool runs, the result comes back wrapped as data, and the run finishes as AG-UI events." width="100%">
</picture>
</details>

## Capabilities

Each capability is a code package (`capabilities/<id>/`) and a Kiro Power (`powers/<id>/`). It runs on its stand-in until you add a key. In Kiro, say **"add voice"** to run the `add-capability` workflow. By hand, add the id to `capabilities` in [`app.config.ts`](app.config.ts). Delete both folders to remove one.

| Capability | Default provider | Also | Agent tools | Asks first for |
| --- | --- | --- | --- | --- |
| **Sandbox**: a cloud computer for the agent | Daytona | E2B, exe.dev | `sandbox_run`, `sandbox_read_file`, `sandbox_write_file` | nothing by default; "Ask before every change" covers writes |
| **Voice**: talk to the agent | Gemini Live | OpenAI Realtime | the voice model gets `tell_agent`, `check_work`, `answer`, `stop_work` | it can't approve calls, sends or browser actions |
| **Phone**: the agent places calls | ElevenLabs + Twilio | | `place_call`, `get_call` | every call, with the brief you can edit |
| **Browser**: the agent browses | Browserbase | local Chrome (Playwright) | `browser_open`, `_snapshot`, `_click`, `_type`, `_press`, `_scroll`, `_back`, `_screenshot` | pay, buy, send, post, delete, subscribe; Enter that submits a form; typing into password or card fields; opening local addresses |
| **Memory**: remembers across chats | file memory | Mem0, Zep, Glen | `remember`, `recall`, `update_memory`, `forget_memory`, `write_journal` | nothing by default |
| **Integrations**: connected apps | Composio | | `app_list`, `app_find_actions`, `app_run` | sends, invites, sharing, access changes, deletes |

```ts
// app.config.ts: the one switchboard
export default defineApp({
  name: "My App",
  tagline: "An agent app built with Kiro",
  capabilities: ["memory", "voice"],
  defaultHarness: "kiro",
  starters: [{ label: "Explain this project", prompt: "Read this project and explain what it does." }],
});
```

<details>
<summary><b>Anatomy of a capability</b></summary>

```
capabilities/<id>/
  capability.ts      manifest: secrets, providers, stand-in, tools, routes, preamble
  src/adapter.ts     the one interface the app talks to
  src/standin.ts     works with no key
  src/<provider>.ts  real providers, loaded only when chosen
  src/tools.ts       the agent's tools, each with a risk: read, write or ask
  ui/index.ts        side panel, settings, step renderers and approval cards
  test/              stand-in tests and a guard that fails if a real key is set
powers/<id>/         Kiro's knowledge of it: steering, skill, workflow step
```
</details>

## Agents

| | Agent | Launch | Sign in |
| --- | --- | --- | --- |
| <img src="apps/web/public/logos/harness/kiro.svg" width="20" alt=""> | **Kiro CLI** (default) | `kiro-cli acp` | `kiro-cli login` |
| <img src="apps/web/public/logos/harness/claude-code.svg" width="20" alt=""> | Claude Code | `npx -y @agentclientprotocol/claude-agent-acp` | `claude auth login` |
| <img src="apps/web/public/logos/harness/codex.svg" width="20" alt=""> | Codex | `npx -y @agentclientprotocol/codex-acp` | `codex login` |
| <img src="apps/web/public/logos/harness/cursor.svg" width="20" alt=""> | Cursor CLI | `agent acp` | `agent login` |
| <img src="apps/web/public/logos/harness/gemini.svg" width="20" alt=""> | Gemini CLI | `gemini --acp` | `gemini` |
| <img src="apps/web/public/logos/harness/opencode.svg" width="20" alt=""> | OpenCode | `opencode acp` | `opencode auth login` |
| <img src="apps/web/public/logos/harness/goose.svg" width="20" alt=""> | Goose | `goose acp` | `goose configure` |

The table lives in [`packages/acp/src/harnesses.ts`](packages/acp/src/harnesses.ts) as data: command, install line, sign-in, provider key, and how model and effort are set. Adding an agent is one row.

## Built with Kiro, runs on Kiro

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/kiro-loop-dark.svg">
  <img src="docs/media/kiro-loop-light.svg" alt="The Kiro loop: open in Kiro and a hook asks what you're building; steering fills in; capabilities are added by a workflow; a first spec is written; the app is built task by task with custom agents and guard hooks." width="100%">
</picture>

| Folder | What's in it |
| --- | --- |
| [`.kiro/steering/`](.kiro/steering) | `product.md` and `tech.md` (filled on first run), `structure.md`, one doc per area that loads when you open its files, a stub per Power, and `onboard.md` |
| [`.kiro/specs/`](.kiro/specs) | The spec this template was built from; your app's first spec lands next to it |
| [`.kiro/agents/`](.kiro/agents) | `builder` (default), `ui`, `harness`, `capabilities`, `ship`. Each has its own prompt, tools and permissions; none can push, deploy, rewrite shared history or write secrets |
| [`.kiro/hooks/`](.kiro/hooks) | First-run onboarding, a shell guard, a secrets guard, a stand-in guard, related tests after edits and spec tasks, and a finish check before "done". All tested with `node --test` |
| [`.kiro/workflows/`](.kiro/workflows) | `add-capability`, `new-feature` (spec, build, test, screenshot, review) and `harness-matrix` (the app against every agent CLI) |
| [`.kiro/settings/`](.kiro/settings) | `mcp.json` with `acp` (from the acp-app-kit Power) and `app-dev`; `builder` as the default agent |
| [`powers/`](powers) | One Power per capability and shell, plus `acp-app-kit`: steering, skills, MCP tools and the workflow step that adds it |

## Project layout

```
polly-kit/
├─ app.config.ts            name, capabilities, default agent, starters
├─ apps/
│  ├─ web/                  React app (the UI every shell shows)
│  └─ server/               local server: conversations, settings, capability routes
├─ packages/
│  ├─ acp/                  ACP client, harness table, practice agent, wire tap
│  ├─ agui/                 ACP → AG-UI
│  ├─ app-tools/            app actions as an MCP server, the approval gate
│  └─ capability-kit/       defineApp, defineCapability, providers, asData
├─ capabilities/            sandbox · voice · phone · browser · memory · integrations
├─ shells/
│  ├─ desktop/              Tauri v2
│  └─ macos/                SwiftUI + WKWebView, KitCore tests
├─ tools/dev-mcp/           app-dev MCP server and scenarios
├─ powers/                  Kiro Powers
├─ .kiro/                   steering, specs, agents, hooks, workflows, settings
└─ docs/                    contracts and README media
```

## Configuration

Every value is optional. Copy [`.env.example`](.env.example) to `.env`; keys can also be saved in Settings (a key in the environment wins).

| Variable | What it does |
| --- | --- |
| `APP_PORT` | Server port, default `8787` |
| `APP_TOKEN` | The token for this launch; made fresh if unset |
| `APP_DATA_DIR` | Where settings, keys and capability data live (mode `0700`) |
| `APP_WORKDIR` | Where the agent works; never inside the data folder |
| `APP_DEFAULT_HARNESS` | `kiro`, `claude-code`, `codex`, `cursor`, `gemini`, `opencode`, `goose` or `fake` |
| `APP_STANDINS` | `all` (or `1`) forces every capability onto its stand-in; a list like `phone,browser` forces only those |
| `APP_ACP_TAP=1` | Record the ACP wire for debugging |
| Provider keys | `DAYTONA_API_KEY`, `E2B_API_KEY`, `EXE_TOKEN`, `GEMINI_API_KEY`, `OPENAI_API_KEY`, `ELEVENLABS_API_KEY`, `TWILIO_*`, `BROWSERBASE_API_KEY`, `MEM0_API_KEY`, `ZEP_API_KEY`, `GLEN_*`, `COMPOSIO_API_KEY` |

## Scripts

| Command | What it does |
| --- | --- |
| `pnpm dev:practice` | Server and web on the practice agent, every capability on its stand-in. No CLI, no keys, no network |
| `pnpm dev` | Server and web on your agent: the one chosen in Settings, else `APP_DEFAULT_HARNESS`, else Kiro CLI if installed, else the first agent CLI found |
| `pnpm check` | Typecheck, every suite on stand-ins, and the Kiro hook tests |
| `pnpm test` / `pnpm typecheck` | One of the above |
| `pnpm build` | Build the web app |
| `pnpm start` | Build the web app and serve it from the server |
| `pnpm media` | Re-shoot the README screenshots and tour GIF (needs Chrome and ffmpeg, and `pnpm dev:practice` running) |
| `pnpm diagrams` | Redraw the README diagrams |

## Testing and scenarios

Every suite runs on stand-ins; a guard in each capability fails the run if a real key is in the environment. CI runs typecheck, tests, the hook tests and the web build on Ubuntu and macOS, and the macOS shell's KitCore tests.

**Scenarios** are end-to-end scripts the `app-dev` MCP server runs against a real server on stand-ins. In Kiro, ask the agent to "run the scenarios", or run one with the `scenario_run` tool.

| Scenario | What it proves |
| --- | --- |
| [`first-run-chat`](tools/dev-mcp/scenarios/first-run-chat.json) | A fresh server answers a first message, saves the conversation, and the ACP wire shows the turn |
| [`tour-allow`](tools/dev-mcp/scenarios/tour-allow.json) | The tour waits on its write; allowing it finishes the turn with the diff and the summary |
| [`tour-reject`](tools/dev-mcp/scenarios/tour-reject.json) | Saying no fails the step and nothing is written |
| [`approval-allow`](tools/dev-mcp/scenarios/approval-allow.json) | A write waits on approval; allowing it finishes the turn |
| [`app-tool-notes`](tools/dev-mcp/scenarios/app-tool-notes.json) | An app tool goes through the gate: one card, then the note is added |
| [`cancel-slow`](tools/dev-mcp/scenarios/cancel-slow.json) | A slow turn stops with stop reason `cancelled` |
| `panel-*` | Each capability's side panel opens on its stand-in with no console errors |

<details>
<summary><b>What has been checked, and what hasn't</b> (December 2026, macOS)</summary>

| Part | Checked with |
| --- | --- |
| `packages/acp` | The practice agent: reply, thought, plan, tool, permission allow, reject and cancel, empty, error, auth, crash, slow and cancel, the tour; a real `kiro-cli acp` probe (no prompt) |
| `packages/agui` | Unit tests, and the event stream checked by AG-UI's own client |
| `packages/app-tools` | Gate cases, including fail-closed and asks cancelled at turn end; the stdio MCP server through a real MCP client |
| `apps/server`, `apps/web` | Server tests; the README screenshots and GIF are taken from the running app |
| Each capability | Its stand-in, with the key guard |
| `tools/dev-mcp` | Unit tests; stack up, page, state and screenshot against the real app |
| `.kiro/hooks` | `node --test` block and allow cases |
| `shells/desktop` | Debug build and launch on macOS |
| `shells/macos` | `xcodebuild` Debug build; KitCore tests on JSON fixtures |

Not checked: real turns on every agent CLI, and real calls to Daytona, E2B, exe.dev, Gemini, OpenAI, ElevenLabs, Twilio, Browserbase, Mem0, Zep, Glen or Composio (each is written against its current SDK and docs). Also not checked: anything on Windows (CI covers Linux and macOS); the desktop shell on Linux, its release build and mic prompt; the macOS app at run time; Kiro hooks and workflows inside the IDE.
</details>

## Security

The server listens on `127.0.0.1` only and needs a token per launch on every route and socket. Agent CLIs start with a cleaned environment, and remote MCP servers that need a key are reached through the server's relay, so the agent never sees your app's keys. Saved keys live in a file only you can read. Risky tools ask first, unknown risk asks, and asks die with their turn. Outside text reaches the agent as data. See [SECURITY.md](SECURITY.md) for the full model, its limits, and how to report a problem privately.

## Tech stack

<p>
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white">
  <img alt="Node.js" src="https://img.shields.io/badge/Node.js-5FA04E?style=for-the-badge&logo=nodedotjs&logoColor=white">
  <img alt="React" src="https://img.shields.io/badge/React_19-20232A?style=for-the-badge&logo=react&logoColor=61DAFB">
  <img alt="Vite" src="https://img.shields.io/badge/Vite-646CFF?style=for-the-badge&logo=vite&logoColor=white">
  <img alt="CopilotKit" src="https://img.shields.io/badge/CopilotKit-6766FC?style=for-the-badge">
  <img alt="Hono" src="https://img.shields.io/badge/Hono-E36002?style=for-the-badge&logo=hono&logoColor=white">
  <img alt="Zod" src="https://img.shields.io/badge/Zod-3E67B1?style=for-the-badge&logo=zod&logoColor=white">
  <img alt="pnpm" src="https://img.shields.io/badge/pnpm-F69220?style=for-the-badge&logo=pnpm&logoColor=white">
  <img alt="Vitest" src="https://img.shields.io/badge/Vitest-6E9F18?style=for-the-badge&logo=vitest&logoColor=white">
  <img alt="Playwright" src="https://img.shields.io/badge/Playwright-2EAD33?style=for-the-badge">
  <img alt="Tauri" src="https://img.shields.io/badge/Tauri_2-24C8D8?style=for-the-badge&logo=tauri&logoColor=white">
  <img alt="Rust" src="https://img.shields.io/badge/Rust-000000?style=for-the-badge&logo=rust&logoColor=white">
  <img alt="Swift" src="https://img.shields.io/badge/SwiftUI-F05138?style=for-the-badge&logo=swift&logoColor=white">
  <img alt="GitHub Actions" src="https://img.shields.io/badge/GitHub_Actions-2088FF?style=for-the-badge&logo=githubactions&logoColor=white">
</p>

<p>
  <img alt="Gemini Live" src="https://img.shields.io/badge/Gemini_Live-8E75B2?style=flat-square&logo=googlegemini&logoColor=white">
  <img alt="OpenAI Realtime" src="https://img.shields.io/badge/OpenAI_Realtime-000000?style=flat-square">
  <img alt="ElevenLabs" src="https://img.shields.io/badge/ElevenLabs-000000?style=flat-square&logo=elevenlabs&logoColor=white">
  <img alt="Twilio" src="https://img.shields.io/badge/Twilio-F22F46?style=flat-square">
  <img alt="Daytona" src="https://img.shields.io/badge/Daytona-1E1E1E?style=flat-square">
  <img alt="E2B" src="https://img.shields.io/badge/E2B-FF8800?style=flat-square">
  <img alt="exe.dev" src="https://img.shields.io/badge/exe.dev-16141f?style=flat-square">
  <img alt="Browserbase" src="https://img.shields.io/badge/Browserbase-F03603?style=flat-square">
  <img alt="Chrome" src="https://img.shields.io/badge/Chrome-4285F4?style=flat-square&logo=googlechrome&logoColor=white">
  <img alt="Mem0" src="https://img.shields.io/badge/Mem0-16141f?style=flat-square">
  <img alt="Zep" src="https://img.shields.io/badge/Zep-7B61FF?style=flat-square">
  <img alt="Glen" src="https://img.shields.io/badge/Glen-16141f?style=flat-square">
  <img alt="Composio" src="https://img.shields.io/badge/Composio-16141f?style=flat-square">
</p>

## Contributing

Issues and pull requests are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md): the rules of the road (stand-ins first, keys out of the agent, a risk on every tool, one look), how to add a provider, a capability or an agent CLI, and what a good pull request includes.

## License

[MIT](LICENSE). Agent logos in `apps/web/public/logos/harness/` come from [Lobe Icons](https://github.com/lobehub/lobe-icons) (MIT) and belong to their owners.

## Credit

The lessons here come from building [Polly](https://github.com/AdithyaVardhanReddyM), a macOS app where your own coding agents work as staff in a 3D office.
