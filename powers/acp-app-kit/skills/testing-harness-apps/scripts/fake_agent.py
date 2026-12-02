"""A stand-in ACP agent for tests: no model, no account, no network.

Run it wherever your app would run a real harness:

    uv run --with agent-client-protocol==1.1.0 python fake_agent.py

It reads the last line of each prompt and acts it out:

    "write <path>"   asks permission (allow / reject), then reports what it would write
    "tool"           streams a tool call: pending -> in_progress -> completed
    "plan"           sends a three-step plan
    "think"          streams a thought, then a reply
    "slow"           replies after 30 s (try cancel on it)
    "fail"           the prompt fails with an error
    "auth"           the prompt fails like a signed-out harness
    "crash"          the process exits mid-turn
    "empty"          ends the turn with no reply
    anything else    replies "Echo: <text>"

It also offers a model and an effort as session config options, and two modes,
the way real harnesses do, so your settings UI has something to show.
"""

import asyncio
import os
import uuid
from typing import Any

import acp
from acp import schema

MODELS = [("fast-1", "Fast 1"), ("deep-2", "Deep 2")]
EFFORTS = ["low", "medium", "high"]


class FakeAgent(acp.Agent):
    def __init__(self) -> None:
        self.conn: Any = None
        self.model = MODELS[0][0]
        self.effort = "medium"
        self.mode = "build"
        self.cancelled: set[str] = set()

    def on_connect(self, conn: Any) -> None:
        self.conn = conn

    # --- Setup ------------------------------------------------------------------------------

    async def initialize(self, protocol_version: int, **kwargs: Any) -> schema.InitializeResponse:
        return schema.InitializeResponse(
            protocol_version=protocol_version,
            agent_capabilities=schema.AgentCapabilities(
                prompt_capabilities=schema.PromptCapabilities(image=True),
            ),
            agent_info=schema.Implementation(name="fake-agent", title="Fake agent", version="1.0.0"),
        )

    def _options(self) -> list[Any]:
        return [
            schema.SessionConfigOptionSelect(
                id="model",
                name="Model",
                category="model",
                current_value=self.model,
                options=[schema.SessionConfigSelectOption(value=v, name=n) for v, n in MODELS],
            ),
            schema.SessionConfigOptionSelect(
                id="effort",
                name="Reasoning effort",
                category="thought_level",
                current_value=self.effort,
                options=[schema.SessionConfigSelectOption(value=e, name=e.title()) for e in EFFORTS],
            ),
        ]

    async def new_session(self, cwd: str, mcp_servers: Any = None, **kwargs: Any) -> schema.NewSessionResponse:
        return schema.NewSessionResponse(
            session_id=f"fake-{uuid.uuid4().hex[:8]}",
            config_options=self._options(),
            modes=schema.SessionModeState(
                current_mode_id=self.mode,
                available_modes=[
                    schema.SessionMode(id="plan", name="Plan"),
                    schema.SessionMode(id="build", name="Build"),
                ],
            ),
        )

    async def set_config_option(
        self, config_id: str, session_id: str, value: Any, **kwargs: Any
    ) -> schema.SetSessionConfigOptionResponse:
        if config_id == "model":
            self.model = value
        elif config_id == "effort":
            self.effort = value
        return schema.SetSessionConfigOptionResponse(config_options=self._options())

    async def set_session_mode(self, session_id: str, mode_id: str, **kwargs: Any) -> schema.SetSessionModeResponse:
        self.mode = mode_id
        return schema.SetSessionModeResponse()

    async def cancel(self, session_id: str, **kwargs: Any) -> None:
        self.cancelled.add(session_id)

    # --- Turns ------------------------------------------------------------------------------

    async def _update(self, session_id: str, update: Any) -> None:
        await self.conn.session_update(session_id=session_id, update=update)

    async def _say(self, session_id: str, text: str) -> None:
        for word in text.split(" "):
            await self._update(
                session_id,
                schema.AgentMessageChunk(
                    session_update="agent_message_chunk",
                    content=schema.TextContentBlock(type="text", text=word + " "),
                ),
            )

    async def _tool(self, session_id: str, tool_id: str, title: str, kind: str, status: str) -> None:
        if status == "pending":
            update: Any = schema.ToolCallStart(
                session_update="tool_call", tool_call_id=tool_id, title=title, kind=kind, status="pending"
            )
        else:
            update = schema.ToolCallProgress(
                session_update="tool_call_update", tool_call_id=tool_id, status=status
            )
        await self._update(session_id, update)

    async def prompt(self, session_id: str, prompt: Any, **kwargs: Any) -> schema.PromptResponse:
        self.cancelled.discard(session_id)
        text = " ".join(getattr(block, "text", "") or "" for block in prompt).strip()
        ask = text.splitlines()[-1].strip() if text else ""
        word = ask.split(" ", 1)[0].lower()

        if word == "write":
            path = ask[6:].strip() or "notes.md"
            tool_id = f"t-{uuid.uuid4().hex[:6]}"
            await self._tool(session_id, tool_id, f"Write {path}", "edit", "pending")
            answer = await self.conn.request_permission(
                session_id=session_id,
                tool_call=schema.ToolCallUpdate(tool_call_id=tool_id, title=f"Write {path}", kind="edit", raw_input={"path": path}),
                options=[
                    schema.PermissionOption(option_id="allow", name="Allow", kind="allow_once"),
                    schema.PermissionOption(option_id="reject", name="Reject", kind="reject_once"),
                ],
            )
            outcome = answer.outcome
            allowed = getattr(outcome, "outcome", "") == "selected" and getattr(outcome, "option_id", "") == "allow"
            await self._tool(session_id, tool_id, f"Write {path}", "edit", "completed" if allowed else "failed")
            await self._say(session_id, f"Wrote {path}." if allowed else f"Did not write {path}.")
        elif word == "tool":
            tool_id = f"t-{uuid.uuid4().hex[:6]}"
            await self._tool(session_id, tool_id, "List files", "execute", "pending")
            await self._tool(session_id, tool_id, "List files", "execute", "in_progress")
            await self._update(
                session_id,
                schema.ToolCallProgress(
                    session_update="tool_call_update",
                    tool_call_id=tool_id,
                    status="completed",
                    content=[
                        schema.ContentToolCallContent(
                            type="content", content=schema.TextContentBlock(type="text", text="a.txt\nb.txt")
                        )
                    ],
                ),
            )
            await self._say(session_id, "Found 2 files.")
        elif word == "plan":
            await self._update(
                session_id,
                schema.AgentPlanUpdate(
                    session_update="plan",
                    entries=[
                        schema.PlanEntry(content="Read the code", priority="high", status="completed"),
                        schema.PlanEntry(content="Make the change", priority="high", status="in_progress"),
                        schema.PlanEntry(content="Run the tests", priority="medium", status="pending"),
                    ],
                ),
            )
            await self._say(session_id, "Plan is up.")
        elif word == "think":
            await self._update(
                session_id,
                schema.AgentThoughtChunk(
                    session_update="agent_thought_chunk",
                    content=schema.TextContentBlock(type="text", text="Thinking it over."),
                ),
            )
            await self._say(session_id, "Done thinking.")
        elif word == "slow":
            for _ in range(300):
                if session_id in self.cancelled:
                    return schema.PromptResponse(stop_reason="cancelled")
                await asyncio.sleep(0.1)
            await self._say(session_id, "Finally done.")
        elif word == "fail":
            raise acp.RequestError.internal_error({"details": "fake failure"})
        elif word == "auth":
            raise acp.RequestError.auth_required({"details": "not signed in"})
        elif word == "crash":
            await self._say(session_id, "About to crash.")
            os._exit(3)
        elif word == "empty":
            pass
        else:
            await self._say(session_id, f"Echo: {ask}")

        if session_id in self.cancelled:
            return schema.PromptResponse(stop_reason="cancelled")
        return schema.PromptResponse(stop_reason="end_turn")


if __name__ == "__main__":
    asyncio.run(acp.run_agent(FakeAgent()))
