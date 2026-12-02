---
name: "macos"
description: "Work on the polly-kit macOS shell (shells/macos): a SwiftUI app that spawns the app server, shows the web UI in a WKWebView with one typed JS bridge, and adds a click-through notch panel, ScreenCaptureKit stills in memory, read-only Accessibility snapshots and permissions asked on first use. Covers the layout, building with XcodeGen, the bridge, signing, and the Mac traps. Use when changing shells/macos or adding a native feature."
license: "MIT"
metadata:
  version: "0.1.0"
---

# macOS shell

## Overview

`shells/macos` wraps the same web UI and server as the browser and the Tauri shell. The app:

1. Spawns the server with a fresh token and `APP_PORT=0`, waits for `APP_SERVER_READY port=<n>`,
   keeps the last 200 log lines, and stops the server when it quits.
2. Loads `http://127.0.0.1:<n>/?token=<token>` in a WKWebView. A failure shows the reason, the
   log and Try again; nothing shows while it starts.
3. Offers, through the bridge (`shells/macos/docs/bridge.md`): the notch panel, a screenshot of
   the front window or display, an Accessibility snapshot of the front window, and permission
   states and requests.
4. Has a menu bar item: Open Window, Show/Hide Notch Panel, Restart Server, Quit.

Logic with no UI lives in the `KitCore` Swift package and is tested on JSON fixtures; the app
files only call AppKit, WebKit, ScreenCaptureKit and Accessibility.

## Prerequisites

- [ ] Xcode 26 or later (built with Xcode 27.1, Swift 6.4, macOS 26 deployment target)
- [ ] XcodeGen (`brew install xcodegen`; tested with 2.46.0)
- [ ] Node 22.22+ and `pnpm install` in the repo root (the server runs from source in Debug)

## Build and test

```bash
cd shells/macos/KitCore && swift test                    # logic, fixtures, no Mac permissions
cd shells/macos && xcodegen generate                     # PollyKit.xcodeproj (git-ignored)
xcodebuild -scheme PollyKit -configuration Debug -derivedDataPath build/DerivedData CODE_SIGNING_ALLOWED=NO build
```

To run it, open `PollyKit.xcodeproj` and press Run (Xcode signs to run locally when no team is
set). Permissions stick better to a signed build.

The Xcode project builds `KitCore` as a framework from the same sources as the package, so the
app build resolves no packages. Debug env (Xcode scheme > Run > Environment):
`APP_WEB_URL=http://127.0.0.1:5173` loads the Vite dev server instead of the server's page.

## Make it yours

- Bundle id: `PRODUCT_BUNDLE_IDENTIFIER` in `project.yml` (placeholder `dev.polly-kit.app`).
  Changing it resets every macOS permission the app had.
- Signing: set `DEVELOPMENT_TEAM` in `project.yml`. Ship with Developer ID and notarization; the
  app is not sandboxed (it spawns the server and agent CLIs), so it cannot go to the Mac App Store
  as is.
- Name: `name`, `PRODUCT_NAME` and the target in `project.yml`, `CFBundleDisplayName` in
  `Support/Info.plist`, and the strings in `App/App.swift`.
- Release has no bundled server or Node yet (`ServerProcess.launchCommand` returns nil and the
  window says so). Bundle a single-executable server into `Contents/Resources` before shipping.

## Add a bridge message

1. Add the case to `InboundMessage` (or `OutboundMessage`) in
   `KitCore/Sources/KitCore/BridgeMessage.swift`, with its checks in `decode`.
2. Add fixture cases (good and bad) to `KitCore/Tests/KitCoreTests/Fixtures/bridge.json`.
3. Handle it in `Web/Bridge.swift`. If it needs a permission, check it first and ask on first use
   (`Permissions.request(kind, byFeature: true)`), answering `error {code: "permission"}`.
4. Add its row to `docs/bridge.md`. Run `swift test` and the Xcode build.

## Mac traps

