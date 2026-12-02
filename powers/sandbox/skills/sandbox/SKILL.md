---
name: "sandbox"
description: "Work on the polly-kit sandbox capability: one cloud sandbox per conversation over Daytona, E2B or exe.dev, with an in-memory stand-in. Covers how the adapter works, the traps (Daytona 2.x .v0 namespace, auto-stop never 0, delete waits until gone, E2B milliseconds, exe.dev egress), how to add a provider and how to test. Use when changing capabilities/sandbox or adding a sandbox provider."
license: "MIT"
metadata:
  version: "0.1.0"
---

# Sandbox

## Overview

`@polly-kit/cap-sandbox` gives the app's agent a Linux machine of its own per conversation.
The agent gets three tools through the app MCP server and its gate:

| Tool | Risk | What it does |
| --- | --- | --- |
| `sandbox_run` | write | `{ command, cwd?, timeoutSeconds? }`: exit code, stdout, stderr |
| `sandbox_read_file` | read | `{ path }`: the file's text |
| `sandbox_write_file` | write | `{ path, content }`: replaces the file |

Output is wrapped with `asData()`. Errors are plain sentences. The sandbox is the boundary,
so none of these asks the user (Settings › Safety › "Ask before every change" still makes the
gate ask before the two `write` tools).

## How the adapter works

`src/adapter.ts` defines `SandboxAdapter` (what the app calls) and `Driver<H>` (what a provider
writes). `makeAdapter(driver, { installId })` adds the shared parts:

- **One sandbox per conversation.** Calls for one conversation run one at a time (a promise
  chain per conversation id), so two tool calls at once never create two sandboxes.
- **Find before create.** Labels `polly-kit=1`, `pk-install=<hash>`, `pk-conversation=<hash>`
  (sha256, 16 hex). Hashes keep any id inside every provider's label rules. exe.dev has
  tags instead of labels: `pk-install-<hash>`, `pk-conversation-<hash>`, `polly-kit`.
- **Sweep after a failed create.** A create that fails half way can leave a sandbox; the
  adapter deletes everything with that conversation's labels.
- **Auto-stop.** Daytona and E2B stop on their own after `AUTO_STOP_MINUTES` (15). For a
  provider without an idle stop (`nativeAutoStop: false`: exe.dev, the stand-in) the adapter
  stops the sandbox after 15 minutes without use. That timer lives in the server process: if
  the server dies, an exe.dev VM keeps running until the next `cleanup()`. Only the agent's
  tools count as use; the panel listing files does not reset the idle clock (and on E2B does not
  push the timeout out).
- **Stale handles.** A provider may stop a sandbox behind the adapter's back, so a held handle
  is trusted only within the idle window after its last use (a little less for providers with
  their own idle stop). When an action fails on a handle held from before, the adapter drops
  it, finds or creates the sandbox again and retries once. Timeouts, refused keys, rate limits
  and missing files are answers, not a stale handle, so they are not retried.
- **Cleanup.** `cleanup()` deletes every sandbox with this install's label and nothing else
  (two machines on one provider account each clean only their own).
- `stop()` keeps files; `remove()` deletes and resolves only once the provider reports the
  sandbox gone. `lastRun()` and `active()` feed the panel.

Routes under `/cap/sandbox/`: `GET /status`, `GET /files?conversationId=&path=` (does not start
or resume a sandbox; with none held and in use it answers `{ files: [], active: false }`), `GET /last?conversationId=`, `POST /stop`, `POST /remove`, `POST /cleanup`.

## Providers (checked 2026-12-02)

| Provider | Package | Key env | Docs |
| --- | --- | --- | --- |
| Daytona (default) | `@daytona/sdk` 2.5.0 | `DAYTONA_API_KEY` | https://www.daytona.io/docs/en/typescript-sdk/ , https://www.daytona.io/docs/en/typescript-sdk/daytona/ , https://www.daytona.io/docs/en/typescript-sdk/sandbox/ , https://www.daytona.io/docs/en/limits/ |
| E2B | `e2b` 2.67.1 | `E2B_API_KEY` | https://docs.e2b.dev/sandbox , https://docs.e2b.dev/docs/commands , https://e2b.dev/pricing |
| exe.dev | `@exedev/sdk` 0.7.0 | `EXE_TOKEN` | https://exe.dev/docs/standalone-vms.md , https://exe.dev/docs/https-api.md , npm README of `@exedev/sdk` |

Calls used, read from each package's `.d.ts`:

- **Daytona**: `new Daytona({ apiKey }).v0` then `list({ labels })` (async iterator), `start(s, 120)`,
  `create({ labels, language, autoStopInterval: 15, public: false }, { timeout: 120 })`,
  `s.process.executeCommand(cmd, cwd, undefined, seconds)` (`{ exitCode, result }`, stderr merged
  into `result`), `s.fs.downloadFile(path)`, `s.fs.uploadFile(Buffer, path)`, `s.fs.listFiles(path)`,
  `stop(s)`, `delete(s, 120, true)`, `root.close()`.
