// Tests for app-hooks.mjs. Run: node --test .kiro/hooks/scripts/app-hooks.test.mjs
// Each case runs the script as Kiro does (event JSON on stdin) against a temp repo, so nothing here
// touches this checkout's hook state. Key-shaped strings are built at run time, never written whole.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { MARKER, MAX_STOP_BLOCKS, keyIn, ruleProblems, secretFile } from "./app-hooks.mjs";

const SCRIPT = fileURLToPath(new URL("./app-hooks.mjs", import.meta.url));
const temps = [];
function tempRepo() {
  const dir = mkdtempSync(join(tmpdir(), "app-hooks-"));
  temps.push(dir);
  mkdirSync(join(dir, ".kiro/steering"), { recursive: true });
  return dir;
}
after(() => temps.forEach((d) => rmSync(d, { recursive: true, force: true })));

const sharedRoot = tempRepo();
function run(cmd, event = {}, { root = sharedRoot, env = {}, argv = [] } = {}) {
  const r = spawnSync(process.execPath, [SCRIPT, cmd, ...argv], {
    input: JSON.stringify(event),
    encoding: "utf8",
    env: { ...process.env, APP_ALLOW_REAL: "", ...env, APP_HOOKS_ROOT: root },
  });
  return { code: r.status, out: r.stdout, err: r.stderr };
}
const shell = (command) => run("guard-shell", { tool_name: "execute_bash", tool_input: { command } });
const write = (path, content = "hello") => run("guard-secrets", { tool_name: "fs_write", tool_input: { path, content } });

// Fake keys, assembled so this file holds no key-shaped literal.
const fake = {
  google: "AI" + "za" + "A".repeat(35),
  openai: "sk" + "-proj-" + "a".repeat(30),
  eleven: "sk" + "_" + "0".repeat(48),
  e2b: "e2b" + "_" + "a".repeat(24),
  browserbase: "bb" + "_live_" + "a".repeat(20),
  twilio: "AC" + "1".repeat(32) + " token " + "2".repeat(32),
  pem: "-----BEGIN " + "PRIVATE KEY-----",
};

