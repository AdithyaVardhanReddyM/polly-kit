// `pnpm dev`: the server on APP_PORT (8787) and the web on 5173, sharing one token made for
// this launch. Open http://127.0.0.1:5173/ (the dev page carries the token).
// `pnpm dev:practice` (`--practice`): the same on the fake agent with every capability on its
// stand-in, so it needs no CLI, no key and no network.
// The repo's .env is read first (a variable set in the shell wins).

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { loadDotEnv } from "../apps/server/src/dotenv.ts";

loadDotEnv();
const practice = process.argv.includes("--practice");

const env = {
  ...process.env,
  APP_PORT: process.env.APP_PORT || "8787",
  APP_TOKEN: process.env.APP_TOKEN || randomBytes(24).toString("base64url"),
  ...(practice ? { APP_DEFAULT_HARNESS: "fake", APP_STANDINS: "all" } : {}),
};

// pnpm is a .cmd script on Windows: it only starts through a shell there.
const child = spawn("pnpm", ["-r", "--parallel", "--filter", "@polly-kit/server", "--filter", "@polly-kit/web", "dev"], { stdio: "inherit", env, shell: process.platform === "win32" });
console.log(`Open http://127.0.0.1:5173/ once both are up.${practice ? " Practice mode: fake agent, stand-ins only." : ""}`);
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => child.kill(sig));
child.on("exit", (code) => process.exit(code ?? 0));
