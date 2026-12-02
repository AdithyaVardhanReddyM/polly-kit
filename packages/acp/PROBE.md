# Probe results (build machine, 2026-12-02)

macOS, Node 25.2.0, `@agentclientprotocol/sdk` 2.12.0 (ACP v1, `PROTOCOL_VERSION` = 1).
Probe = `initialize` + `session/new` in a fresh temp folder, then stop. No prompt, no model spend.
Run it with `probeHarness("kiro")` (`src/probe.ts`); `test/probe.test.ts` runs it when `kiro-cli` is on PATH.

## Kiro CLI 3.8.1 (`kiro-cli acp`)

- `acp` is missing from `kiro-cli --help`, but `kiro-cli acp --help` works. Flags: `--agent`, `--model`, `--effort`,
  `--trust-all-tools`, `--trust-tools` (all "v2 engine only"), `--agent-engine v2|v3` (v3 is the default),
  `--auth-method cli|client` (default `cli` = the `kiro-cli login` session).
- `initialize`: protocolVersion **1**; `agentInfo` not sent; `agentCapabilities`: `loadSession: true`,
  `promptCapabilities: { image: true, embeddedContext: true }`, `mcpCapabilities: { http: true, sse: true }`,
  session `list`, `close`, `delete`, `fork`.
- `authMethods`: `aws-builder-id` (AWS Builder ID), `aws-iam-identity-center` (AWS IAM Identity Center).
  Sign-in command: `kiro-cli login` (Builder ID, Identity Center, `--social google|github`).
- Start time (initialize + session/new): 11 to 28 s on this machine, well inside the 90 s start timeout.
- Config options from `session/new` (v3 engine):

  | id | category | default | choices |
  | --- | --- | --- | --- |
  | `mode` | mode | `vibe` | vibe (Default), spec, quick-spec, bug-fix, plan, autonomous, plus the user's custom agents |
  | `model` | model | `auto` | auto and 23 model ids |
  | `memoryReflection` | other | `on` | on, off |
  | `autopilot` | other | `on` | on, off |
  | `sessionToolsMessaging` | other | `off` | on, off |
  | `contentCollection` | other | `enabled` | enabled, disabled |

- Effort: **`effortLevel`** (category `thought_level`; low, medium, high, xhigh, max, default medium) is offered only
  after `model` is set to a concrete model; with `auto` there is no effort option. `AcpSession` applies the model
  choice first for this reason.
- Modes: `session/new` also returns ACP session modes (same ids as the `mode` option), so no synthetic `__mode` is added.
- Kiro sends many `_kiro/*` extension notifications (`_kiro/mcp/status`, `_kiro/tools/didChange`, ...) and
  `available_commands_update`, `session_info_update`, `config_option_update` updates. All are handled without error.
- v2 engine (`kiro-cli acp --agent-engine v2`): no config options at all; modes only (`kiro_default`, `kiro_planner`,
  `kiro_guide`, custom agents), shown as the synthetic `__mode` option.
- Not decided here: `autopilot` is `on` by default. If it lets Kiro run tools without `session/request_permission`,
  the app should set it `off` so every ask reaches the user (requirement 4.1). Checking that needs a real prompt.

## Other harnesses (`--help` / npm, no ACP run)

| id | found | checked |
| --- | --- | --- |
| claude-code | `claude` 2.1.289 | `claude auth login` / `auth status` exist; `--effort` takes low, medium, high, xhigh, max. Adapter `@agentclientprotocol/claude-agent-acp` 0.114.0 (pinned); its source offers model (`model` category) and effort (`thought_level`) as ACP options and reads `ANTHROPIC_MODEL`. Its README says a CLI named by `CLAUDE_CODE_EXECUTABLE` must be 2.1.328 or newer. |
| codex | not installed | Adapter `@agentclientprotocol/codex-acp` 2.13.0 (pinned; `@zed-industries/codex-acp` is deprecated in its favour). Keys `CODEX_API_KEY` (wins), `OPENAI_API_KEY`; model and effort over ACP options. `@openai/codex` 0.173.0. |
| cursor | not installed | Row from Polly's table; not checked (the docs URL now redirects off-site). |
| gemini | not installed | `gemini --acp` per the CLI's docs/cli/acp-mode.md; `@google/gemini-cli` 0.72.0. |
| opencode | not installed | `opencode acp`; `opencode-ai` 1.19.6. |
| goose | not installed | `goose acp`, row from Polly's table. |

Rows not checked on this machine have `checked: false` in `src/harnesses.ts`.
