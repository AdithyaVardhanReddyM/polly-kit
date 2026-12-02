"""The memory as an MCP server, so every harness gets the same memory tools.

Your app starts one per agent session and passes it in ACP `session/new` as a stdio MCP
server. The owner comes from the environment, never from tool arguments, so one agent
cannot read or write another's memory:

    MEMORY_ROOT=/path/to/memory  MEMORY_AGENT_ID=ava  python memory_mcp.py

    uv run --with "mcp>=1.20,<2" python memory_mcp.py    # official MCP Python SDK, v1 API

Tools: remember, recall, forget, log_work. The shared "about-you" file is read-only to agents;
only the user (your app's UI) writes it.
"""

import os
import sys
from pathlib import Path

from mcp.server.fastmcp import FastMCP

sys.path.insert(0, str(Path(__file__).parent))
from memory_store import SHARED, MemoryStore

ROOT = Path(os.environ["MEMORY_ROOT"])
AGENT = os.environ["MEMORY_AGENT_ID"]
store = MemoryStore(ROOT)
mcp = FastMCP("memory")


@mcp.tool()
def remember(text: str) -> str:
    """Save one short fact or decision (one line) to your memory."""
    return store.add(AGENT, "facts", text, src="agent").id


@mcp.tool()
def recall() -> dict[str, list[dict[str, str]]]:
    """Read your memory and what the user told every agent about themselves."""
    return {
        "yours": [{"id": e.id, "text": e.text} for e in store.list(AGENT, "facts")],
        "about_user": [{"id": e.id, "text": e.text} for e in store.list(SHARED, "about-you")],
    }


@mcp.tool()
def forget(entry_id: str) -> str:
    """Remove one of your own entries by id."""
    return "removed" if store.remove(AGENT, "facts", entry_id) else "not found"


@mcp.tool()
def log_work(text: str) -> str:
    """Add one line to today's work journal."""
    store.journal(AGENT, text)
    return "logged"


if __name__ == "__main__":
    mcp.run()