describe("first-run", () => {
  test("prints the onboarding instruction while product.md has the marker", () => {
    const root = tempRepo();
    writeFileSync(join(root, ".kiro/steering/product.md"), `---\ninclusion: always\n---\n\n${MARKER}\n# Product\n`);
    const r = run("first-run", { session_id: "s1" }, { root });
    assert.equal(r.code, 0);
    assert.match(r.out, /Start onboarding: read #onboard, ask the user What are you building\?/);
  });
  test("stays quiet once the marker is gone", () => {
    const root = tempRepo();
    writeFileSync(join(root, ".kiro/steering/product.md"), "# Product\nA notes app.\n");
    const r = run("first-run", { session_id: "s1" }, { root });
    assert.equal(r.code, 0);
    assert.equal(r.out, "");
  });
  test("stays quiet when there is no product.md", () => {
    const r = run("first-run", {}, { root: tempRepo() });
    assert.equal(r.code, 0);
    assert.equal(r.out, "");
  });
});

describe("guard-shell", () => {
  for (const cmd of [
    "git push origin main",
    "git -C repo push",
    "git reset --hard HEAD~1",
    "git rebase -i main",
    "git commit --amend -m x",
    "git filter-repo --path x",
    "git clean -fdx",
    "sudo rm x",
    "rm -rf /",
    "rm -rf ~",
    "pnpm publish",
    "npm publish --access public",
    "pnpm tauri build --publish",
    "gh repo create me/app --public",
    "gh release create v1",
    "npx vercel --prod",
    "pnpm run deploy",
    "npx cdk deploy",
    "echo KEY=1 >> .env",
    "echo KEY=1 > apps/server/.env.local",
    "cat x | tee .env",
  ]) {
    test(`blocks: ${cmd}`, () => {
      const r = shell(cmd);
      assert.equal(r.code, 2, r.err);
      assert.match(r.err, /^Blocked:/);
    });
  }
  for (const cmd of [
    "git status",
    "git commit -m 'Add notes'",
    "git log --oneline",
    "pnpm test",
    "pnpm vitest --run packages/acp",
    "rm -rf dist",
    "grep -r deploy docs",
    "echo KEY= >> .env.example",
    "cat .env.example",
  ]) {
    test(`allows: ${cmd}`, () => {
      const r = shell(cmd);
      assert.equal(r.code, 0, r.err);
    });
  }
});

describe("guard-secrets", () => {
  for (const path of [".env", "apps/server/.env", ".env.local", "apps/web/dist/index.js", "shells/desktop/src-tauri/target/debug/app"]) {
    test(`blocks a write to ${path}`, () => {
      const r = write(path);
      assert.equal(r.code, 2, r.err);
    });
  }
  test("blocks the app-data settings file", () => {
    assert.equal(write(`${process.env.HOME}/Library/Application Support/my-app/settings.json`, "{}").code, 2);
  });
  for (const [name, key] of Object.entries(fake)) {
    test(`blocks content with a ${name} key`, () => {
      const r = write("apps/server/src/config.ts", `const k = "${key}";`);
      assert.equal(r.code, 2, r.err);
      assert.match(r.err, /looks like/);
    });
  }
  test("allows .env.example, normal code and fake keys under test/", () => {
    assert.equal(write(".env.example", "DAYTONA_API_KEY=").code, 0);
    assert.equal(write("apps/server/src/main.ts", "const port = Number(process.env.APP_PORT ?? 0);").code, 0);
    assert.equal(write("capabilities/voice/test/keys.test.ts", `const k = "${fake.google}";`).code, 0);
    assert.equal(write(".vscode/settings.json", "{}").code, 0);
  });
  test("helpers agree", () => {
    assert.equal(secretFile(".env.example"), false);
    assert.equal(secretFile("a/.env.production"), true);
    assert.equal(keyIn("no secrets here"), null);
    assert.equal(keyIn("AC" + "1".repeat(32)), null, "a SID alone is not a secret");
  });
});

describe("guard-standins", () => {
  const ev = (tool_input) => ({ tool_name: "@app-dev/stack_up", tool_input });
  test("blocks standins.off", () => {
    assert.equal(run("guard-standins", ev({ standins: { off: ["voice"] } })).code, 2);
  });
  test("blocks fakes.off and standins: false", () => {
    assert.equal(run("guard-standins", ev({ fakes: { off: ["phone"] } })).code, 2);
    assert.equal(run("guard-standins", ev({ standins: false })).code, 2);
  });
  test("blocks a scenario_run whose stack turns one off", () => {
    assert.equal(run("guard-standins", { tool_name: "@app-dev/scenario_run", tool_input: { name: "x", stack: { standins: { off: ["sandbox"] } } } }).code, 2);
  });
  test("allows stand-ins on", () => {
    assert.equal(run("guard-standins", ev({ parts: ["server"] })).code, 0);
    assert.equal(run("guard-standins", ev({ standins: { off: [] } })).code, 0);
  });
  test("allows turning one off with APP_ALLOW_REAL=1", () => {
    assert.equal(run("guard-standins", ev({ standins: { off: ["voice"] } }), { env: { APP_ALLOW_REAL: "1" } }).code, 0);
  });
});

describe("guards never block on a crash", () => {
  test("bad stdin is treated as an empty event", () => {
    const r = spawnSync(process.execPath, [SCRIPT, "guard-shell"], { input: "{not json", encoding: "utf8", env: { ...process.env, APP_HOOKS_ROOT: sharedRoot } });
    assert.equal(r.status, 0);
  });
});

describe("check-rules", () => {
  test("flags hex colours in UI outside tokens.css", () => {
    assert.equal(ruleProblems("apps/web/src/chat/Row.tsx", ['const s = { color: "#5b4bff" };']).length, 1);
    assert.equal(ruleProblems("apps/web/src/theme/tokens.css", ["--pk-accent: #8b7cf6;"]).length, 0);
    assert.equal(ruleProblems("apps/web/src/chat/row.css", ["color: var(--pk-text);"]).length, 0);
  });
  test("flags status dots and pulse animations", () => {
    assert.equal(ruleProblems("apps/web/src/app/List.tsx", ['<span className="status-dot" />']).length, 1);
    assert.equal(ruleProblems("apps/web/src/app/list.css", ["@keyframes pulse { from { opacity: 1 } }"]).length, 1);
  });
  test("flags provider SDK imports outside the provider file", () => {
    assert.equal(ruleProblems("capabilities/sandbox/src/adapter.ts", ['import { Daytona } from "@daytona/sdk";']).length, 1);
    assert.equal(ruleProblems("apps/server/src/main.ts", ['const m = await import("openai");']).length, 1);
    assert.equal(ruleProblems("capabilities/sandbox/src/daytona.ts", ['import { Daytona } from "@daytona/sdk";']).length, 0);
  });
});

// ---------- git-backed cases -------------------------------------------------------------------

function git(cwd, ...args) {
  const r = spawnSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "init.defaultBranch=main", ...args], { cwd, encoding: "utf8" });
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}
function put(root, file, text = "export const x = 1;\n") {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
}
/** A git repo with one committed workspace package, packages/a (no typecheck script). */
function gitRepo() {
  const root = tempRepo();
  git(root, "init", "-q");
  put(root, "packages/a/package.json", JSON.stringify({ name: "a", scripts: { test: "vitest --run" } }));
  put(root, ".gitignore", ".worktrees/\n.kiro/hooks/.state/\n");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "base");
  return root;
}
const stopDecision = (r) => {
  assert.equal(r.code, 0, r.err);
  return r.out.trim() ? JSON.parse(r.out) : null;
};

