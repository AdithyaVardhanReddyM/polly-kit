"""Checks which coding-agent harnesses on this machine speak ACP, with no model call.

    uv run --with agent-client-protocol==1.1.0 python harness_check.py            # every installed one
    uv run --with agent-client-protocol==1.1.0 python harness_check.py kiro codex # only these
    uv run --with agent-client-protocol==1.1.0 python harness_check.py --json

For each harness it runs `initialize` and `session/new` in a fresh temp folder, then stops.
It prints: started or not, time to start, protocol, image support, sign-in methods, modes and
config options (model, effort). `session/new` may fail on a signed-out harness: that is
reported, not hidden. No prompt is sent, so nothing is billed.

Commands are the ones known to work on 2026-12-01. Adapters move; check each harness's docs.
"""

import argparse
import asyncio
import json
import shutil
import sys
import tempfile
import time
from typing import Any

import acp
from acp import schema

# id -> (binary that must be on PATH, ACP command)
HARNESSES: dict[str, tuple[str, list[str]]] = {
    "kiro": ("kiro-cli", ["kiro-cli", "acp"]),
    "claude-code": ("claude", ["npx", "-y", "@agentclientprotocol/claude-agent-acp@latest"]),
    "codex": ("codex", ["npx", "-y", "@agentclientprotocol/codex-acp@latest"]),
    "cursor": ("agent", ["agent", "acp"]),
    "gemini": ("gemini", ["gemini", "--acp"]),
    "opencode": ("opencode", ["opencode", "acp"]),
    "goose": ("goose", ["goose", "acp"]),
}
TIMEOUT = 90.0


class QuietClient(acp.Client):
    def on_connect(self, conn: Any) -> None:
        pass

    async def session_update(self, session_id: str, update: Any, **kwargs: Any) -> None:
        pass

    async def request_permission(self, session_id: str, tool_call: Any, options: list[Any], **kwargs: Any) -> Any:
        return schema.RequestPermissionResponse(outcome=schema.DeniedOutcome(outcome="cancelled"))

    async def ext_method(self, method: str, params: dict[str, Any]) -> dict[str, Any]:
        return {}

    async def ext_notification(self, method: str, params: dict[str, Any]) -> None:
        return None


async def check(hid: str, command: list[str]) -> dict[str, Any]:
    row: dict[str, Any] = {"harness": hid, "command": " ".join(command), "ok": False}
    cwd = tempfile.mkdtemp(prefix=f"acp-check-{hid}-")
    start = time.monotonic()
    try:
        async with acp.spawn_agent_process(QuietClient(), command[0], *command[1:], cwd=cwd) as (conn, _proc):
            init = await asyncio.wait_for(
                conn.initialize(
                    protocol_version=acp.PROTOCOL_VERSION,
                    client_capabilities=schema.ClientCapabilities(),
                    client_info=schema.Implementation(name="harness-check", title="Harness check", version="1.0.0"),
                ),
                TIMEOUT,
            )
            row["initialize_ms"] = round((time.monotonic() - start) * 1000)
            row["protocol"] = init.protocol_version
            caps = getattr(getattr(init, "agent_capabilities", None), "prompt_capabilities", None)
            row["images"] = bool(getattr(caps, "image", False))
            row["sign_in"] = [m.id for m in init.auth_methods or []]
            try:
                created = await asyncio.wait_for(conn.new_session(cwd=cwd, mcp_servers=[]), TIMEOUT)
                row["session_ms"] = round((time.monotonic() - start) * 1000)
                modes = getattr(created, "modes", None)
                row["modes"] = [m.id for m in getattr(modes, "available_modes", None) or []]
                row["options"] = [f"{o.id} ({getattr(o, 'category', None) or '-'})" for o in created.config_options or []]
                row["ok"] = True
            except Exception as e:  # noqa: BLE001
                row["error"] = f"session/new failed: {e}"
    except FileNotFoundError:
        row["error"] = f"cannot run {command[0]}"
    except TimeoutError:
        row["error"] = f"no answer in {TIMEOUT:.0f} s"
    except Exception as e:  # noqa: BLE001
        row["error"] = str(e) or type(e).__name__
    finally:
        shutil.rmtree(cwd, ignore_errors=True)
    return row


async def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("only", nargs="*")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    picked = args.only or [h for h, (binary, _) in HARNESSES.items() if shutil.which(binary)]
    unknown = [h for h in picked if h not in HARNESSES]
    if unknown:
        print(f"unknown: {unknown}. Known: {list(HARNESSES)}", file=sys.stderr)
        return 2
    rows = [await check(h, HARNESSES[h][1]) for h in picked]
    if args.json:
        print(json.dumps(rows, indent=2))
        return 0
    if not rows:
        print("No known harness is installed.")
    for r in rows:
        head = "OK  " if r["ok"] else "FAIL"
        print(f"{head} {r['harness']:<12} {r.get('session_ms', r.get('initialize_ms', '-'))} ms")
        for key in ("protocol", "images", "sign_in", "modes", "options", "error"):
            if key in r:
                print(f"       {key}: {r[key]}")
    return 0 if all(r["ok"] for r in rows) else 1


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
