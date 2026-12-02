---
name: "desktop-shell"
description: "Set up, run, change and package the polly-kit Tauri v2 desktop shell: the layout of shells/desktop, the app server as a sidecar (dev from source with node, release as a Node single executable named with the target triple), the per-launch token and ready line, tray menu, the push-to-talk hotkey and its event, file pick, microphone access per OS, and signing notes for macOS, Windows and Linux. Use when editing shells/desktop, when the desktop window stays on the starting page, when the server is left running after quit, or before building a release."
license: "MIT"
metadata:
  author: "AdithyaVardhanReddyM"
  version: "0.1.0"
---

# Desktop shell (Tauri v2)

## Overview

`shells/desktop` wraps the same web UI and app server in a native window. The shell starts the
server, waits for its ready line, then points the window at the server's page with the token.
Checked on macOS (arm64) on 2026-12-02: `cargo check`, `cargo test`, a debug build without
bundling, a launch that loaded the page, and a quit that stopped the server. Windows and Linux:
**not tested**.

Versions (exact pins) and docs read on 2026-12-02:

| Part | Version | Docs |
| --- | --- | --- |
| `tauri` crate, `@tauri-apps/cli` | 2.13.0 | https://v2.tauri.app/start/create-project/ (Manual Setup) |
| `tauri-build` | 2.8.0 | same |
| `tauri-plugin-global-shortcut` | 2.4.1 | https://v2.tauri.app/plugin/global-shortcut/ |
| `tauri-plugin-dialog` | 2.9.0 | https://v2.tauri.app/plugin/dialog/ |
| Tray (`tray-icon` feature) | in `tauri` | https://v2.tauri.app/learn/system-tray/ |
| Capabilities, remote URLs | — | https://v2.tauri.app/security/capabilities/ |
| Sidecar (`externalBin`) | — | https://v2.tauri.app/develop/sidecar/ |
| Node single executable | Node 22.22+ (`--build-sea` from 25.5) | https://nodejs.org/api/single-executable-applications.html |
| `esbuild`, `postject` | 0.28.2, 1.0.0-alpha.6 | npm |
| Rust | 1.100.1 (plugins need 1.94+) | `src-tauri/rust-toolchain.toml` |

## Layout

```
shells/desktop/
  package.json              @polly-kit/desktop: dev, build, build:debug, build:sidecar, icons, standin
  pnpm-workspace.yaml       only `allowBuilds: esbuild` (written by pnpm; the folder is not in the root workspace)
  splash/index.html         shown until the server is ready; shows the error text if it fails
  scripts/standin-server.mjs  same contract as apps/server, serves one page
  scripts/build-sidecar.mjs   Node SEA packer for release
  src-tauri/
    Cargo.toml  build.rs  rust-toolchain.toml
    tauri.conf.json          window created in Rust, frontendDist ../splash, withGlobalTauri
    tauri.release.conf.json  adds bundle.externalBin (merged by `pnpm build`)
    capabilities/default.json
    Info.plist  Entitlements.plist
    icons/icon.svg (+ generated PNG/ICNS/ICO: `pnpm icons`)
    src/main.rs  src/lib.rs  src/sidecar.rs
```

## Setup

```bash
cd shells/desktop
pnpm install --ignore-workspace --allow-build=esbuild   # outside the root workspace on purpose
cd src-tauri && cargo check && cargo test                # rustup installs 1.100.1 on first run
cd .. && pnpm build:debug                                # target/debug/polly-kit-desktop
pnpm dev                                                 # tauri dev
```

Linux needs the WebKitGTK and build packages from https://v2.tauri.app/start/prerequisites/.
Windows needs WebView2 (present on Windows 11) and the MSVC build tools.

## Sidecar

Contract from `docs/contracts.md`: env `APP_TOKEN` (64 hex chars, fresh each launch) and
`APP_PORT=0`; the server prints `APP_SERVER_READY port=<n>`; the shell loads
`http://127.0.0.1:<n>/?token=<token>`.

- **Debug builds** (`tauri dev`, `build:debug`): `node --import tsx apps/server/src/main.ts`
  from the repo root, with `std::process::Command`. `APP_SERVER_ENTRY=<path>` picks another
  entry; `APP_NODE=<path>` another node. If `apps/server/src/main.ts` is missing, the stand-in
  runs. A GUI launch on macOS has a short `PATH`: set `APP_NODE` if `node` is not found.
