# polly-kit

A starter template for apps built on the coding-agent CLIs you already have. The app talks to the agent over [ACP](https://agentclientprotocol.com) and shows its work through [AG-UI](https://docs.ag-ui.com): messages, thinking, plans, tool steps and approvals. Good fits: video and image editors, design canvases, voice assistants, ops tools.

The app has no agent loop and no model account of its own. Kiro CLI is the default agent. Claude Code, Codex, Cursor CLI, Gemini CLI, OpenCode and Goose also work.

MIT licensed. No example apps: just the base, the capabilities and the Kiro setup.

## Quick start

### In Kiro (recommended)

1. `git clone https://github.com/AdithyaVardhanReddyM/polly-kit.git my-app && cd my-app`
2. Open the folder in Kiro and start a new chat.
3. Answer "What are you building?". Kiro fills in `.kiro/steering/product.md` and `tech.md`, picks the capabilities you need, adds them, and writes the first spec for your app in `.kiro/specs/`.
4. Review the spec, then build task by task.

Run onboarding again any time with `/onboard`.

### Without Kiro

```bash
pnpm install
pnpm dev        # server + web on 127.0.0.1, fake agent, no keys needed
pnpm test       # every suite runs on stand-ins
```

Needs Node 22.22+ and pnpm 12. `uv` is only needed for the vendored `acp-app-kit` Power's MCP server.

## How it fits together

```
Browser / Tauri window / macOS app
  apps/web  (React, CopilotKit headless) ── AG-UI ──┐
                                                    ▼
apps/server (Node, 127.0.0.1, per-launch token) ─ ACP over stdio ─► kiro-cli acp (or another CLI)
  ├─ packages/acp        sessions, approvals, harnessEnv(): the agent never sees your app's keys
  ├─ packages/agui       ACP updates -> AG-UI events
  ├─ packages/app-tools  your app's actions as an MCP server, with an approval gate
  └─ capabilities/*      sandbox, voice, phone, browser, memory, integrations
```

## Capabilities

Each capability is a code package (`capabilities/<name>/`) and a Kiro Power (`powers/<name>/`). It runs on a stand-in until you add a key. In Kiro, say "add voice" to run the `add-capability` workflow. By hand, add the id to `capabilities` in `app.config.ts`. Delete both folders to remove one.

| Capability | Default provider | Also | Agent tools |
| --- | --- | --- | --- |
| sandbox | Daytona | E2B, exe.dev | `sandbox_run`, `sandbox_read_file`, `sandbox_write_file` |
| voice | Gemini Live | OpenAI Realtime | voice model only: `tell_agent`, `check_work`, `answer`, `stop_work` |
| phone | ElevenLabs + Twilio | -- | `place_call` (asks every time), `get_call` |
| browser | Browserbase | local Chrome (Playwright) | `browser_open`, `_snapshot`, `_click`, `_type`, `_press`, `_scroll`, `_back`, `_screenshot` |
| memory | file memory | Mem0, Zep, Glen | `remember`, `recall`, `update_memory`, `forget_memory`, `write_journal` |
| integrations | Composio | -- | `app_list`, `app_find_actions`, `app_run` |

Shells: `shells/desktop` (Tauri v2: window, tray, hotkey, file pick, mic; macOS, Windows, Linux) and `shells/macos` (SwiftUI: notch panel, screen capture, Accessibility, permission walkthroughs).

## Agents

| Agent | Launch | Sign in |
| --- | --- | --- |
| Kiro CLI (default) | `kiro-cli acp` | `kiro-cli login` |
| Claude Code | `npx -y @agentclientprotocol/claude-agent-acp` | `claude auth login` |
| Codex | `npx -y @agentclientprotocol/codex-acp` | `codex login` |
| Cursor CLI | `agent acp` | `agent login` |
| Gemini CLI | `gemini --acp` | `gemini` |
| OpenCode | `opencode acp` | `opencode auth login` |
| Goose | `goose acp` | `goose configure` |

## Kiro setup

| Folder | What is in it |
| --- | --- |
| `.kiro/steering/` | `product.md`, `tech.md` (filled on first run), `structure.md`, one doc per area, `onboard.md` |
| `.kiro/agents/` | `builder` (default), `ui`, `harness`, `capabilities`, `ship`. They refuse pushes, deploys, history rewrites and writes to secrets |
| `.kiro/hooks/` | first-run onboarding, shell guard, secrets guard, stand-in guard, checks after save and shell |
| `.kiro/workflows/` | `add-capability`, `new-feature`, `harness-matrix` (turn on workflows in Kiro settings first) |
| `.kiro/settings/mcp.json` | `acp` (from the acp-app-kit Power) and `app-dev` (start the app, drive the page, screenshot, read the ACP wire, run scenarios) |

## Tested / not tested (2026-12-02, macOS)

| Part | Checked with |
| --- | --- |
| `packages/acp` | fake agent: reply, thought, plan, tool, permission allow/deny/cancel, empty, error, auth, crash, slow + cancel; real `kiro-cli acp` probe (no prompt) |
| `packages/agui` | unit tests, and the event stream checked by AG-UI's own client |
| `packages/app-tools` | gate cases; stdio MCP server through a real MCP client |
| `apps/server`, `apps/web` | server tests; chat screenshot on the fake agent |
| each capability | its stand-in, with a guard that fails on any real key in env |
| `tools/dev-mcp` | unit tests; stack up, page open, state and screenshot against the real app |
| `.kiro/hooks` | `node --test`: 57 block and allow cases |
| `shells/desktop` | debug build and launch on macOS |
| `shells/macos` | `xcodebuild` Debug build; 18 KitCore tests on JSON fixtures |

Not checked: real turns on any agent CLI, and real calls to Daytona, E2B, exe.dev, Gemini, OpenAI, ElevenLabs, Twilio, Browserbase, Mem0, Zep, Glen or Composio. Also not checked: the desktop shell on Windows and Linux, its release build and mic prompt; the macOS app at run time (notch, capture, Accessibility, permission prompts); Kiro hooks and workflows inside the IDE.

## Credit

The lessons here come from building [Polly](https://github.com/AdithyaVardhanReddyM), a macOS app where your own coding agents work as staff in a 3D office.
