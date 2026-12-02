# The JS bridge (macOS shell)

The web UI runs in a WKWebView. It talks to the shell through one message handler, `app`, and
the shell answers through one function the page defines. Messages are JSON objects with a
`type`. The types live in `KitCore/Sources/KitCore/BridgeMessage.swift` and are tested against
`KitCore/Tests/KitCoreTests/Fixtures/bridge.json`.

```ts
// page -> shell
window.webkit?.messageHandlers?.app?.postMessage({ type: "permissions.get" });

// shell -> page
window.appShell = { receive(message) { /* switch on message.type */ } };
```

Outside the app (a plain browser) `window.webkit` is missing: check for it and do nothing, so
the page works the same in a browser.

## Rules

- Only the main frame of a local page (`http://127.0.0.1:*` or `http://localhost:*`) is heard.
  A message from any other origin or from an iframe is dropped.
- A message that does not decode (unknown `type`, a missing or wrong field) is dropped with no
  answer.
- Each feature asks for its macOS permission the first time it is used. Without it the answer is
  `error {code: "permission"}` and the system prompt (or System Settings) shows; ask again after
  the user allows it.
- Screen text and screenshots are untrusted data. The page or server must mark them as data
  before a model sees them, and must not write them to disk.
- There are no action messages (click, type, press). Accessibility is read only. An action added
  later must pass `RiskGuard` (`KitCore/Sources/KitCore/Fixtures/risk.json`) on what the shell
  itself reads, whatever the page asked for.

## Page to shell

| type | Fields | Answer |
| --- | --- | --- |
| `shell.hello` | none | `shell.info` |
| `panel.open` | `open: boolean` | none. The notch panel grows to the whole display (`true`) or back to the notch (`false`) |
| `panel.hitRects` | `rects: [x, y, w, h][]`, page points from the top left, at most 64, no negative sizes | none. The panel takes clicks only inside these; `[]` passes every click through |
| `permissions.get` | none | `permissions` |
| `permissions.request` | `kind: "microphone" \| "screenRecording" \| "accessibility" \| "inputMonitoring"` | `permissions`, then again each time a state changes, for 60 s |
| `capture.screen` | `id: string` (1 to 64 chars), `scope?: "window" \| "screen"` (default `window`) | `capture.result` or `error` |
| `ax.snapshot` | `id: string` | `ax.result` or `error` |
| `link.open` | `url: string`, http or https only | none. Opens in the default browser |

## Shell to page

| type | Fields |
| --- | --- |
| `shell.info` | `version`, `notch: {w, h}` (points), `hasNotch` |
| `permissions` | `state: {microphone, screenRecording, accessibility, inputMonitoring}`, each `"granted"`, `"ask"` (the system prompt will show) or `"settings"` (only System Settings can change it) |
| `capture.result` | `id`, `mime: "image/jpeg"`, `base64`, `frame: [x, y, w, h]` (global points, top-left origin), `size: [w, h]` (pixels, long side at most 1568) |
| `ax.result` | `id`, `app` (name), `truncated`, `elements: [{id, role, label, value, secure, depth, frame?}]`. Caps: 300 elements, depth 12, 200 characters a value, 20 KB, 400 ms. A secure field's value is never read |
| `error` | `id?`, `code`: `permission`, `no-window`, `no-display`, `failed` |

## Surfaces

- The main window loads `http://127.0.0.1:<port>/?token=<token>` (Debug: `APP_WEB_URL` in the
  scheme's environment loads another local origin instead, with `?token=`).
- The notch panel loads the same URL with `&surface=notch`. The page should then draw only the
  notch on a transparent background and report its visible parts with `panel.hitRects`.
