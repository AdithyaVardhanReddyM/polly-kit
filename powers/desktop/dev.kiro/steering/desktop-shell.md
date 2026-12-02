---
inclusion: fileMatch
fileMatchPattern: ["shells/desktop/**"]
---

# Desktop shell rules

1. **The shell owns the server's life.** It starts the server with a fresh `APP_TOKEN` and
   `APP_PORT=0`, waits for `APP_SERVER_READY port=<n>`, loads `http://127.0.0.1:<n>/?token=`,
   and kills the child on exit. Any new exit path must go through `RunEvent::Exit`.
2. **One hotkey.** `CommandOrControl+Shift+Space` shows and focuses the window and emits
   `app:push-to-talk` with `{ state: "pressed" | "released" }`. Add no second global hotkey
   without asking: global keys collide with other apps.
3. **Capabilities stay small.** The page is remote, so each permission in
   `src-tauri/capabilities/default.json` is reachable from web code. No shell or fs permissions.
4. **Microphone is web-side.** Use `getUserMedia` in the page. On macOS keep
   `NSMicrophoneUsageDescription` in `Info.plist` and `com.apple.security.device.audio-input`
   in `Entitlements.plist`.
5. **Check builds, never ship builds.** `cargo check`, `cargo test`, `tauri build --debug --no-bundle`.
   No signing, notarization or `--publish` from a session.
6. **Pinned versions.** `tauri` 2.13.0, `tauri-build` 2.8.0, `tauri-plugin-dialog` 2.9.0,
   `tauri-plugin-global-shortcut` 2.4.1, `@tauri-apps/cli` 2.13.0, Rust 1.100.1 via
   `src-tauri/rust-toolchain.toml` (the plugins need 1.94+).
