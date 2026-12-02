# /// script
# requires-python = ">=3.12"
# dependencies = ["mcp>=1.20,<2", "agent-client-protocol==1.1.0"]
# ///
"""The acp-app-kit MCP server: look at the ACP harnesses on this machine from inside Kiro.

Tools: harness_list, harness_probe, acp_run, tap_read, fake_agent_command.

It reuses the power's own tested scripts (harness_check.py, fake_agent.py, acp_tap.py), so
what the tools do is what those scripts do. Wire logs go to $ACP_KIT_DATA/taps, else
$PLUGIN_DATA/taps, else ~/.cache/acp-app-kit/taps.

Stdout is the MCP channel. Nothing here prints to it.
"""

import asyncio
import json
import os
import shutil
import sys
import tempfile
import time
from pathlib import Path
from typing import Any

import acp
from acp import schema
from mcp.server.fastmcp import FastMCP
from mcp.types import ToolAnnotations

ROOT = Path(__file__).resolve().parent.parent
SCRIPTS = {
    "check": ROOT / "skills/harnesses/scripts",
    "fake": ROOT / "skills/testing-harness-apps/scripts/fake_agent.py",
    "tap": ROOT / "skills/testing-harness-apps/scripts/acp_tap.py",
}
sys.dont_write_bytecode = True  # the power folder may be read-only; keep it clean
sys.path.insert(0, str(SCRIPTS["check"]))
import harness_check

_plugin_data = os.environ.get("PLUGIN_DATA", "")
if "${" in _plugin_data:  # a client that did not expand the placeholder
    _plugin_data = ""
DATA = Path(os.environ.get("ACP_KIT_DATA") or _plugin_data or Path.home() / ".cache/acp-app-kit")
TAPS = DATA / "taps"

# Apps launched from a GUI often miss the folders CLIs install into.
_extra = [str(Path.home() / ".local/bin"), "/opt/homebrew/bin", "/usr/local/bin"]
os.environ["PATH"] = os.pathsep.join([os.environ.get("PATH", ""), *[p for p in _extra if p not in os.environ.get("PATH", "")]])

FAKE = "fake"
MAX_EVENTS = 120
MAX_TEXT = 4000

READ_ONLY = ToolAnnotations(readOnlyHint=True, destructiveHint=False, openWorldHint=False)
mcp = FastMCP("acp", log_level="WARNING")


def fake_command() -> list[str]:
    return [sys.executable, str(SCRIPTS["fake"])]


def command_for(harness: str) -> list[str]:
    if harness == FAKE:
        return fake_command()
    if harness not in harness_check.HARNESSES:
        raise ValueError(f"Unknown harness {harness!r}. Known: {[FAKE, *harness_check.HARNESSES]}")
    return list(harness_check.HARNESSES[harness][1])


@mcp.tool(annotations=READ_ONLY)
def harness_list() -> list[dict[str, Any]]:
    """List the coding-agent CLIs this kit knows (Kiro CLI, Claude Code, Codex, Cursor, Gemini CLI,
    OpenCode, Goose), whether each is installed here, and the command that starts it over ACP.
    Also lists `fake`, the scripted test agent that needs no account."""
    rows = [
        {"harness": hid, "installed": shutil.which(binary) is not None, "binary": binary, "acp_command": " ".join(cmd)}
        for hid, (binary, cmd) in harness_check.HARNESSES.items()
    ]
    rows.append({"harness": FAKE, "installed": True, "binary": "python", "acp_command": " ".join(fake_command())})
    return rows


@mcp.tool(annotations=ToolAnnotations(readOnlyHint=True, destructiveHint=False, openWorldHint=True))
async def harness_probe(harness: str, timeout_s: float = 90) -> dict[str, Any]:
    """Start one harness over ACP, run `initialize` and `session/new` in an empty temp folder, and stop.
    Sends no prompt, so nothing is billed. Returns start time, protocol, image support, sign-in
    methods, modes and config options (model, effort), or the error a signed-out or missing
    harness gives."""
    harness_check.TIMEOUT = max(5.0, min(timeout_s, 300.0))
    return await harness_check.check(harness, command_for(harness))