describe("guard-shell: a workflow's own worktree rebase", () => {
  const root = gitRepo();
  git(root, "worktree", "add", "-q", "-b", "new-feature/notes-1", ".worktrees/new-feature-notes-1");
  git(root, "worktree", "add", "-q", "-b", "feature/other", ".worktrees/other");
  git(root, "worktree", "add", "-q", "-b", "add-capability/voice-1", ".worktrees/add-capability-voice-1");
  git(root, "-C", ".worktrees/add-capability-voice-1", "branch", "-q", "--set-upstream-to=main");
  const wt = join(root, ".worktrees/new-feature-notes-1");
  const sh = (command) => run("guard-shell", { tool_name: "execute_bash", tool_input: { command } }, { root });
  for (const cmd of [`git -C ${wt} rebase main`, `git -C "${wt}" rebase --abort`, `git -C ${wt} rebase --continue`, `git -C ${wt} status --porcelain && git -C ${wt} rebase main`]) {
    test(`allows: ${cmd.replace(root, "<repo>")}`, () => assert.equal(sh(cmd).code, 0, sh(cmd).err));
  }
  for (const cmd of [
    "git rebase main",
    `git -C ${root} rebase main`,
    `git -C ${wt} rebase -i main`,
    `git -C ${wt} rebase --onto main HEAD~1`,
    `git -C ${wt} rebase main feature/other`,
    `git -C ${wt} rebase --exec true main`,
    `git -C ${wt}/.. rebase main`,
    `git -C ${join(root, ".worktrees/other")} rebase main`,
    `git -C ${join(root, ".worktrees/add-capability-voice-1")} rebase main`,
    `git -C ${wt} rebase main && git -C ${wt} push`,
  ]) {
    test(`blocks: ${cmd.replaceAll(root, "<repo>")}`, () => assert.equal(sh(cmd).code, 2));
  }
});

