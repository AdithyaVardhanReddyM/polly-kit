#!/usr/bin/env node
// Packs the app server into one executable with Node SEA (single executable applications)
// and writes it to src-tauri/binaries/polly-kit-server-<target-triple>[.exe],
// the name Tauri's `bundle.externalBin` expects.
//
//   node scripts/build-sidecar.mjs [--entry <file>] [--node <node binary>]
//
// --entry  server entry, relative to the repo root (default apps/server/src/main.ts)
// --node   Node binary to embed into (default: the Node running this script).
//          The blob and the binary must come from the same Node version.
//
// Builds for this machine's target only: one binary per OS and architecture, built there.
// Steps: esbuild bundles the entry into one CommonJS file, then either
// `node --build-sea` (Node 25.5+) or the older blob + postject flow.
// Docs: https://nodejs.org/api/single-executable-applications.html
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, rmSync, writeFileSync, chmodSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const here = dirname(fileURLToPath(import.meta.url));
const desktop = resolve(here, "..");
const repo = resolve(desktop, "../..");
const tauriDir = join(desktop, "src-tauri");
const work = join(desktop, ".sidecar-build");
const bin = (name) => join(desktop, "node_modules", ".bin", process.platform === "win32" ? `${name}.cmd` : name);

const { values } = parseArgs({
  options: {
    entry: { type: "string", default: "apps/server/src/main.ts" },
    node: { type: "string", default: process.execPath },
  },
});

const entry = resolve(repo, values.entry);
if (!existsSync(entry)) {
  console.error(`Server entry not found: ${entry}`);
  process.exit(1);
}

const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: "inherit", ...opts });
const read = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: "utf8", ...opts }).trim();

// rustc runs inside src-tauri so its rust-toolchain.toml applies.
function targetTriple() {
  try {
    return read("rustc", ["--print", "host-tuple"], { cwd: tauriDir });
  } catch {
    const line = read("rustc", ["-vV"], { cwd: tauriDir }).split("\n").find((l) => l.startsWith("host:"));
    if (!line) throw new Error("Could not read the target triple from rustc");
    return line.slice("host:".length).trim();
  }
}

const triple = targetTriple();
const isWin = process.platform === "win32";
const isMac = process.platform === "darwin";
const out = join(tauriDir, "binaries", `polly-kit-server-${triple}${isWin ? ".exe" : ""}`);

rmSync(work, { recursive: true, force: true });
mkdirSync(work, { recursive: true });
mkdirSync(dirname(out), { recursive: true });

// 1. One CommonJS file. Native addons and files read at runtime are not bundled:
//    add them as SEA assets if the server needs them.
const bundle = join(work, "server.cjs");
run(bin("esbuild"), [entry, "--bundle", "--platform=node", "--format=cjs", "--target=node22", `--outfile=${bundle}`], {
  cwd: repo,
});

// 2. Inject into a copy of the Node binary.
const nodeVersion = read(values.node, ["-p", "process.versions.node"]);
const [major, minor] = nodeVersion.split(".").map(Number);
const hasBuildSea = major > 25 || (major === 25 && minor >= 5);
const base = { main: bundle, disableExperimentalSEAWarning: true, useCodeCache: false, useSnapshot: false };
const configPath = join(work, "sea-config.json");

if (hasBuildSea) {
  writeFileSync(configPath, JSON.stringify({ ...base, executable: values.node, output: out }, null, 2));
  run(values.node, ["--build-sea", configPath]);
} else {
  const blob = join(work, "sea-prep.blob");
  writeFileSync(configPath, JSON.stringify({ ...base, output: blob }, null, 2));
  run(values.node, ["--experimental-sea-config", configPath]);
  rmSync(out, { force: true });
  copyFileSync(values.node, out);
  chmodSync(out, 0o755);
  if (isMac) run("codesign", ["--remove-signature", out]);
  const postjectArgs = [out, "NODE_SEA_BLOB", blob, "--sentinel-fuse", "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2"];
  if (isMac) postjectArgs.push("--macho-segment-name", "NODE_SEA");
  run(bin("postject"), postjectArgs);
}

// 3. macOS refuses to run an unsigned arm64 binary: ad-hoc sign for local use.
//    Release signing (Developer ID, hardened runtime) happens in `tauri build`; see powers/desktop.
if (isMac) run("codesign", ["--sign", "-", "--force", out]);

console.log(`Sidecar: ${out} (Node ${nodeVersion}, ${hasBuildSea ? "--build-sea" : "postject"})`);
