#!/bin/sh
# Starts the acp-app-kit MCP server. Stdout is the MCP channel: setup output goes to stderr.
# uv reads the server's dependencies from its header (PEP 723) and caches them, so the first
# start takes a few seconds and later ones are instant. The power's folder is never written.
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
PATH="$PATH:$HOME/.local/bin:$HOME/.cargo/bin:/opt/homebrew/bin:/usr/local/bin"
if ! command -v uv >/dev/null 2>&1; then
  echo "acp-app-kit: uv is needed (https://docs.astral.sh/uv/getting-started/installation/)." >&2
  exit 1
fi
exec uv run --quiet --no-project --script "$HERE/server.py"