describe("finish-check (Stop)", () => {
  test("silent with no change", () => {
    const root = gitRepo();
    run("first-run", { session_id: "s" }, { root });
    assert.equal(stopDecision(run("finish-check", { session_id: "s" }, { root })), null);
  });
  test("asks for another turn when a changed package has no test run, once per change set", () => {
    const root = gitRepo();
    run("first-run", { session_id: "s" }, { root });
    put(root, "packages/a/src/x.ts");
    const d = stopDecision(run("finish-check", { session_id: "s" }, { root }));
    assert.equal(d.decision, "block");
    assert.match(d.reason, /No test run after the last change in: packages\/a/);
    assert.equal(stopDecision(run("finish-check", { session_id: "s" }, { root })), null, "same change set: no second block");
  });
  test("silent when the package was tested after its last change", () => {
    const root = gitRepo();
    run("first-run", { session_id: "s" }, { root });
    put(root, "packages/a/src/x.ts");
    run("after-shell", { session_id: "s", tool_input: { command: "pnpm --filter a test" } }, { root });
    assert.equal(stopDecision(run("finish-check", { session_id: "s" }, { root })), null);
  });
  test("names a changed hook script until its tests run", () => {
    const root = gitRepo();
    run("first-run", { session_id: "s" }, { root });
    put(root, ".kiro/hooks/scripts/extra.mjs", "export {};\n");
    assert.match(stopDecision(run("finish-check", { session_id: "s" }, { root })).reason, /Hook script changed/);
    put(root, ".kiro/hooks/scripts/extra.mjs", "export const y = 2;\n");
    run("after-shell", { session_id: "s", tool_input: { command: "node --test .kiro/hooks/scripts/app-hooks.test.mjs" } }, { root });
    assert.equal(stopDecision(run("finish-check", { session_id: "s" }, { root })), null);
  });
  test(`stays quiet after ${MAX_STOP_BLOCKS} blocks in a row`, () => {
    const root = gitRepo();
    run("first-run", { session_id: "s" }, { root });
    for (let i = 0; i <= MAX_STOP_BLOCKS; i++) {
      put(root, "packages/a/src/x.ts", `export const x = ${i};\n${" ".repeat(i)}`);
      const d = stopDecision(run("finish-check", { session_id: "s" }, { root }));
      if (i < MAX_STOP_BLOCKS) assert.equal(d?.decision, "block", `block ${i + 1}`);
      else assert.equal(d, null);
    }
  });
  test("a crash exits 0 with nothing on stdout (exit 1 would start another turn)", () => {
    const root = gitRepo();
    put(root, "packages/a/src/x.ts");
    put(root, ".kiro/hooks/.state", "not a folder");
    const r = run("finish-check", { session_id: "s" }, { root });
    assert.equal(r.code, 0);
    assert.equal(r.out, "");
    assert.match(r.err, /finish-check failed/);
  });
});

describe("after-shell", () => {
  test("does not log a test run in a workflow worktree", () => {
    const root = gitRepo();
    run("first-run", { session_id: "s" }, { root });
    put(root, "packages/a/src/x.ts");
    run("after-shell", { session_id: "s", tool_input: { command: `pnpm --dir ${root}/.worktrees/new-feature-x test` } }, { root });
    assert.equal(stopDecision(run("finish-check", { session_id: "s" }, { root })).decision, "block");
  });
});

describe("spec task hooks (PreTaskExec / PostTaskExec)", () => {
  test("task-tests is silent when the task changed no TypeScript", () => {
    const root = gitRepo();
    assert.equal(run("task-start", {}, { root }).code, 0);
    put(root, "packages/a/README.md", "# a\n");
    const r = run("task-tests", {}, { root });
    assert.equal(r.code, 0);
    assert.equal(r.out, "");
  });
  test("task-tests names the files the task changed (vitest skipped without node_modules)", () => {
    const root = gitRepo();
    put(root, "packages/a/src/old.ts");
    run("task-start", {}, { root });
    put(root, "packages/a/src/new.ts");
    const r = run("task-tests", {}, { root });
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /Task tests skipped: node_modules is missing/);
    assert.match(r.out, /packages\/a\/src\/new\.ts/);
    assert.doesNotMatch(r.out, /old\.ts/);
  });
});

describe("onboarding-state (PostCompact)", () => {
  test("repeats the onboarding instruction and keeps the session's test log", () => {
    const root = tempRepo();
    writeFileSync(join(root, ".kiro/steering/product.md"), `---\ninclusion: always\n---\n\n${MARKER}\n`);
    run("first-run", { session_id: "s" }, { root });
    run("after-shell", { session_id: "s", tool_input: { command: "pnpm test" } }, { root });
    const r = run("onboarding-state", { session_id: "s" }, { root });
    assert.match(r.out, /Start onboarding/);
    const log = JSON.parse(readFileSync(join(root, ".kiro/hooks/.state/sessions/s/tests.json"), "utf8"));
    assert.equal(log.length, 1);
  });
  test("silent once onboarding is done", () => {
    const root = tempRepo();
    writeFileSync(join(root, ".kiro/steering/product.md"), "# Product\n");
    assert.equal(run("onboarding-state", {}, { root }).out, "");
  });
});

