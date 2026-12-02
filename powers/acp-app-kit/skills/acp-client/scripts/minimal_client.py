"""The smallest useful ACP client: start a harness, send one prompt, print what streams back.

    uv run --with agent-client-protocol==1.1.0 python minimal_client.py "Say hi" -- kiro-cli acp
    uv run --with agent-client-protocol==1.1.0 python minimal_client.py "Say hi" -- npx -y @agentclientprotocol/claude-agent-acp@latest

Flags:
    --cwd DIR      the agent's working folder (default: a fresh temp folder)
    --yes          answer every permission ask with the first "allow" option (tests only)
    --timeout S    start timeout in seconds (default 90)

What it shows, in order: initialize, session/new, streamed updates, the stop reason.
It advertises no fs or terminal capability, so the harness uses its own tools and asks
permission through session/request_permission.
"""

import argparse
import asyncio
import json
import os
import sys
import tempfile
from pathlib import Path
from typing import Any

import acp
from acp import schema

# Your app's own secrets. Never pass them to a harness: it runs shell commands for the model.
SECRET_ENV = {"MY_APP_TOKEN", "MY_APP_DB_URL"}


def harness_env() -> dict[str, str]:
    return {k: v for k, v in os.environ.items() if k not in SECRET_ENV}


class Client(acp.Client):
    def __init__(self, auto_yes: bool) -> None:
        self.auto_yes = auto_yes

    def on_connect(self, conn: Any) -> None:
        pass

    async def session_update(self, session_id: str, update: Any, **kwargs: Any) -> None:
        if isinstance(update, schema.AgentMessageChunk):
            text = getattr(update.content, "text", None)
            print(text if text is not None else f"[{update.content.type}]", end="", flush=True)
        elif isinstance(update, schema.AgentThoughtChunk):
            print(f"\n[thought] {getattr(update.content, 'text', '')}", flush=True)
        elif isinstance(update, schema.ToolCallStart):
            print(f"\n[tool] {update.title} ({update.kind}, {update.status})", flush=True)
        elif isinstance(update, schema.ToolCallProgress):
            print(f"\n[tool] {update.tool_call_id} -> {update.status}", flush=True)
        elif isinstance(update, schema.AgentPlanUpdate):
            print("\n[plan] " + " | ".join(f"{e.status}: {e.content}" for e in update.entries), flush=True)
        else:
            print(f"\n[{type(update).__name__}]", flush=True)

    async def request_permission(
        self, session_id: str, tool_call: Any, options: list[Any], **kwargs: Any
    ) -> schema.RequestPermissionResponse:
        print(f"\n[ask] {tool_call.title}")
        for i, o in enumerate(options, 1):
            print(f"  {i}. {o.name} ({o.kind})")
        chosen = None
        if self.auto_yes:
            chosen = next((o.option_id for o in options if o.kind.startswith("allow")), None)
        else:
            raw = await asyncio.to_thread(input, "Pick a number (blank = deny): ")
            if raw.strip().isdigit() and 1 <= int(raw) <= len(options):
                chosen = options[int(raw) - 1].option_id
        if chosen is None:
            return schema.RequestPermissionResponse(outcome=schema.DeniedOutcome(outcome="cancelled"))
        return schema.RequestPermissionResponse(outcome=schema.AllowedOutcome(option_id=chosen, outcome="selected"))

    # Harnesses send extension calls. They are not errors.
    async def ext_method(self, method: str, params: dict[str, Any]) -> dict[str, Any]:
        return {}

    async def ext_notification(self, method: str, params: dict[str, Any]) -> None:
        return None


async def main() -> int:
    argv = sys.argv[1:]
    if "--" not in argv:
        print(__doc__, file=sys.stderr)
        return 2
    cut = argv.index("--")
    parser = argparse.ArgumentParser()
    parser.add_argument("text")
    parser.add_argument("--cwd")
    parser.add_argument("--yes", action="store_true")
    parser.add_argument("--timeout", type=float, default=90)
    args = parser.parse_args(argv[:cut])
    command = argv[cut + 1 :]
    cwd = Path(args.cwd or tempfile.mkdtemp(prefix="acp-")).resolve()

    client = Client(args.yes)
    try:
        async with acp.spawn_agent_process(client, command[0], *command[1:], env=harness_env(), cwd=cwd) as (conn, proc):
            init = await asyncio.wait_for(
                conn.initialize(
                    protocol_version=acp.PROTOCOL_VERSION,
                    client_capabilities=schema.ClientCapabilities(),
                    client_info=schema.Implementation(name="my-app", title="My app", version="0.1.0"),
                ),
                args.timeout,
            )
            print(f"[init] protocol {init.protocol_version}, auth methods: {[m.id for m in init.auth_methods or []]}")
            session = await asyncio.wait_for(conn.new_session(cwd=str(cwd), mcp_servers=[]), args.timeout)
            options = [o.id for o in session.config_options or []]
            print(f"[session] {session.session_id}, options: {options}")

            call = asyncio.create_task(
                conn.prompt(session_id=session.session_id, prompt=[schema.TextContentBlock(type="text", text=args.text)])
            )
            exited = asyncio.create_task(proc.wait())
            await asyncio.wait({call, exited}, return_when=asyncio.FIRST_COMPLETED)
            exited.cancel()
            # A harness that dies mid-turn either leaves the call waiting or fails it with
            # "Connection closed". Both mean the same thing to the user.
            if not call.done() or isinstance(call.exception(), ConnectionError):
                call.cancel()
                await proc.wait()
                print(f"\n[error] harness exited mid-turn (code {proc.returncode})")
                return 1
            print(f"\n[stop] {call.result().stop_reason}")
            return 0
    except FileNotFoundError:
        print(f"[error] could not run {command[0]!r}. Is it installed?")
        return 1
    except TimeoutError:
        print("[error] the harness took too long to start")
        return 1
    except acp.RequestError as e:
        print(f"\n[error] {json.dumps(e.to_error_obj()) if hasattr(e, 'to_error_obj') else e}")
        return 1


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