- **Release builds**: the executable `polly-kit-server` next to the shell executable (Tauri
  copies `binaries/polly-kit-server-<triple>` there and drops the triple). The shell does not
  use the shell plugin, so the web page gets no process permissions.
- **Stop**: `RunEvent::Exit` kills and reaps the child (tray Quit, Cmd+Q). Closing the window
  only hides it. Known limit: if the shell is killed hard, or quits while waiting for the
  ready line, the server can keep running.
- The ready wait is 60 s; then the splash page shows the reason in words.

### Packing the server (release)

```bash
node scripts/build-sidecar.mjs                         # apps/server/src/main.ts
node scripts/build-sidecar.mjs --entry shells/desktop/scripts/standin-server.mjs
```

Steps: esbuild bundles the entry to one CommonJS file; Node 25.5+ uses `node --build-sea`,
older Node writes a blob with `--experimental-sea-config` and injects it into a copy of `node`
with postject; on macOS the result is ad-hoc signed. Output:
`src-tauri/binaries/polly-kit-server-<rustc --print host-tuple>[.exe]` (about 67 MB with Node 25).
Checked on macOS arm64 with the stand-in (postject path, Node 25.2): the binary printed the
ready line. Not checked: the real server bundle, `--build-sea`, Windows, Linux.

Limits: one binary per OS and architecture, built on that machine (no cross builds). Native
addons and files read from disk at runtime are not bundled: add them as SEA `assets`. Code that
needs ESM-only features (`import.meta.url`, top-level await) breaks in the CommonJS bundle:
switch to `mainFormat: "module"` (Node 25.5+) if the server needs them.

## Tray, hotkey, file pick

- Tray menu: Show, Quit. Left click opens the menu.
- Hotkey `CommandOrControl+Shift+Space` (registered in Rust): on press shows and focuses the
  window, then emits `app:push-to-talk` with `{ state: "pressed" }`; on release
  `{ state: "released" }`. Web code:
  `window.__TAURI__?.event.listen("app:push-to-talk", (e) => e.payload.state)`.
- File pick: `window.__TAURI__?.dialog.open({ multiple: false, directory: false })` returns
  a path or null. Allowed: `dialog:allow-open`, `allow-save`, `allow-message`.
- The capability allows the remote origin `http://127.0.0.1:*` so the server page gets the API.

## Microphone per OS

The web UI records with `navigator.mediaDevices.getUserMedia({ audio: true })`.

| OS | What is set | Status |
| --- | --- | --- |
| macOS | `NSMicrophoneUsageDescription` in `src-tauri/Info.plist` (merged into the bundle's plist); `com.apple.security.device.audio-input` in `Entitlements.plist` for the hardened runtime | Build checked; the mic prompt was not exercised. In `tauri dev` and unbundled runs macOS asks on behalf of the terminal, not the app. |
| Windows | WebView2 shows its own permission prompt | not tested |
| Linux | WebKitGTK; may need a permission-request handler in wry before `getUserMedia` resolves | not tested |

## Signing notes

Never sign, notarize or publish from an agent session. These are the user's steps with the
user's keys. Docs: https://v2.tauri.app/distribute/sign/macos/,
https://v2.tauri.app/distribute/sign/windows/, https://v2.tauri.app/distribute/sign/linux/.

- **macOS**: a Developer ID Application certificate. `APPLE_SIGNING_IDENTITY` (or
  `bundle.macOS.signingIdentity`) signs the app and the sidecar; notarization uses
  `APPLE_ID` + `APPLE_PASSWORD` (app-specific) + `APPLE_TEAM_ID`, or `APPLE_API_ISSUER` +
  `APPLE_API_KEY` + `APPLE_API_KEY_PATH`. The hardened runtime applies to the Node sidecar too:
  V8 likely needs `com.apple.security.cs.allow-jit` (and possibly
  `com.apple.security.cs.allow-unsigned-executable-memory`) in the entitlements the sidecar is
  signed with. Not verified: test a notarized build before relying on it.
- **Windows**: an Authenticode certificate (`bundle.windows.certificateThumbprint`,
  `digestAlgorithm`, `timestampUrl`) or a `signCommand` for cloud signing. Sign the sidecar
  `.exe` as well, or SmartScreen flags it. Not tested.
- **Linux**: no OS signing. AppImage can carry a GPG signature (`SIGN=1` and the key env vars
  from the docs); `.deb`/`.rpm` are signed by the repository that serves them. Not tested.