| Trap | What to do |
| --- | --- |
| A GUI app's PATH is `/usr/bin:/bin` | `ServerProcess.searchPath` adds Homebrew, `~/.local/bin`, Volta, Bun, pnpm |
| A stray server outlives the app after `pkill` or a crash in Xcode | Quit from the menu; `stop()` sends SIGTERM, then SIGKILL after 2 s. The server should also exit when its parent goes |
| A ready line split across two stdout chunks | `ServerOutput` holds the partial line; only stdout counts |
| Writing Tools and inline predictions float over the page's own text fields | Keep both off in every web view |
| A panel behind the hardware notch counts as hidden and WebKit stops timers and frames | `inactiveSchedulingPolicy = .none` for panel web views |
| A non-key panel's buttons swallow the first click | `acceptsFirstMouse` returns true for panels; the panel never becomes key, so the app below keeps the keyboard |
| Click-through panels eat clicks after the pointer leaves | Mouse monitors miss moves once the panel takes the mouse: also check the pointer 30 times a second while there are hit rects |
| Turning hit rects off leaves monitors running | Call `stopTracking()` before closing the panel (`NotchController.hide` does) |
| The notch is not always centred | It is the gap between `auxiliaryTopLeftArea` and `auxiliaryTopRightArea`; no notch gives a 185 x 32 pill |
| Quartz (window lists, AX) is y down, AppKit is y up | `CoordinateMap.flip` with the primary display's height |
| Accessibility and Input Monitoring often do not list the app | The drag-helper guide sits on the System Settings window with the app icon to drag in |
| macOS shows each permission prompt once | First request: the system prompt. After that: the Settings pane plus the guide. A feature asks at most once per launch, so a refusal does not pull System Settings forward on every use |
| Every Debug rebuild with a new signature, or a new bundle id, can drop granted permissions | Re-grant in System Settings; the guide helps |
| Some apps report infinite AX sizes, and `JSONSerialization` then raises an Objective-C exception that `try?` cannot catch | `JSONSafe` turns non-finite numbers into null; `AXSnapshot.frame` drops them |
| A secure field's value | Check the role before reading `AXValue`; never read it |
| Screenshots and screen text are sensitive | JPEG bytes in memory only, own windows excluded, no log; mark screen text as untrusted data before a model sees it |
| `KitCore` resources differ between SwiftPM (`Bundle.module`) and the Xcode framework | `RiskGuard.resourceBundle` picks by `SWIFT_PACKAGE`; a missing table denies every action |
| `ENABLE_HARDENED_RUNTIME` is on but an ad hoc ("run locally") signature carries no runtime flag | Xcode adds `--options runtime` only with a real identity: check `codesign -dv` shows `runtime` once your team is set, before notarizing |
| A coding agent cannot drive the app window | Verify through `swift test`, the build, the server API and the page in a browser (app-dev MCP) |
| In a sandboxed agent shell, `swift test` and `xcodebuild` fail with `sandbox_apply: Operation not permitted` | Run `swift test --disable-sandbox`, and pass `OTHER_SWIFT_FLAGS=-disable-sandbox` to `xcodebuild` (macros run in a sandbox). Not needed in a normal terminal |

## Docs checked (2026-12-02)

- WKWebViewConfiguration (`writingToolsBehavior`, `allowsInlinePredictions`):
  https://developer.apple.com/documentation/webkit/wkwebviewconfiguration
- WKPreferences `inactiveSchedulingPolicy`: https://developer.apple.com/documentation/webkit/wkpreferences
- ScreenCaptureKit (`SCScreenshotManager`, `SCContentFilter`): https://developer.apple.com/documentation/screencapturekit
- NSScreen `auxiliaryTopLeftArea`, `safeAreaInsets`: https://developer.apple.com/documentation/appkit/nsscreen
- XcodeGen project spec: https://github.com/yonaskolb/XcodeGen/blob/master/Docs/ProjectSpec.md