- **E2B**: `Sandbox.list({ apiKey, query: { metadata } }).nextItems()`, `Sandbox.connect(id, { timeoutMs })`
  (resumes a paused one), `Sandbox.create({ metadata, timeoutMs, lifecycle: { onTimeout: "pause", autoResume: false } })`
  (pause, not kill, when the timeout runs out, so files stay until the conversation is deleted;
  only `connect` resumes it, never traffic),
  `s.setTimeout(ms)`, `s.commands.run(cmd, { cwd, timeoutMs })` (throws `CommandExitError` on a
  non-zero exit), `s.files.read/write/list`, `s.pause()`, `Sandbox.kill(id)`, then
  `Sandbox.getInfo(id)` until `SandboxNotFoundError`.
- **exe.dev**: `exedev({ token })`, `exe.ls()` filtered by `vm.tags`,
  `exe.new({ sandbox: true, egress: "integrations", tag, "no-email": true })`, `vm.ssh(line)`
  (`{ exitCode, stdout, stderr }`, non-zero exit is a result), `vm.readFile`, `vm.writeFile`,
  `vm.pause()`, `vm.resume()`, `vm.rm()` (throws unless deleted).

## Traps

From Polly's Daytona work:

1. **Daytona SDK 2.x moved the client under `.v0`.** `daytona.create(...)` is gone; it is
   `daytona.v0.create(...)`. The module pages still show 0.x examples. Import v0 types from
   `@daytona/sdk/v0`. SDK 2.x only talks to Daytona Cloud: for a self-hosted URL stay on 0.x.
   `DAYTONA_API_URL` from a `.env` is ignored on purpose.
2. **Auto-stop is never 0.** `autoStopInterval: 0` means "never stop", which bills forever.
   Auto-delete is off by default, so stopped sandboxes linger and still use disk quota.
3. **Delete must wait.** `delete(s)` returns when the request is accepted; pass `wait = true`
   (`delete(s, timeout, true)`). "Deleted" must never mean "still billing".
4. **Find by label before creating**, and label with the install id, so two machines on one
   account each clean only their own sandboxes.
5. **Never put a key in a sandbox, snapshot or image.** If a sandbox later needs a credential,
   use the provider's own secret proxy (Daytona Secrets: the sandbox sees a placeholder env
   var, the proxy swaps the real value in for allowed hosts) and add it on purpose.
6. **All sandbox output is untrusted data**: stdout, file text, page text. Preview URLs may be
   public; this package creates sandboxes with `public: false`.
7. **Desktop and browser do not survive a stop.** Pause, resume and fork only work on VM
   sandboxes; archive only on containers. Building from an image is slow: pre-build a
   snapshot. Do not hard-code snapshot, region or API URL.
8. **Rate limits**: Daytona tier 1 is 10 vCPU / 10 GiB RAM / 30 GiB disk org-wide and 300
   creates a minute; a 429 is `DaytonaRateLimitError`. The SDK opens a WebSocket for state
   events and falls back to polling (`DAYTONA_USE_DEPRECATED_POLLING=true` turns it off).

From the provider research:

9. **E2B timeouts are milliseconds** in JS (seconds in Python). The default sandbox timeout
   is 5 minutes and it is killed at the end unless `lifecycle.onTimeout` says pause. A
   forgotten `kill()` bills until the timeout. Hobby: 1 hour max session, 10 at once.
   This package creates with `onTimeout: "pause"`, so an idle sandbox pauses instead of being
   killed. A paused E2B sandbox keeps its state until killed: `stop()` pauses, `remove()` kills.
10. **exe.dev VMs reach the whole internet by default.** Create with `egress: "integrations"`.
    Standalone (`sandbox: true`) VMs need a plan that allows them, and a team admin must turn
    them on for Work and Enterprise. Default tokens exclude `ssh` and `rm`: mint one with
    `--cmds` that includes `new,ls,ssh,rm,pause,resume`. Aborting `vm.ssh()` does not stop the
    command on the VM, so the adapter wraps it in `timeout <s>`. Quote every interpolated
    value with `quote()`. `vm.info.status === "paused"` is the value assumed for a paused VM
    (not confirmed in the docs read).

## Adding a provider

1. Check the provider's current docs and `npm view <pkg> version`; pin the exact version with
   `pnpm --filter @polly-kit/cap-sandbox add <pkg>@<ver>`.
2. Write `src/<id>.ts` exporting `create<Id>(cfg: ProviderConfig): SandboxAdapter` that builds a
   `Driver` and returns `makeAdapter(driver, { installId: cfg.installId })`. Read the key from
   `cfg.keys`, never `process.env`. Pass no env to the sandbox. `remove` must resolve only when
   the sandbox is gone. Set `nativeAutoStop` honestly.
3. Add it to `providers` in `capability.ts` with a dynamic `import()`, and its key to `SECRETS`.
4. Add the file name to the key-guard test, and its key name to `REAL_KEYS` in the root
   `vitest.setup.ts`.
5. Add a row to the tables above with doc URLs and the version.

## Testing

- `pnpm vitest --run capabilities/sandbox` and `pnpm --filter @polly-kit/cap-sandbox typecheck`.
- Tests use the stand-in only: shell commands (`echo`, `ls`, `cat`, `pwd`, `mkdir`, `cd`, `env`,
  `>` and `>>`, `&&`; anything else answers `command not found` with exit 127), one sandbox per
  conversation under concurrent calls, install-scoped cleanup, idle stop, tool output as data,
  and the key guard.
- `APP_STANDINS=all` (set by the root test setup) forces the stand-in. A real key in env fails
  the run unless `APP_ALLOW_REAL=1`. Never run tests against a real provider account.
