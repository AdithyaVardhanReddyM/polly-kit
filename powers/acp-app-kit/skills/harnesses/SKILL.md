---
name: "harnesses"
description: "Look up how to run each coding-agent CLI over ACP (Kiro CLI, Claude Code, Codex, Cursor, Gemini CLI, OpenCode, Goose), how each signs in and takes model and effort, and their known quirks. Use when adding a harness, detecting installed ones, or debugging one harness that behaves differently."
license: "MIT"
metadata:
  author: "AdithyaVardhanReddyM"
  version: "1.0.0"
---

# Harnesses

## Overview

Each CLI has its own ACP command, sign-in and quirks. Keep them in one table in your code,
one entry per harness, and nothing harness-specific anywhere else. `scripts/harness_check.py`
checks the ones installed here with no model call.

```bash
uv run --with agent-client-protocol==1.1.0 python scripts/harness_check.py          # all installed
uv run --with agent-client-protocol==1.1.0 python scripts/harness_check.py kiro --json
```

Checked on 2026-12-01: `kiro` started in about 1.9 s, protocol 1, images yes, sign-in
methods `aws-builder-id` and `aws-iam-identity-center`, modes and options listed.

## The table

| id | Binary | ACP command | Sign-in | Model and effort |
| --- | --- | --- | --- | --- |
| `kiro` | `kiro-cli` | `kiro-cli acp` | `kiro-cli login` | over ACP config options |
| `claude-code` | `claude` | `npx -y @agentclientprotocol/claude-agent-acp@latest` | `claude` (check: `claude auth status --json`) | env `ANTHROPIC_MODEL`, `CLAUDE_CODE_EFFORT_LEVEL` |
| `codex` | `codex` | `npx -y @agentclientprotocol/codex-acp@latest` | `codex login` | effort over ACP |
| `cursor` | `agent` | `agent acp` | `agent login` | over ACP |
| `gemini` | `gemini` | `gemini --acp` | `gemini` | env `GEMINI_MODEL` |
| `opencode` | `opencode` | `opencode acp` | `opencode auth login` | over ACP |
| `goose` | `goose` | `goose acp` | `goose configure` | env `GOOSE_PROVIDER`, `GOOSE_MODEL` |

Adapters move fast. Check each one's docs before you ship, and run `harness_check.py`.

## Fields worth keeping per harness

`id, name, requires (binary), command, sign_in, providers (API-key env names), model_env,
effort, models, install` and a strict permission mode for read-only uses.

## Known quirks

| Harness | Quirk | What to do |
| --- | --- | --- |
| OpenCode 2 | tool name is in `name`, not `title` | read both |
| Codex | command output under `aggregated_output` | read it when `output` is empty |
| Several | output wrapped in code fences | strip one outer fence |
| Claude Code adapter | model list lags new models | keep your own current list |
| Any | GUI apps get a short `PATH` | add `~/.local/bin` and Homebrew paths before spawning |
| Any | `session/load` support varies | always `session/new`; replay context yourself |
| OpenClaw | its ACP bridge cannot take MCP servers | leave it out if you give agents tools |

## Strict modes (for read-only or hidden helpers)

| Harness | Mode |
| --- | --- |
| kiro | `kiro_default` |
| claude-code | `default` |
| codex | `read-only` |
| opencode | `plan` |

## Adding a harness

1. Add one entry to your table with its command, binary, sign-in and providers.
2. Run `harness_check.py <id>` (add it to the script's `HARNESSES` first).
3. Run one real turn through the wire tap (`testing-harness-apps`), read the JSONL, and note field differences.
4. Add its strict mode if you have read-only uses.

## Best Practices

- Pick a default by what is installed, not by a hard-coded favourite.
- Before switching providers, unset every provider's key env, then set the chosen one.
- Detect "not signed in" from error text containing auth, login or API key, and show the sign-in command.
- Never offer models the owner has ruled out; show current, versioned model names.
