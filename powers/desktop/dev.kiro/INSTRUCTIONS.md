# polly-kit desktop

You are working on `shells/desktop`, the Tauri v2 shell that wraps the polly-kit web UI and
app server in a native window with a tray menu, one global hotkey, file pick and microphone
access.

## First steps

1. Read the skill `desktop-shell` for the layout, the sidecar contract and the commands.
2. Install the shell's own dependencies inside `shells/desktop` with
   `pnpm install --ignore-workspace --allow-build=esbuild` (the folder is outside the pnpm workspace).
3. Check with `cargo check` and `cargo test` in `shells/desktop/src-tauri` before and after a change.

| Task | Where |
| --- | --- |
| Window, tray, hotkey, exit | `src-tauri/src/lib.rs` |
| Starting and stopping the server | `src-tauri/src/sidecar.rs` |
| What the web page may call | `src-tauri/capabilities/default.json` |
| Microphone text and entitlement (macOS) | `src-tauri/Info.plist`, `src-tauri/Entitlements.plist` |
| Release server executable | `scripts/build-sidecar.mjs`, `src-tauri/tauri.release.conf.json` |

## Rules while active

- The server contract lives in `docs/contracts.md`: `APP_TOKEN`, `APP_PORT=0`, ready line
  `APP_SERVER_READY port=<n>`. Do not change it from the shell.
- Never sign, notarize or publish from an agent session. `tauri build --debug --no-bundle` is
  the check build.
- Keep the capability list short: the page is remote (`http://127.0.0.1:<port>`), so every
  permission added there is reachable from the web UI.
- Mark Windows and Linux behaviour as not tested unless it was run there.
