"""A pass-through tap on one harness's ACP stdio. Put it in front of the real command:

    python acp_tap.py <log folder> <label> -- kiro-cli acp

It starts the command, copies bytes both ways unchanged, and writes each JSON-RPC line to
`<log folder>/<label>-<time>-<pid>.jsonl` as:

    {"t": <epoch s>, "dir": "in" | "out" | "err", "msg": <parsed line or {"raw": text}>}

"in" is your app to the harness, "out" the harness to your app, "err" its stderr. The first
line is {"dir": "start", ...} and the last {"dir": "exit", "code": n}.

Values under any `env` or `headers` key are replaced with "[redacted]": `session/new` carries
your MCP servers' tokens there. Turn the tap on only in dev runs (for example behind an env
variable your app reads); never ship it on by default.
"""

import asyncio
import json
import os
import signal
import sys
import time
from pathlib import Path
from typing import Any

REDACT_KEYS = {"env", "headers"}
LOG_LIMIT = 200_000  # longer lines are logged clipped, never passed on clipped
STREAM_LIMIT = 64 * 1024 * 1024


def redact(value: Any) -> Any:
    if isinstance(value, dict):
        out: dict[str, Any] = {}
        for k, v in value.items():
            if k in REDACT_KEYS and v:
                if isinstance(v, list):
                    out[k] = [{**e, "value": "[redacted]"} if isinstance(e, dict) and "value" in e else "[redacted]" for e in v]
                elif isinstance(v, dict):
                    out[k] = {kk: "[redacted]" for kk in v}
                else:
                    out[k] = "[redacted]"
            else:
                out[k] = redact(v)
        return out
    if isinstance(value, list):
        return [redact(v) for v in value]
    return value


def parse_line(line: bytes) -> Any:
    text = line.decode("utf-8", "replace").rstrip("\r\n")
    if len(text) > LOG_LIMIT:
        return {"raw": text[:LOG_LIMIT], "clipped": len(text)}
    try:
        return redact(json.loads(text))
    except ValueError:
        return {"raw": text}


class Tap:
    def __init__(self, path: Path) -> None:
        self.file = path.open("a", encoding="utf-8")

    def write(self, direction: str, msg: Any) -> None:
        self.file.write(json.dumps({"t": round(time.time(), 3), "dir": direction, "msg": msg}) + "\n")
        self.file.flush()


async def pipe(reader: asyncio.StreamReader, write: Any, drain: Any, tap: Tap, direction: str) -> None:
    while line := await reader.readline():
        write(line)
        if drain is not None:
            await drain()
        if line.strip():
            msg = parse_line(line) if direction != "err" else {"raw": line.decode("utf-8", "replace").rstrip()}
            tap.write(direction, msg)


async def run(folder: Path, label: str, command: list[str]) -> int:
    folder.mkdir(parents=True, exist_ok=True)
    tap = Tap(folder / f"{label}-{time.strftime('%Y%m%d-%H%M%S')}-{os.getpid()}.jsonl")
    proc = await asyncio.create_subprocess_exec(
        *command,
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
        limit=STREAM_LIMIT,
    )
    tap.write("start", {"pid": os.getpid(), "child": proc.pid, "label": label, "cwd": os.getcwd(), "command": command[0]})
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
        loop.add_signal_handler(sig, lambda: proc.returncode is None and proc.terminate())

    stdin = asyncio.StreamReader(limit=STREAM_LIMIT)
    await loop.connect_read_pipe(lambda: asyncio.StreamReaderProtocol(stdin), sys.stdin)
    out_w, out_proto = await loop.connect_write_pipe(asyncio.streams.FlowControlMixin, sys.stdout)
    stdout = asyncio.StreamWriter(out_w, out_proto, None, loop)
    assert proc.stdin and proc.stdout and proc.stderr
    child_in = proc.stdin

    async def to_child() -> None:
        await pipe(stdin, child_in.write, child_in.drain, tap, "in")
        child_in.close()  # the app closed its end: pass end of input on

    def to_err(b: bytes) -> None:
        sys.stderr.buffer.write(b)
        sys.stderr.buffer.flush()

    tasks = [
        asyncio.create_task(to_child()),
        asyncio.create_task(pipe(proc.stdout, stdout.write, stdout.drain, tap, "out")),
        asyncio.create_task(pipe(proc.stderr, to_err, None, tap, "err")),
    ]
    code = await proc.wait()
    await asyncio.gather(*tasks[1:], return_exceptions=True)
    tasks[0].cancel()
    tap.write("exit", {"code": code})
    return code


def main() -> None:
    args = sys.argv[1:]
    if len(args) < 4 or args[2] != "--":
        print("usage: acp_tap.py <log folder> <label> -- <command...>", file=sys.stderr)
        sys.exit(2)
    code = asyncio.run(run(Path(args[0]), args[1], args[3:]))
    sys.exit(code if code >= 0 else 128 - code)  # a killed harness exits like a killed process


if __name__ == "__main__":
    main()
