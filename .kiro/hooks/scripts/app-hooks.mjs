#!/usr/bin/env node
// The repo's Kiro hooks: one script, one subcommand per hook. The standalone files in .kiro/hooks/
// are the only place they are wired (agents carry no inline hooks, so nothing fires twice).
//
// What Kiro does with the result depends on the trigger (https://kiro.dev/docs/hooks/types.md):
//   SessionStart, PostCompact  exit 0 adds stdout to the agent's context.
//   PreToolUse                 exit 2 blocks the call and returns stderr to the agent; 0 lets it run.
//   PostToolUse, PostFileSave, PostTaskExec
//                              the event already happened; non-zero shows stderr as a warning.
//   PreTaskExec                exit 2 would block the task; task-start never does.
//   Stop                       exit 0 ends the turn and stdout is NOT read. To send the agent back
//                              to work, print {"decision":"block","reason":"..."} and exit 0. Exit 1
//                              also starts another turn, so the finish check never exits 1.
// A guard or the finish check that crashes exits 0: a broken check never blocks work or loops.
// State (session start, test runs, task start) lives in .kiro/hooks/.state/, which ignores itself in git.
// Nothing here reads a secret's value: secret files are only checked by name.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

// APP_HOOKS_ROOT is a test seam (app-hooks.test.mjs runs against temp repos); Kiro never sets it.
const ROOT = resolve(process.env.APP_HOOKS_ROOT || join(dirname(fileURLToPath(import.meta.url)), "../../.."));
const STATE = join(ROOT, ".kiro/hooks/.state");
const HOME = process.env.HOME ?? "";
process.env.PATH = [`${HOME}/Library/pnpm`, `${HOME}/.local/share/pnpm`, `${HOME}/.local/bin`, "/opt/homebrew/bin", "/usr/local/bin", process.env.PATH].join(":");

export const MARKER = "<!-- onboarding: fill me -->";

// ---------- small helpers ----------------------------------------------------------------------

