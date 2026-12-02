---
name: "testing-harness-apps"
description: "Test a harness app with no real account, key or spend: a scripted fake ACP agent, a pass-through wire tap that logs JSON-RPC as JSONL with secrets redacted, and rules that keep test runs off real harnesses. Use when writing tests for an ACP client, debugging a harness on the wire, or setting up CI."
license: "MIT"
metadata:
  author: "AdithyaVardhanReddyM"
  version: "1.0.0"
---

# Testing harness apps

## Overview

Two tested scripts ship with this skill:

| Script | Does |
| --- | --- |
| `scripts/fake_agent.py` | A real ACP agent over stdio with no model. Acts out turns from the last prompt line |
| `scripts/acp_tap.py` | Sits in front of any harness, passes bytes through, logs each JSON-RPC line |

## Fake agent

```bash
uv run --with agent-client-protocol==1.1.0 python scripts/fake_agent.py
```

Point your app at that command instead of a real harness. Prompt words:

| Prompt | Plays |
| --- | --- |
| `write <path>` | permission ask (allow / reject), then the result |
| `tool` | tool call: pending, in progress, completed with output |
| `plan` | a three-step plan |
| `think` | a thought, then a reply |
| `slow` | 30 s turn; stops on `session/cancel` with `cancelled` |
| `fail` | JSON-RPC internal error |
| `auth` | "Authentication required" (-32000) |
| `crash` | exits with code 3 mid-turn |
| `empty` | `end_turn` with no reply |
| anything else | `Echo: <text>` |

It also offers `model` and `effort` config options and `plan` / `build` modes.

## Wire tap

```bash
python scripts/acp_tap.py ./acp-logs my-agent -- kiro-cli acp
```

Use it as the harness command in dev runs only (for example when `MY_APP_ACP_TAP` is set).
Each line: `{"t", "dir": "in" | "out" | "err", "msg"}`, plus `start` and `exit` lines.
Values under `env` and `headers` are redacted because `session/new` carries tool tokens.

Read a log:

```bash
jq -c 'select(.dir=="out") | .msg.params.update.sessionUpdate // .msg.method // "result"' acp-logs/*.jsonl
```

## Rules

| Rule | Why |
| --- | --- |
| Tests point the default harness at the fake | A test once ran a real Claude Code turn on the owner's account |
| Fail a test that sees a real API key in env | Catches leaks early |
| No network in unit tests | Fast and stable |
| Turn real harnesses on only by name, with the owner's go-ahead | Real runs cost money |
| Replay real turns: tap once, then script the fake from the log | Real shapes, no model call |

## What to test

- Every stop reason: `end_turn`, `cancelled`, `refusal`, `max_tokens`, empty reply.
- Crash mid-turn: the UI shows "stopped unexpectedly", the next message starts a new session.
- Permission: allow, deny, and cancel while waiting.
- Tool step lifecycle: open steps become failed when the turn ends.
- Env: the harness process has none of your app's secrets.
