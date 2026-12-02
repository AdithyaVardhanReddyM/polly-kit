// Tests for app-hooks.mjs. Run: node --test .kiro/hooks/scripts/app-hooks.test.mjs
// Each case runs the script as Kiro does (event JSON on stdin) against a temp repo, so nothing here
// touches this checkout's hook state. Key-shaped strings are built at run time, never written whole.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { MARKER, keyIn, ruleProblems, secretFile } from "./app-hooks.mjs";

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