class RunClient(acp.Client):
    """Collects one turn as plain events; answers permission asks by the run's rule."""

    def __init__(self, allow: bool) -> None:
        self.allow = allow
        self.events: list[dict[str, Any]] = []
        self.reply: list[str] = []
        self.asks: list[dict[str, Any]] = []
        self.dropped = 0

    def on_connect(self, conn: Any) -> None:
        pass

    def add(self, event: dict[str, Any]) -> None:
        if len(self.events) < MAX_EVENTS:
            self.events.append(event)
        else:
            self.dropped += 1

    async def session_update(self, session_id: str, update: Any, **kwargs: Any) -> None:
        kind = getattr(update, "session_update", None) or type(update).__name__
        if isinstance(update, schema.AgentMessageChunk):
            self.reply.append(getattr(update.content, "text", None) or f"[{update.content.type}]")
            return
        event: dict[str, Any] = {"update": kind}
        if isinstance(update, schema.AgentThoughtChunk):
            event["text"] = (getattr(update.content, "text", "") or "")[:300]
        elif isinstance(update, (schema.ToolCallStart, schema.ToolCallProgress)):
            event.update(
                {k: v for k, v in {
                    "id": update.tool_call_id,
                    "title": getattr(update, "title", None),
                    "kind": getattr(update, "kind", None),
                    "status": getattr(update, "status", None),
                }.items() if v is not None}
            )
        elif isinstance(update, schema.AgentPlanUpdate):
            event["entries"] = [f"{e.status}: {e.content}" for e in update.entries]
        self.add(event)

    async def request_permission(self, session_id: str, tool_call: Any, options: list[Any], **kwargs: Any) -> Any:
        want = "allow" if self.allow else "reject"
        chosen = next((o for o in options if str(o.kind).startswith(want)), None)
        self.asks.append({
            "title": getattr(tool_call, "title", None),
            "options": [f"{o.name} ({o.kind})" for o in options],
            "answered": chosen.option_id if chosen else "cancelled",
        })
        if chosen is None:
            return schema.RequestPermissionResponse(outcome=schema.DeniedOutcome(outcome="cancelled"))
        return schema.RequestPermissionResponse(outcome=schema.AllowedOutcome(option_id=chosen.option_id, outcome="selected"))

    async def ext_method(self, method: str, params: dict[str, Any]) -> dict[str, Any]:
        self.add({"update": "ext_method", "method": method})
        return {}

    async def ext_notification(self, method: str, params: dict[str, Any]) -> None:
        self.add({"update": "ext_notification", "method": method})


@mcp.tool(annotations=ToolAnnotations(readOnlyHint=False, destructiveHint=False, openWorldHint=True))
async def acp_run(
    prompt: str,
    harness: str = FAKE,
    allow_permissions: bool = False,
    cwd: str | None = None,
    tap: bool = True,
    timeout_s: float = 120,
) -> dict[str, Any]:
    """Send one prompt to an ACP agent as a client would, and return what streamed back: the reply,
    each update (thoughts, tool calls, plans), every permission ask and how it was answered, the
    stop reason or error, and the path of a JSON-RPC wire log (read it with tap_read).

    harness `fake` (default) is the scripted test agent: no account, no spend. Its prompts:
    "tool", "plan", "think", "write <path>", "slow", "fail", "auth", "crash", "empty", else echo.
    A real harness (kiro, claude-code, codex, ...) runs on the user's own account and may spend
    their usage: use one only when the user asked for it.

    Permission asks are rejected unless allow_permissions is true. The agent works in a fresh
    temp folder unless cwd is given. The client advertises no fs or terminal capability."""
    command = command_for(harness)
    work = Path(cwd).expanduser().resolve() if cwd else Path(tempfile.mkdtemp(prefix=f"acp-run-{harness}-"))
    if not work.is_dir():
        raise ValueError(f"cwd is not a folder: {work}")
    log: Path | None = None
    if tap:
        TAPS.mkdir(parents=True, exist_ok=True)
        before = set(TAPS.glob(f"{harness}-*.jsonl"))
        command = [sys.executable, str(SCRIPTS["tap"]), str(TAPS), harness, "--", *command]
    env = None if harness == FAKE else dict(os.environ)
    client = RunClient(allow_permissions)
    result: dict[str, Any] = {"harness": harness, "cwd": str(work)}
    start = time.monotonic()
    timeout = max(5.0, min(timeout_s, 600.0))
    try:
        async with acp.spawn_agent_process(
            client, command[0], *command[1:], env=env, cwd=work,
            transport_kwargs={"stderr": asyncio.subprocess.DEVNULL},
        ) as (conn, proc):
            init = await asyncio.wait_for(
                conn.initialize(
                    protocol_version=acp.PROTOCOL_VERSION,
                    client_capabilities=schema.ClientCapabilities(),
                    client_info=schema.Implementation(name="acp-app-kit", title="ACP App Kit", version="1.0.0"),
                ),
                timeout,
            )
            result["protocol"] = init.protocol_version
            session = await asyncio.wait_for(conn.new_session(cwd=str(work), mcp_servers=[]), timeout)
            result["config_options"] = [o.id for o in session.config_options or []]
            call = asyncio.create_task(
                conn.prompt(session_id=session.session_id, prompt=[schema.TextContentBlock(type="text", text=prompt)])
            )
            exited = asyncio.create_task(proc.wait())
            done, _ = await asyncio.wait({call, exited}, timeout=timeout, return_when=asyncio.FIRST_COMPLETED)
            exited.cancel()
            if not done:
                await conn.cancel(session_id=session.session_id)
                call.cancel()
                result["error"] = f"no end of turn in {timeout:.0f} s; sent session/cancel"
            elif not call.done() or isinstance(call.exception(), ConnectionError):
                call.cancel()
                await proc.wait()
                result["error"] = f"harness exited mid-turn (code {proc.returncode})"
            elif call.exception() is not None:
                raise call.exception()  # type: ignore[misc]
            else:
                result["stop_reason"] = call.result().stop_reason
    except FileNotFoundError:
        result["error"] = f"cannot run {command[0]!r}; is it installed?"
    except TimeoutError:
        result["error"] = f"no answer in {timeout:.0f} s while starting"
    except acp.RequestError as e:
        result["error"] = e.to_error_obj() if hasattr(e, "to_error_obj") else str(e)
    except Exception as e:  # noqa: BLE001
        result["error"] = str(e) or type(e).__name__
    result["ms"] = round((time.monotonic() - start) * 1000)
    reply = "".join(client.reply)
    result["reply"] = reply[:MAX_TEXT] + (f"... ({len(reply)} characters)" if len(reply) > MAX_TEXT else "")
    result["events"] = client.events
    if client.dropped:
        result["events_dropped"] = client.dropped
    result["permission_asks"] = client.asks
    if harness == FAKE and not cwd:
        shutil.rmtree(work, ignore_errors=True)  # the fake writes nothing worth keeping
        result["cwd"] = None
    if tap:
        new = sorted(set(TAPS.glob(f"{harness}-*.jsonl")) - before, key=lambda p: p.stat().st_mtime)
        log = new[-1] if new else None
        result["wire_log"] = str(log) if log else None
    return result