// ---------- the repo's own Kiro config ----------------------------------------------------------

const REPO = fileURLToPath(new URL("../../../", import.meta.url));
const readJson = (p) => JSON.parse(readFileSync(join(REPO, p), "utf8"));

describe("repo Kiro config", () => {
  // https://kiro.dev/docs/hooks/types.md and https://kiro.dev/docs/ide/hooks.md
  const TRIGGERS = new Set(["SessionStart", "Stop", "UserPromptSubmit", "PreToolUse", "PostToolUse", "PermissionRequest", "PostFileCreate", "PostFileSave", "PostFileDelete", "PreTaskExec", "PostTaskExec", "PreCompact", "PostCompact", "SubagentStop", "SessionEnd"]);
  const script = readFileSync(join(REPO, ".kiro/hooks/scripts/app-hooks.mjs"), "utf8");
  const hookFiles = readdirSync(join(REPO, ".kiro/hooks")).filter((f) => f.endsWith(".json"));
  test("hook files use documented triggers and existing subcommands", () => {
    for (const f of hookFiles) {
      const doc = readJson(`.kiro/hooks/${f}`);
      assert.equal(doc.version, "v1", f);
      for (const h of doc.hooks) {
        assert.ok(TRIGGERS.has(h.trigger), `${f}: ${h.name}: trigger ${h.trigger}`);
        const sub = h.action.command.match(/app-hooks\.mjs\s+([\w-]+)/)?.[1];
        if (sub) assert.ok(script.includes(`"${sub}": () =>`), `${f}: ${h.name}: no subcommand ${sub}`);
      }
    }
  });
  test("each subcommand is wired once across the hook files", () => {
    const seen = new Map();
    for (const f of hookFiles) {
      for (const h of readJson(`.kiro/hooks/${f}`).hooks) {
        const key = `${h.trigger} ${h.matcher ?? ""} ${h.action.command}`;
        assert.ok(!seen.has(key), `${key} is in ${seen.get(key)} and ${f}`);
        seen.set(key, f);
      }
    }
  });
  test("agents are pure V3 profiles with no inline hooks", () => {
    for (const f of readdirSync(join(REPO, ".kiro/agents")).filter((x) => x.endsWith(".json"))) {
      const a = readJson(`.kiro/agents/${f}`);
      for (const legacy of ["allowedTools", "toolsSettings", "toolAliases", "keyboardShortcut", "hooks"]) assert.ok(!(legacy in a), `${f} has ${legacy}`);
      assert.ok(a.permissions?.rules?.length, `${f} has no permissions`);
      for (const t of a.tools) assert.ok(/^(read|write|shell|web|@[\w-]+|subagent\/[\w-]+)$/.test(t), `${f}: tool ${t}`);
    }
  });
  test("every Power skill has a workspace pointer with the same name and description", () => {
    const front = (text) => Object.fromEntries([...text.match(/^---\n([\s\S]*?)\n---/)[1].matchAll(/^(name|description):\s*"?(.*?)"?\s*$/gm)].map((m) => [m[1], m[2]]));
    for (const id of readdirSync(join(REPO, "powers"))) {
      const dir = join(REPO, "powers", id, "skills");
      if (!existsSync(dir)) continue;
      for (const name of readdirSync(dir)) {
        const pointer = join(REPO, ".kiro/skills", name, "SKILL.md");
        assert.ok(existsSync(pointer), `missing .kiro/skills/${name}/SKILL.md`);
        assert.deepEqual(front(readFileSync(pointer, "utf8")), front(readFileSync(join(dir, name, "SKILL.md"), "utf8")), name);
        assert.match(readFileSync(pointer, "utf8"), new RegExp(`powers/${id}/skills/${name}/SKILL\\.md`));
      }
    }
  });
});
