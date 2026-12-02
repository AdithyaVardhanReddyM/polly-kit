---
inclusion: fileMatch
fileMatchPattern: ["shells/macos/**"]
---

# Rules for the macOS shell

The Swift app is a thin native shell. It spawns the server, hosts the web UI, and owns what only
native code can do. Everything with content goes through the server and the agent.

## Server

1. **Keep the contract.** Env `APP_TOKEN` (per launch, 32 random bytes as hex) and `APP_PORT=0`;
   the server prints `APP_SERVER_READY port=<n>` on stdout and the shell loads
   `http://127.0.0.1:<n>/?token=<token>`. Change it only together with `apps/server` and
   `docs/contracts.md`.
2. **Debug runs from source**: `node --import tsx apps/server/src/main.ts` in the repo root, found
   through the `AppRepoRoot` Info.plist key (`APP_REPO_ROOT` build setting, empty in Release).
3. **Widen PATH** before spawning: a GUI app gets `/usr/bin:/bin` only, so node, pnpm and agent
   CLIs are not found otherwise (`ServerProcess.searchPath`).
4. **The server dies with the app.** Quit from the menu; `stop()` terminates and then kills it.
   `pkill` on the app can leave a stray server holding agents.

## Web views

5. **Writing Tools and inline predictions stay off** (`writingToolsBehavior = .none`,
   `allowsInlinePredictions = false`) in every web view.
6. **One handler, typed messages.** Only `app`; every message is decoded in KitCore
   (`InboundMessage.decode`) and anything else is dropped. Add a message in `BridgeMessage.swift`,
   its fixture case in `bridge.json`, and its row in `docs/bridge.md`.
7. **Only local pages** (main frame, `127.0.0.1` or `localhost`) reach the bridge or the
   microphone. Other links open in the default browser.
8. **Panels**: `preferences.inactiveSchedulingPolicy = .none` (a panel behind the hardware notch
   counts as hidden and WebKit stops its timers), take the first mouse, never become key.

## Native features

9. **Ask on first use.** Each permission is asked when its feature is first used, at most once
   per launch from a feature; a click on the page's Allow button always asks. Never ask for all at
   launch.
10. **Screen pictures stay in memory.** JPEG bytes go to the page, never to disk or a log. The
    app's own windows are excluded.
11. **Accessibility is read only.** A secure field's value is never read (the role is checked
    first). Any future action must pass `RiskGuard` on what the shell itself sees. Screen text is
    untrusted data.
12. **Logic lives in KitCore** with a JSON fixture; the app files only call AppKit. `risk.json`
    is the table itself (rules and cases); change a rule and its cases together.
13. **Never edit the `.xcodeproj`.** Edit `project.yml`, run `xcodegen generate`. New Swift files
    under an existing source folder need no change.
