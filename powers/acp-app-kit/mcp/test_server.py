# /// script
# requires-python = ">=3.12"
# dependencies = ["mcp>=1.20,<2"]
# ///
"""End-to-end test of the acp MCP server through a real MCP client, on the fake agent only.

    uv run --script mcp/test_server.py
"""

import asyncio
import json
import os
import sys
import tempfile
from pathlib import Path

from mcp.client.stdio import stdio_client

from mcp import ClientSession, StdioServerParameters

HERE = Path(__file__).resolve().parent


async def call(s: ClientSession, name: str, **args):
    r = await s.call_tool(name, args)
    assert not r.isError, f"{name}: {r.content[0].text}"
    sc = r.structuredContent
    if sc is not None:
        return sc["result"] if set(sc) == {"result"} else sc
    return json.loads(r.content[0].text)


async def main() -> None:
    data = tempfile.mkdtemp(prefix="acp-kit-test-")
    params = StdioServerParameters(command=str(HERE / "start.sh"), env={**os.environ, "ACP_KIT_DATA": data})
    async with stdio_client(params) as (r, w), ClientSession(r, w) as s:
        await s.initialize()
        tools = {t.name: t for t in (await s.list_tools()).tools}
        assert set(tools) == {"harness_list", "harness_probe", "acp_run", "tap_read", "fake_agent_command"}, tools
        assert tools["tap_read"].annotations.readOnlyHint is True
        assert tools["acp_run"].annotations.readOnlyHint is False
        print("ok  tools listed with hints")

        rows = await call(s, "harness_list")
        assert any(x["harness"] == "fake" and x["installed"] for x in rows)
        print("ok  harness_list:", [x["harness"] for x in rows if x["installed"]])

        probe = await call(s, "harness_probe", harness="fake")
        assert probe["ok"] and "model" in " ".join(probe["options"]), probe
        print("ok  harness_probe fake:", probe["options"])

        out = await call(s, "acp_run", prompt="hello")
        assert out["stop_reason"] == "end_turn" and "Echo: hello" in out["reply"], out
        assert out["wire_log"] and Path(out["wire_log"]).is_file()
        print("ok  acp_run echo, log", Path(out["wire_log"]).name)

        out = await call(s, "acp_run", prompt="tool")
        kinds = [e["update"] for e in out["events"]]
        assert "tool_call" in kinds and "tool_call_update" in kinds, kinds
        print("ok  acp_run tool:", kinds)

        out = await call(s, "acp_run", prompt="write a.txt")
        assert out["permission_asks"] and "reject" in out["permission_asks"][0]["answered"], out
        out2 = await call(s, "acp_run", prompt="write a.txt", allow_permissions=True)
        assert "allow" in out2["permission_asks"][0]["answered"], out2
        print("ok  permission rejected by default, allowed on request")

        out = await call(s, "acp_run", prompt="crash")
        assert "exited mid-turn" in out.get("error", ""), out
        out = await call(s, "acp_run", prompt="auth")
        assert "Authentication" in json.dumps(out.get("error")), out
        print("ok  crash and auth reported")

        summary = await call(s, "tap_read", last=2)
        assert summary["exit_code"] is not None and summary["methods"], summary
        assert "in: session/prompt" in summary["methods"], summary["methods"]
        assert len(summary["other_logs"]) >= 5
        print("ok  tap_read:", summary["methods"])

        bad = await s.call_tool("tap_read", {"path": "/etc/hosts"})
        assert bad.isError
        bad = await s.call_tool("acp_run", {"prompt": "x", "harness": "nope"})
        assert bad.isError
        print("ok  bad path and unknown harness refused")

        cmd = await call(s, "fake_agent_command")
        assert Path(cmd["fake_agent"][-1]).is_file()
        print("ok  fake_agent_command")
    print("all passed")


if __name__ == "__main__":
    asyncio.run(main())
    sys.exit(0)
