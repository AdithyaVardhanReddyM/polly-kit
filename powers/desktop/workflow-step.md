# Workflow step: desktop shell

What a workflow does when the user asks for the desktop app.

1. **Ask:** "Do you want the desktop app on macOS, Windows, Linux, or several?" Only the
   machine you build on can be built: one sidecar and one bundle per OS and architecture.
2. **Check tools:** `rustc --version` inside `shells/desktop/src-tauri` (the toolchain file
   pins 1.100.1; rustup installs it), `node --version` (22.22+). On Linux, the WebKitGTK
   packages from https://v2.tauri.app/start/prerequisites/.
3. **Install:** `cd shells/desktop && pnpm install --ignore-workspace --allow-build=esbuild`.
4. **Wire:** nothing in `app.config.ts`. The web UI may listen for `app:push-to-talk`
   (`window.__TAURI__.event.listen`) and call `window.__TAURI__.dialog.open` when
   `window.__TAURI__` exists; it must still work in a plain browser.
5. **Run in dev:** `pnpm --dir shells/desktop dev`. Without `apps/server/src/main.ts` the
   shell runs `scripts/standin-server.mjs` instead.
6. **Tests to run:** `cargo test` and `cargo check` in `shells/desktop/src-tauri`, then
   `pnpm --dir shells/desktop build:debug`. Launch the debug build once and check the window
   shows the app page and the server stops when you quit.
7. **Release (user's machine, user's keys):** `pnpm --dir shells/desktop build` packs the
   server (`scripts/build-sidecar.mjs`) and bundles. Signing is the user's step; see the skill.
8. **Report:** which OS was built and launched, and mark the others "not tested".