function readStdin() {
  try {
    const raw = readFileSync(0, "utf8");
    return raw.trim() ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

// Each Kiro session (a sub-agent is its own session) keeps its state in .state/sessions/<id>/, so
// one session's start never resets another's test log. Events with no session id use .state/.
let SESSION = "";
const sessionIdOf = (ev) => String(ev.session_id ?? ev.sessionId ?? "").replace(/[^\w.-]/g, "").replace(/^\.+/, "").slice(0, 100);
const SESSIONS = join(STATE, "sessions");

const state = {
  path(name) {
    mkdirSync(STATE, { recursive: true });
    if (!existsSync(join(STATE, ".gitignore"))) writeFileSync(join(STATE, ".gitignore"), "*\n");
    const dir = SESSION ? join(SESSIONS, SESSION) : STATE;
    mkdirSync(dir, { recursive: true });
    return join(dir, name);
  },
  read(name, fallback) {
    try {
      return JSON.parse(readFileSync(this.path(name), "utf8"));
    } catch {
      return fallback;
    }
  },
  write(name, value) {
    writeFileSync(this.path(name), typeof value === "string" ? value : JSON.stringify(value, null, 2));
  },
};

function sh(cmd, args, opts = {}) {
  try {
    const out = execFileSync(cmd, args, { cwd: opts.cwd ?? ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: opts.timeout ?? 20_000, maxBuffer: 16 << 20 });
    return { ok: true, out };
  } catch (e) {
    return { ok: false, out: `${e.stdout ?? ""}${e.stderr ?? ""}` || String(e.message) };
  }
}

const git = (...args) => sh("git", args).out ?? "";
const rel = (p) => (p ? relative(ROOT, resolve(ROOT, p)).split(sep).join("/") : "");
const tail = (text, n = 25) => text.trim().split("\n").slice(-n).join("\n");

/** Every string inside a value (tool inputs differ by tool). */
function strings(v, out = []) {
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => strings(x, out));
  else if (v && typeof v === "object") Object.values(v).forEach((x) => strings(x, out));
  return out;
}

const toolInput = (ev) => ev.tool_input ?? ev.toolInput ?? ev.input ?? {};

/** The file a hook is about: `{{filePath}}` in argv, or the event's own fields. */
function eventPath(ev, argv) {
  const ti = toolInput(ev);
  return argv[0] || ev.file_path || ev.filePath || ev.path || ti.path || ti.file_path || ti.targetFile || ti.filePath || "";
}

/** Every path a write tool touches (fs_write has `path`; some tools take a list). */
function eventPaths(ev, argv) {
  const ti = toolInput(ev);
  const list = [eventPath(ev, argv)];
  for (const k of ["paths", "files"]) if (Array.isArray(ti[k])) list.push(...ti[k].map((x) => (typeof x === "string" ? x : x?.path)));
  return [...new Set(list.filter((p) => typeof p === "string" && p))];
}

/** Lines this file adds over HEAD (all lines for a new or untracked file). */
function addedLines(file) {
  const abs = join(ROOT, file);
  if (!existsSync(abs)) return [];
  if (!sh("git", ["ls-files", "--error-unmatch", file]).ok) return readFileSync(abs, "utf8").split("\n");
  return git("diff", "-U0", "HEAD", "--", file)
    .split("\n")
    .filter((l) => l.startsWith("+") && !l.startsWith("+++"))
    .map((l) => l.slice(1));
}

/** Files git sees as changed or new, with their mtimes. */
function dirtyFiles() {
  const out = [];
  for (const line of git("status", "--porcelain", "-uall").split("\n")) {
    if (!line.trim()) continue;
    let f = line.slice(3);
    if (f.includes(" -> ")) f = f.split(" -> ")[1];
    f = f.replace(/^"|"$/g, "");
    const abs = join(ROOT, f);
    out.push({ file: f, mtime: existsSync(abs) ? statSync(abs).mtimeMs : Date.now(), gone: !existsSync(abs) });
  }
  return out;
}

const changedSince = (t) => dirtyFiles().filter((d) => d.mtime >= t && !d.file.startsWith(".kiro/hooks/.state"));

/** The workspace package a file belongs to: the nearest folder with a package.json below the root. */
function packageOf(file) {
  let dir = dirname(file);
  while (dir && dir !== "." && dir !== "/") {
    if (existsSync(join(ROOT, dir, "package.json"))) return dir;
    dir = dirname(dir);
  }
  return null;
}

function block(msg) {
  process.stderr.write(`${msg}\n`);
  process.exit(2);
}
function fail(msg) {
  process.stderr.write(`${msg}\n`);
  process.exit(1);
}
function say(msg) {
  if (msg) process.stdout.write(`${msg}\n`);
  process.exit(0);
}

// ---------- first run (SessionStart / agentSpawn) ----------------------------------------------

/** Drops session state folders untouched for a week. */
function pruneSessions() {
  if (!existsSync(SESSIONS)) return;
  const cutoff = Date.now() - 7 * 24 * 3_600_000;
  for (const id of readdirSync(SESSIONS)) {
    const dir = join(SESSIONS, id);
    if (id !== SESSION && statSync(dir).mtimeMs < cutoff) rmSync(dir, { recursive: true, force: true });
  }
}

/** The onboarding instruction while product.md still has the marker, else "". */
function onboardingText() {
  const product = join(ROOT, ".kiro/steering/product.md");
  if (!existsSync(product) || !readFileSync(product, "utf8").includes(MARKER)) return "";
  return [
    "Start onboarding: read #onboard, ask the user What are you building?",
    "This repo is still the template (.kiro/steering/product.md has the onboarding marker). Before anything else, follow .kiro/steering/onboard.md: ask \"What are you building?\", then a few short questions, fill product.md and tech.md, enable the capabilities, write the first spec, and stop for review.",
  ].join("\n");
}

function firstRun() {
  pruneSessions();
  state.write("session.json", { start: Date.now(), lastStopFingerprint: "", stopBlocks: 0 });
  state.write("tests.json", []);
  say(onboardingText());
}

// PostCompact: the summary can drop the onboarding instruction; say it again. Unlike first-run it
// keeps the session's test log.
function onboardingState() {
  say(onboardingText());
}

// ---------- guards (PreToolUse) ----------------------------------------------------------------

const SHELL_RULES = [
  [/\bgit\s+((-[Cc]|--git-dir|--work-tree)\s+\S+\s+|-\S+\s+)*push\b/, "git push. Pushing is the owner's step; commit on the branch and say it is ready."],
  [/\bgit\s+((-[Cc]|--git-dir|--work-tree)\s+\S+\s+|-\S+\s+)*reset\s+[^\n;&|]*--hard\b/, "git reset --hard. It throws away work; ask the owner."],
  [/\bgit\s+((-[Cc]|--git-dir|--work-tree)\s+\S+\s+|-\S+\s+)*(rebase|filter-branch|filter-repo)\b/, "a history rewrite (rebase / filter). Make a new commit instead."],
  [/\bgit\s+((-[Cc]|--git-dir|--work-tree)\s+\S+\s+|-\S+\s+)*commit\b[^\n;&|]*--amend\b/, "git commit --amend (a history rewrite). Make a new commit instead."],
  [/\bgit\s+((-[Cc]|--git-dir|--work-tree)\s+\S+\s+|-\S+\s+)*clean\b/, "git clean. It deletes untracked files that may be someone's work."],
  [/(^|[\s;&|(])sudo\s/, "sudo. Nothing in this repo needs root."],
  [/\brm\s+(-\S*[rR]\S*\s+)+(-\S+\s+)*(\/|~|\$HOME)(\s|\/?\*?(\s|$)|$)/, "rm -rf on / or the home folder."],
  [/\b(npm|pnpm|yarn|bun)\s+(-\S+\s+)*publish\b/, "publishing a package. Releases are the owner's step."],
  [/\btauri\b[^\n;&|]*\bbuild\b[^\n;&|]*--publish\b/, "publishing a desktop release. Releases are the owner's step."],
  [/\bgh\s+repo\s+create\b/, "creating a remote repository. The owner does that."],
  [/\bgh\s+release\b/, "a GitHub release. Releases are the owner's step."],
  [/(^|[\s;&|(])(npx\s+|pnpm\s+(dlx|exec)\s+)?vercel(\s|$)/, "vercel. Deploys are the owner's step."],
  [/\b(npm|pnpm|yarn|bun)\b[^\n;&|]*\s(run\s+)?deploy(:\S+)?(\s|$|[;&|])/, "a deploy script. Deploys are the owner's step."],
  [/\b(cdk|netlify|fly|flyctl|wrangler|firebase|railway|amplify)\s+(\S+\s+)*?(deploy|publish)\b/, "a deploy. Deploys are the owner's step."],
];
const SHELL_ENV_WRITE = /(>>?|\btee\s+(-a\s+)?|\bcp\s+\S+\s+|\bmv\s+\S+\s+)\s*["']?\S*\.env(\.[\w.-]+)?["']?(\s|$|[;&|])/;

// The one rebase allowed: a workflow's own worktree branch onto a base, as the IDE asks worktree
// workflows to do at the end. The branch lives in .worktrees/<dir>, is named by a workflow
// (.kiro/workflows/*.workflow.json), has no upstream and was never pushed (pushes are blocked), so
// the rebase rewrites no shared history. Only `git -C <worktree> rebase <ref>` and the
// --abort/--continue/--skip/--quit controls qualify: no -i, --onto, --exec, --root or second branch.
const WORKFLOW_BRANCH = /^(new-feature|add-capability|harness-matrix)\//;
const REBASE_CONTROL = new Set(["--abort", "--continue", "--skip", "--quit"]);
const REF = /^[\w./@^~-]+$/;

export function workflowRebase(segment) {
  const m = segment.trim().match(/^git\s+-C\s+("[^"]+"|'[^']+'|\S+)\s+rebase((?:\s+\S+)*)\s*$/);
  if (!m) return false;
  const args = m[2].trim().split(/\s+/).filter(Boolean);
  if (args.length !== 1 || !(REBASE_CONTROL.has(args[0]) || (!args[0].startsWith("-") && REF.test(args[0])))) return false;
  let dir, worktrees;
  try {
    dir = realpathSync(resolve(ROOT, m[1].replace(/^["']|["']$/g, "")));
    worktrees = realpathSync(join(ROOT, ".worktrees"));
  } catch {
    return false;
  }
  if (dirname(dir) !== worktrees) return false;
  const branch = sh("git", ["-C", dir, "branch", "--show-current"]);
  if (!branch.ok || !WORKFLOW_BRANCH.test(branch.out.trim())) return false;
  // An upstream means the branch may be shared.
  return !sh("git", ["-C", dir, "rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"]).ok;
}

function guardShell(ev) {
  const text = strings(toolInput(ev)).join("\n");
  // Rules apply per command, as Kiro's own permission check splits compound commands.
  for (const cmd of text.split(/&&|\|\||;|\||\n/)) {
    if (workflowRebase(cmd)) continue;
    for (const [re, why] of SHELL_RULES) if (re.test(cmd)) block(`Blocked: ${why}`);
    const envWrite = cmd.match(SHELL_ENV_WRITE);
    if (envWrite && !/\.env\.example\b/.test(envWrite[0])) {
      block("Blocked: writing a .env file from the shell. .env files are the owner's; put the variable name in .env.example and ask the owner to fill in the value.");
    }
  }
  process.exit(0);
}

const GENERATED = [/(^|\/)dist(\/|$)/, /^shells\/desktop\/src-tauri\/target(\/|$)/, /(^|\/)node_modules(\/|$)/, /^shells\/macos\/[^/]+\.xcodeproj(\/|$)/];
export function secretFile(p) {
  const b = basename(p);
  if (/\.example$/.test(b)) return false;
  if (b === ".env" || /^\.env\./.test(b)) return true;
  // The app's settings file lives in the OS app-data folder, never in the repo.
  return b === "settings.json" && /(Library\/Application Support|AppData\/Roaming|\.config)\//.test(p);
}

const KEY_PATTERNS = [
  [/AIza[0-9A-Za-z_-]{35}/, "a Google / Gemini API key (AIza...)"],
  [/\bsk-(?:ant-|or-|proj-)?[A-Za-z0-9_-]{24,}/, "an OpenAI / Anthropic key (sk-...)"],
  [/\bsk_[0-9a-f]{40,}\b/, "an ElevenLabs key (sk_...)"],
  [/\bxi-[A-Za-z0-9_-]{20,}/, "an ElevenLabs key (xi-...)"],
  [/\be2b_[A-Za-z0-9]{20,}/, "an E2B key (e2b_...)"],
  [/\bbb_(?:live|test)_[A-Za-z0-9_-]{16,}/, "a Browserbase key (bb_...)"],
  [/\bdtn_[A-Za-z0-9]{20,}/, "a Daytona key (dtn_...)"],
  [/\bgh[pous]_[A-Za-z0-9]{36,}/, "a GitHub token"],
  [/\b(AKIA|ASIA)[0-9A-Z]{16}\b/, "an AWS access key id"],
  [/-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/, "a private key"],
];
const TWILIO_SID = /\bAC[0-9a-f]{32}\b/;
const HEX32 = /\b[0-9a-f]{32}\b/g;

export function keyIn(text) {
  for (const [re, what] of KEY_PATTERNS) if (re.test(text)) return what;
  const sid = text.match(TWILIO_SID);
  if (sid) {
    const others = (text.match(HEX32) ?? []).filter((h) => !sid[0].endsWith(h));
    if (others.length) return "a Twilio account SID with an auth token";
  }
  return null;
}

const FIXTURE_DIR = /(^|\/)(test|tests|__tests__|fixtures?)\//;

function guardSecrets(ev, argv) {
  const ti = toolInput(ev);
  const paths = eventPaths(ev, argv);
  for (const raw of paths) {
    const path = rel(raw);
    if (secretFile(raw) || secretFile(path)) {
      block(`Blocked: ${path} holds secrets and is the owner's to edit. Put the variable name in .env.example (or the capability manifest's secrets) and ask the owner to fill in the value in Settings.`);
    }
    if (GENERATED.some((re) => re.test(path))) {
      block(`Blocked: ${path} is build output or generated. Edit the source instead (dist from the build, src-tauri/target from tauri build, the .xcodeproj from project.yml).`);
    }
  }
  const content = strings(ti).filter((s) => !paths.includes(s)).join("\n");
  const key = keyIn(content);
  const path = rel(paths[0] ?? "");
  if (key && !FIXTURE_DIR.test(path)) {
    block(`Blocked: this write to ${path || "a file"} contains what looks like ${key}. Keys go in env or the app's Settings, never in the repo. Use a placeholder or the env var name.`);
  }
  process.exit(0);
}

// app-dev starts with every stand-in on. Turning one off means real accounts and real money.
function standinsOff(ti) {
  const off = [];
  for (const k of ["standins", "fakes"]) {
    const v = ti?.[k];
    if (v === false || v === "off" || v === "none") off.push(`${k}: ${String(v)}`);
    else if (v && typeof v === "object") {
      const list = Array.isArray(v.off) ? v.off : v.off ? [v.off] : [];
      off.push(...list.map(String));
    }
  }
  return off;
}

function guardStandins(ev) {
  const ti = toolInput(ev);
  const off = [...standinsOff(ti), ...standinsOff(ti?.stack)];
  if (off.length && process.env.APP_ALLOW_REAL !== "1") {
    block(`Blocked: turning stand-ins off (${off.join(", ")}) uses real accounts and can cost money. Keep the stand-ins on. If the owner wants a real run, they start the agent with APP_ALLOW_REAL=1 themselves.`);
  }
  process.exit(0);
}

// ---------- checks on save (PostFileSave) ------------------------------------------------------

const TOKENS = "apps/web/src/theme/tokens.css";
const UI_FILE = /^(apps\/web\/|capabilities\/[^/]+\/ui\/)/;
const COMMENT = /^\s*(\/\/|\*|\/\*)/;

// Provider SDKs and the only place each may be imported: capabilities/<id>/src/<provider>.ts.
const PROVIDER_SDKS = ["@daytona/sdk", "e2b", "@exedev/sdk", "@google/genai", "openai", "@elevenlabs/elevenlabs-js", "twilio", "@browserbasehq/sdk", "mem0ai", "@getzep/zep-cloud", "@composio/core"];
const PROVIDER_FILE = /^capabilities\/[^/]+\/src\/(?!adapter\.ts$|standin\.ts$|index\.ts$|tools\.ts$)[\w.-]+\.ts$/;

export function ruleProblems(file, lines) {
  const problems = [];
  const isTest = FIXTURE_DIR.test(file) || /\.test\.tsx?$/.test(file);
  lines.forEach((line) => {
    if (COMMENT.test(line)) return;
    if (UI_FILE.test(file) && file !== TOKENS && !isTest) {
      for (const m of line.matchAll(/#([0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b(?![\w-])/g)) {
        if (line.slice(Math.max(0, m.index - 1), m.index) === "&") continue; // an HTML entity, &#123;
        problems.push(`hex colour ${m[0]} outside ${TOKENS}; use a --pk-* variable`);
      }
    }
    if (/\.(tsx?|css)$/.test(file) && !isTest) {
      if (/(status|live|online|presence|pulse)[-_]?dot|\bdot[-_]?(status|live|online)|className=["'`][^"'`]*\bdot\b/i.test(line)) problems.push(`a status dot: ${line.trim().slice(0, 80)} (state is a word, shown only when wrong)`);
      if (/@keyframes\s+[\w-]*(pulse|blink|ping|throb)|animation(-name)?\s*:[^;]*\b[\w-]*(pulse|blink|ping|throb)\b|\banimate-(pulse|ping)\b/i.test(line)) problems.push(`a pulse/blink animation: ${line.trim().slice(0, 80)} (nothing pulses)`);
    }
    if (/\.tsx?$/.test(file) && !PROVIDER_FILE.test(file)) {
      for (const m of line.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["']([^"']+)["']/g)) {
        const spec = m[1];
        const sdk = PROVIDER_SDKS.find((s) => spec === s || spec.startsWith(`${s}/`));
        if (sdk) problems.push(`imports the provider SDK "${sdk}"; only capabilities/<id>/src/<provider>.ts may import it, loaded on demand by the manifest`);
      }
    }
  });
  return [...new Set(problems)];
}

function checkRules(ev, argv) {
  const file = rel(eventPath(ev, argv));
  if (!file || !/\.(ts|tsx|css)$/.test(file) || !existsSync(join(ROOT, file))) process.exit(0);
  const problems = ruleProblems(file, addedLines(file));
  if (problems.length) fail(`Repo rules, ${file} (#web-ui, #tech):\n- ${problems.join("\n- ")}`);
  process.exit(0);
}

// ---------- related tests (PostFileSave) -------------------------------------------------------

function checkTests(ev, argv) {
  const file = rel(eventPath(ev, argv));
  if (!file || !/\.(ts|tsx|mts)$/.test(file) || file.endsWith(".d.ts") || !existsSync(join(ROOT, file))) process.exit(0);
  const pkg = packageOf(file);
  if (!pkg) process.exit(0);
  if (!existsSync(join(ROOT, "node_modules"))) say("(vitest skipped: node_modules is missing; run pnpm install)");
  const r = sh("pnpm", ["exec", "vitest", "related", "--run", "--passWithNoTests", file], { timeout: 170_000 });
  logTests(`vitest related ${file}`, [pkg]);
  if (!r.ok) fail(`vitest related, ${file}:\n${tail(r.out, 40)}`);
  process.exit(0);
}

// ---------- test log (PostToolUse shell) -------------------------------------------------------

function logTests(cmd, areas) {
  const log = state.read("tests.json", []);
  log.push({ at: Date.now(), cmd: cmd.slice(0, 200), areas });
  state.write("tests.json", log.slice(-100));
}

/** The workspace packages a test command covers; ["*"] for a whole-repo run. */
export function testAreas(cmd, cwd = "") {
  const areas = new Set();
  for (const m of cmd.matchAll(/(?:^|\s)((?:apps|packages|capabilities|tools|shells)\/[\w.-]+)/g)) areas.add(m[1]);
  for (const m of cmd.matchAll(/--filter[= ](\S+)/g)) {
    const name = m[1].replace(/^["']|["']$/g, "");
    for (const dir of ["apps", "packages", "capabilities", "tools", "shells"]) {
      if (!existsSync(join(ROOT, dir))) continue;
      for (const d of readdirSync(join(ROOT, dir))) {
        const pj = join(ROOT, dir, d, "package.json");
        if (existsSync(pj) && JSON.parse(readFileSync(pj, "utf8")).name === name) areas.add(`${dir}/${d}`);
      }
    }
  }
  const sub = rel(cwd);
  if (sub && !sub.startsWith("..")) {
    const pkg = existsSync(join(ROOT, sub, "package.json")) ? sub : packageOf(`${sub}/x`);
    if (pkg) areas.add(pkg);
  }
  if (!areas.size) areas.add("*");
  return [...areas];
}

const TEST_CMD = /\b(vitest|tsc|node\s+--test)\b|\bpnpm\b[^\n;&|]*?\s(run\s+)?(test|typecheck)(\s|$|[;&|])|\bnpm\s+(run\s+)?test\b|\buv\s+run\b[^\n;&|]*test_server\.py/;

function afterShell(ev) {
  const ti = toolInput(ev);
  const cmd = strings(ti).join(" ");
  // A run in a workflow worktree tests another checkout, not this one.
  if (!TEST_CMD.test(cmd) || /\.worktrees\//.test(cmd)) process.exit(0);
  logTests(cmd, testAreas(cmd, ti.cwd ?? ti.working_dir ?? ev.cwd ?? ""));
  process.exit(0);
}

// ---------- spec tasks: related tests (PreTaskExec / PostTaskExec) ----------------------------

// Tasks run one at a time, and the task events may not share a session id, so the task start
// lives in the shared state folder.
const taskFile = () => {
  mkdirSync(STATE, { recursive: true });
  if (!existsSync(join(STATE, ".gitignore"))) writeFileSync(join(STATE, ".gitignore"), "*\n");
  return join(STATE, "task.json");
};

function taskStart() {
  writeFileSync(taskFile(), JSON.stringify({ start: Date.now() }));
  process.exit(0);
}

/** vitest related for the TypeScript files the spec task changed (since task-start). */
function taskTests() {
  let since;
  try {
    since = JSON.parse(readFileSync(taskFile(), "utf8")).start;
  } catch {
    since = state.read("session.json", { start: Date.now() - 3_600_000 }).start;
  }
  const files = changedSince(since)
    .filter((d) => !d.gone && /\.(ts|tsx|mts)$/.test(d.file) && !d.file.endsWith(".d.ts") && packageOf(d.file))
    .map((d) => d.file);
  if (!files.length) process.exit(0);
  const pkgs = [...new Set(files.map(packageOf))];
  if (!existsSync(join(ROOT, "node_modules"))) say(`Task tests skipped: node_modules is missing (run pnpm install). Changed: ${files.join(", ")}.`);
  const r = sh("pnpm", ["exec", "vitest", "related", "--run", "--passWithNoTests", ...files], { timeout: 270_000 });
  if (!r.ok) fail(`Task tests: vitest related failed for the files this task changed (${files.join(", ")}):\n${tail(r.out, 40)}`);
  logTests(`vitest related ${files.join(" ")}`, pkgs);
  say(`Task tests: vitest related passed for ${files.length} changed file(s) in ${pkgs.join(", ")}.`);
}

// ---------- stop: the finish check -------------------------------------------------------------

// The Stop hook's timeout is 300 s (checks.json). Typecheck gets most of it; what does not fit is
// named instead of run, so the hook is never killed half way.
export const STOP_BUDGET_MS = 240_000;
const TYPECHECK_MAX_MS = 150_000;
// Each block starts another turn; after this many in a row the check stays quiet.
export const MAX_STOP_BLOCKS = 3;

function typecheck(pkg, timeout) {
  const pj = JSON.parse(readFileSync(join(ROOT, pkg, "package.json"), "utf8"));
  if (!pj.scripts?.typecheck) return { ok: true };
  if (!existsSync(join(ROOT, "node_modules"))) return { ok: true, note: `${pkg}: node_modules missing, typecheck skipped` };
  const r = sh("pnpm", ["--dir", pkg, "typecheck"], { timeout });
  return r.ok ? { ok: true } : { ok: false, out: `${pkg} typecheck:\n${tail(r.out, 30)}` };
}

/** Stop: `{"decision":"block","reason"}` on stdout starts another turn with the reason. */
function keepWorking(reason) {
  process.stdout.write(`${JSON.stringify({ decision: "block", reason })}\n`);
  process.exit(0);
}

function finishCheck() {
  const t0 = Date.now();
  const session = state.read("session.json", { start: Date.now() - 3_600_000, lastStopFingerprint: "", stopBlocks: 0 });
  const changed = changedSince(session.start).filter((d) => !d.gone);
  if (!changed.length) process.exit(0);
  // The same change set is checked once, so a block cannot loop.
  const fingerprint = changed.map((d) => `${d.file}@${Math.round(d.mtime)}`).sort().join("|");
  if (fingerprint === session.lastStopFingerprint) process.exit(0);
  state.write("session.json", { ...session, lastStopFingerprint: fingerprint });

  const files = changed.map((d) => d.file);
  const pkgs = [...new Set(files.filter((f) => /\.(ts|tsx|mts)$/.test(f)).map(packageOf).filter(Boolean))];
  const errors = [], notes = [];
  for (const p of pkgs) {
    const left = STOP_BUDGET_MS - (Date.now() - t0);
    if (left < 15_000) {
      notes.push(`${p}: typecheck not run (the finish check ran out of time); run pnpm --dir ${p} typecheck`);
      continue;
    }
    const r = typecheck(p, Math.min(TYPECHECK_MAX_MS, left));
    if (!r.ok) errors.push(r.out);
    if (r.note) notes.push(r.note);
  }
  const tests = state.read("tests.json", []);
  const lastChange = (pred) => Math.max(...changed.filter((d) => pred(d.file)).map((d) => d.mtime));
  const untested = pkgs.filter((p) => {
    const last = lastChange((f) => packageOf(f) === p);
    return !tests.some((t) => t.at >= last && (t.areas.includes(p) || t.areas.includes("*")));
  });
  const hookFile = (f) => f.startsWith(".kiro/hooks/scripts/");
  const hookUntested = files.some(hookFile) && !tests.some((t) => t.at >= lastChange(hookFile) && /node\s+--test\b.*\.kiro\/hooks\//.test(t.cmd));

  if (!errors.length && !untested.length && !hookUntested) {
    state.write("session.json", { ...session, lastStopFingerprint: fingerprint, stopBlocks: 0 });
    process.exit(0);
  }
  const blocks = (session.stopBlocks ?? 0) + 1;
  state.write("session.json", { ...session, lastStopFingerprint: fingerprint, stopBlocks: blocks });
  if (blocks > MAX_STOP_BLOCKS) process.exit(0);

  const lines = [`Finish check: ${files.length} files changed this session (${pkgs.join(", ") || "no TypeScript packages"}).`];
  if (untested.length) lines.push(`- No test run after the last change in: ${untested.join(", ")}. Run their tests, or say plainly in your report that they are untested.`);
  if (hookUntested) lines.push("- Hook script changed with no test run since: run node --test .kiro/hooks/scripts/app-hooks.test.mjs.");
  notes.forEach((n) => lines.push(`- ${n}`));
  if (errors.length) lines.push("", "Typecheck failed; fix it before you finish:", errors.join("\n\n"));
  keepWorking(lines.join("\n"));
}

// ---------- dispatch ---------------------------------------------------------------------------

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const [cmd, ...argv] = process.argv.slice(2);
  const ev = readStdin();
  SESSION = sessionIdOf(ev);
  const handlers = {
    "first-run": () => firstRun(),
    "onboarding-state": () => onboardingState(),
    "guard-shell": () => guardShell(ev),
    "guard-secrets": () => guardSecrets(ev, argv),
    "guard-standins": () => guardStandins(ev),
    "check-rules": () => checkRules(ev, argv),
    "check-tests": () => checkTests(ev, argv),
    "after-shell": () => afterShell(ev),
    "task-start": () => taskStart(),
    "task-tests": () => taskTests(),
    "finish-check": () => finishCheck(),
  };
  try {
    (handlers[cmd] ?? (() => fail(`app-hooks: unknown command ${cmd}`)))();
  } catch (e) {
    // A broken check must never block work: report it and let the event through. On Stop, exit 1
    // would start another turn, so the finish check exits 0 too.
    process.stderr.write(`app-hooks ${cmd} failed: ${e?.message ?? e}\n`);
    process.exit(cmd?.startsWith("guard") || cmd === "finish-check" || cmd === "task-start" ? 0 : 1);
  }
}