def _summarise(path: Path, last: int) -> dict[str, Any]:
    methods: dict[str, int] = {}
    updates: dict[str, int] = {}
    tools: list[str] = []
    errors: list[Any] = []
    stderr: list[str] = []
    entries: list[dict[str, Any]] = []
    exit_code = None
    with path.open(encoding="utf-8") as f:
        for line in f:
            try:
                row = json.loads(line)
            except ValueError:
                continue
            entries.append(row)
            d, msg = row.get("dir"), row.get("msg") or {}
            if d == "exit":
                exit_code = msg.get("code")
            elif d == "err":
                stderr.append(str(msg.get("raw", ""))[:300])
            elif isinstance(msg, dict):
                if "method" in msg:
                    key = f"{d}: {msg['method']}"
                    methods[key] = methods.get(key, 0) + 1
                    upd = (msg.get("params") or {}).get("update") or {}
                    if isinstance(upd, dict) and upd.get("sessionUpdate"):
                        updates[upd["sessionUpdate"]] = updates.get(upd["sessionUpdate"], 0) + 1
                        if upd["sessionUpdate"] == "tool_call" and upd.get("title"):
                            tools.append(str(upd["title"])[:120])
                if "error" in msg:
                    errors.append({"dir": d, "id": msg.get("id"), "error": msg["error"]})
    out: dict[str, Any] = {
        "file": str(path),
        "lines": len(entries),
        "methods": methods,
        "session_updates": updates,
        "tool_calls": tools[:50],
        "errors": errors[:20],
        "stderr_tail": stderr[-10:],
        "exit_code": exit_code,
    }
    if last > 0:
        out["last"] = [json.dumps(e)[:1500] for e in entries[-min(last, 50):]]
    return out


@mcp.tool(annotations=READ_ONLY)
def tap_read(path: str | None = None, last: int = 0) -> dict[str, Any]:
    """Summarise a JSON-RPC wire log written by acp_tap.py or acp_run: counts per method and
    direction, session/update kinds, tool call titles, JSON-RPC errors, the harness's stderr tail
    and exit code. `last` adds that many raw lines (at most 50). With no path, it reads the newest
    log in the kit's tap folder and lists the others. Env and header values are already redacted."""
    if path:
        p = Path(path).expanduser().resolve()
        if p.suffix != ".jsonl" or not p.is_file():
            raise ValueError(f"Not a .jsonl wire log: {p}")
        return _summarise(p, last)
    logs = sorted(TAPS.glob("*.jsonl"), key=lambda q: q.stat().st_mtime, reverse=True) if TAPS.is_dir() else []
    if not logs:
        return {"folder": str(TAPS), "logs": [], "note": "No wire logs yet. Run acp_run, or put acp_tap.py in front of a harness."}
    out = _summarise(logs[0], last)
    out["other_logs"] = [str(q) for q in logs[1:20]]
    return out


@mcp.tool(annotations=READ_ONLY)
def fake_agent_command() -> dict[str, Any]:
    """The command that starts the kit's fake ACP agent, and the tap, for the app's own tests and
    dev runs: start it wherever the app would start a real harness."""
    return {
        "fake_agent": ["uv", "run", "--with", "agent-client-protocol==1.1.0", "python", str(SCRIPTS["fake"])],
        "tap_in_front_of_any_command": ["python", str(SCRIPTS["tap"]), "<log folder>", "<label>", "--", "<command...>"],
        "prompts": {
            "tool": "a tool call: pending, in_progress, completed",
            "plan": "a three-step plan",
            "think": "a thought, then a reply",
            "write <path>": "a permission ask, then a reply",
            "slow": "replies after 30 s (try cancel)",
            "fail": "the prompt fails with an error",
            "auth": "fails like a signed-out harness",
            "crash": "the process exits mid-turn",
            "empty": "ends the turn with no reply",
            "anything else": "Echo: <text>",
        },
        "note": "Copy fake_agent.py into the app's test folder so tests do not depend on this power.",
    }


if __name__ == "__main__":
    mcp.run()
