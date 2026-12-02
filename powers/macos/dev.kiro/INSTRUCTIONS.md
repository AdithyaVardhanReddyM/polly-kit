# polly-kit macOS shell

You are working on the native Mac shell of a polly-kit app: `shells/macos/`, a SwiftUI app that
runs the app server and shows the same web UI in a WKWebView, plus what only native code can do
(menu bar, notch panel, screen capture, Accessibility reads, permissions).

## First steps

1. Read `skills/macos/SKILL.md` for the layout, the bridge, how to build and the Mac traps.
2. Run the logic tests: `cd shells/macos/KitCore && swift test`. They need no Mac permission,
   no window and no server.
3. Build the app: `cd shells/macos && xcodegen generate && xcodebuild -scheme PollyKit -configuration Debug CODE_SIGNING_ALLOWED=NO build`.

## Map

| Path | What it is |
| --- | --- |
| `project.yml` | XcodeGen spec (the `.xcodeproj` is generated and git-ignored) |
| `App/` | `App.swift` (WindowGroup + MenuBarExtra, app delegate), `AppState.swift` |
| `Server/ServerProcess.swift` | spawns `node --import tsx apps/server/src/main.ts`, token, ready line, log tail |
| `Web/WebSurface.swift` | WKWebView factory: Writing Tools and inline predictions off, the `app` handler |
| `Web/Bridge.swift`, `docs/bridge.md` | the typed bridge, one per web view |
| `Features/Notch/` | `OverlayPanel` (click-through with hit rects), `NotchController`, front app and screen choice |
| `Features/Capture/ScreenGrab.swift` | ScreenCaptureKit still to JPEG bytes, own windows excluded |
| `Features/Accessibility/AXSnapshot.swift` | read-only snapshot of the front window, with caps |
| `Features/Permissions/` | ask on first use, System Settings deep links, the drag-helper guide |
| `Support/` | `Info.plist`, `App.entitlements` |
| `KitCore/` | Swift package with no UI: `NotchGeometry`, `CoordinateMap`, `RiskGuard` + `Fixtures/risk.json`, `HotkeyState`, `AXSnapshotCaps`, `BridgeMessage`, `ServerOutput`, `JSONSafe` |

## Rules while this power is active

See `steering/macos.md`.
