// The agent CLIs the app can drive over ACP. Data, not code paths: a new harness is a new row.
// Rows were checked on the build machine on 2026-12-02 (see PROBE.md for what was run).

import { accessSync, constants, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { fakeAgentCommand } from "./fake-agent-command.ts";

/** A model provider a harness can sign in with by API key instead of an account. */
export interface Provider {
  id: string;
  name: string;
  /** Every variable the harness reads this key from; all of them are set. */
  env: string[];
  keysUrl?: string;
  /** Fixed variables that come with this provider (a base URL, GOOSE_PROVIDER). */
  extra?: Record<string, string>;
  /** Variables removed when this provider is chosen, so another sign-in cannot take over. */
  clear?: string[];
}

/** How the harness takes a model or effort choice: over ACP config options, or in an env var. */
export type ChoiceRoute = { via: "acp" } | { via: "env"; env: string } | { via: "none" };

export interface Harness {
  id: string;
  name: string;
  /** The binary that must be on PATH for the harness to be installed. */
  binary: string;
  /** Command and args that start an ACP agent on stdio. */
  command: string[];
  install: string;
  signIn: string;
  docs: string;
  providers: Provider[];
  model: ChoiceRoute;
  effort: ChoiceRoute;
  /** Ask-first mode ids (never a planning mode, which can stop at "approve this plan"). */
  strictModes: string[];
  /** Output shapes to expect; read by people, not by code. */
  quirks: string[];
  /** Whether the row was checked on the build machine (`--help`, probe), or only from docs. */
  checked: boolean;
}

const ANTHROPIC: Provider = {
  id: "anthropic",
  name: "Anthropic",
  env: ["ANTHROPIC_API_KEY"],
  keysUrl: "https://console.anthropic.com/settings/keys",
  clear: ["ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL"],
};
const OPENAI: Provider = { id: "openai", name: "OpenAI", env: ["OPENAI_API_KEY"], keysUrl: "https://platform.openai.com/api-keys" };
const OPENROUTER: Provider = { id: "openrouter", name: "OpenRouter", env: ["OPENROUTER_API_KEY"], keysUrl: "https://openrouter.ai/settings/keys" };
const GEMINI: Provider = {
  id: "gemini",
  name: "Google Gemini",
  env: ["GEMINI_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY", "GOOGLE_API_KEY"],
  keysUrl: "https://aistudio.google.com/apikey",
};

export const HARNESSES: Harness[] = [
  {
    id: "kiro",
    name: "Kiro CLI",
    binary: "kiro-cli",
    command: ["kiro-cli", "acp"],
    install: "curl -fsSL https://cli.kiro.dev/install | bash",
    signIn: "kiro-cli login",
    docs: "https://kiro.dev/docs/cli/acp/",
    providers: [],
    model: { via: "acp" },
    effort: { via: "acp" },
    // v3 engine (default in 3.8.1) calls its default mode "vibe"; the v2 engine "kiro_default".
    strictModes: ["vibe", "kiro_default"],
    quirks: [
      "`acp` is not listed in `kiro-cli --help`, but `kiro-cli acp --help` works (3.8.1)",
      "`effortLevel` (thought_level) appears only after a model other than `auto` is set",
      "sends many `_kiro/*` extension notifications",
      "has an `autopilot` option (on by default)",
    ],
    checked: true,
  },
  {
    id: "claude-code",
    name: "Claude Code",
    binary: "claude",
    // The maintained adapter (the old @zed-industries one stopped updating). Pinned: adapters move fast.
    command: ["npx", "-y", "@agentclientprotocol/claude-agent-acp@0.114.0"],
    install: "curl -fsSL https://claude.ai/install.sh | bash",
    signIn: "claude auth login",
    docs: "https://github.com/agentclientprotocol/claude-agent-acp",
    providers: [ANTHROPIC],
    // The adapter offers model and effort as ACP options (categories model, thought_level);
    // it also reads ANTHROPIC_MODEL at start.
    model: { via: "acp" },
    effort: { via: "acp" },
    strictModes: ["default"],
    quirks: ["tool name in `_meta.claudeCode.toolName`", "adapter model list can lag the CLI"],
    checked: true,
  },
  {
    id: "codex",
    name: "Codex CLI",
    binary: "codex",
    command: ["npx", "-y", "@agentclientprotocol/codex-acp@2.13.0"],
    install: "npm install -g @openai/codex",
    signIn: "codex login",
    docs: "https://github.com/agentclientprotocol/codex-acp",
    providers: [{ id: "openai", name: "OpenAI", env: ["CODEX_API_KEY", "OPENAI_API_KEY"], keysUrl: "https://platform.openai.com/api-keys" }],
    model: { via: "acp" },
    effort: { via: "acp" },
    strictModes: ["read-only"],
    quirks: ["command output in rawOutput `aggregated_output`"],
    checked: false,
  },
  {
    id: "cursor",
    name: "Cursor CLI",
    binary: "agent",
    command: ["agent", "acp"],
    install: "curl https://cursor.com/install -fsS | bash",
    signIn: "agent login",
    docs: "https://cursor.com/docs/cli/acp",
    providers: [{ id: "cursor", name: "Cursor", env: ["CURSOR_API_KEY"], keysUrl: "https://cursor.com/dashboard?tab=integrations" }],
    model: { via: "acp" },
    effort: { via: "acp" },
    strictModes: ["ask"],
    quirks: [],
    checked: false,
  },
  {
    id: "gemini",
    name: "Gemini CLI",
    binary: "gemini",
    command: ["gemini", "--acp"],
    install: "npm install -g @google/gemini-cli",
    signIn: "gemini",
    docs: "https://github.com/google-gemini/gemini-cli/blob/main/docs/cli/acp-mode.md",
    providers: [GEMINI],
    model: { via: "env", env: "GEMINI_MODEL" },
    effort: { via: "none" },
    strictModes: ["default"],
    quirks: [],
    checked: false,
  },
  {
    id: "opencode",
    name: "OpenCode",
    binary: "opencode",
    command: ["opencode", "acp"],
    install: "curl -fsSL https://opencode.ai/install | bash",
    signIn: "opencode auth login",
    docs: "https://opencode.ai/docs/acp/",
    providers: [{ ...ANTHROPIC, clear: [] }, OPENAI, OPENROUTER, GEMINI],
    model: { via: "acp" },
    effort: { via: "acp" },
    strictModes: [],
    quirks: ["tool name in `name`, not `title`", "output wrapped in an outer code fence"],
    checked: false,
  },
  {
    id: "goose",
    name: "Goose",
    binary: "goose",
    command: ["goose", "acp"],
    install: "brew install block-goose-cli",
    signIn: "goose configure",
    docs: "https://block.github.io/goose/docs/guides/acp-clients",
    providers: [
      { ...ANTHROPIC, clear: [], extra: { GOOSE_PROVIDER: "anthropic" } },
      { ...OPENAI, extra: { GOOSE_PROVIDER: "openai" } },
      { ...OPENROUTER, extra: { GOOSE_PROVIDER: "openrouter" } },
    ],
    model: { via: "env", env: "GOOSE_MODEL" },
    effort: { via: "none" },
    strictModes: ["approve"],
    quirks: [],
    checked: false,
  },
  {
    id: "fake",
    name: "Fake agent",
    binary: "node",
    command: fakeAgentCommand(),
    install: "",
    signIn: "",
    docs: "packages/acp/src/fake-agent.ts",
    providers: [],
    model: { via: "acp" },
    effort: { via: "acp" },
    strictModes: ["build"],
    quirks: ["test stand-in: no model, no account, no network"],
    checked: true,
  },
];

export function findHarness(id: string): Harness | undefined {
  return HARNESSES.find((h) => h.id === id);
}

/** Folders where CLIs usually live, for GUI-launched processes that start with a short PATH. */
export function extraPaths(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): string[] {
  const home = homedir();
  if (platform === "win32") {
    return [env.APPDATA && join(env.APPDATA, "npm"), env.LOCALAPPDATA && join(env.LOCALAPPDATA, "Programs"), join(home, ".local", "bin"), join(home, ".bun", "bin"), join(home, ".cargo", "bin")].filter(
      (p): p is string => Boolean(p),
    );
  }
  return [join(home, ".local", "bin"), join(home, ".bun", "bin"), join(home, ".cargo", "bin"), "/opt/homebrew/bin", "/usr/local/bin"];
}

/** PATH plus the usual user bin folders, without duplicates. */
export function searchPath(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string {
  const parts = (env.PATH ?? env.Path ?? "").split(platform === "win32" ? ";" : delimiter).filter(Boolean);
  return [...new Set([...parts, ...extraPaths(platform, env)])].join(platform === "win32" ? ";" : delimiter);
}

/** Full path of `binary` on `path`, or null. An absolute path is checked as it is. */
export function which(binary: string, path: string = searchPath()): string | null {
  const win = process.platform === "win32";
  const exts = win ? (process.env.PATHEXT ?? ".EXE;.CMD;.BAT;.COM").split(";") : [""];
  const isFile = (p: string): boolean => {
    try {
      if (!statSync(p).isFile()) return false;
      if (!win) accessSync(p, constants.X_OK);
      return true;
    } catch {
      return false;
    }
  };
  if (binary.includes("/") || (win && binary.includes("\\"))) return isFile(binary) ? binary : null;
  for (const dir of path.split(win ? ";" : delimiter)) {
    for (const ext of exts) {
      const candidate = join(dir, binary + ext);
      if (isFile(candidate)) return candidate;
    }
  }
  return null;
}

export interface HarnessStatus {
  id: string;
  name: string;
  installed: boolean;
  path?: string;
  command: string[];
  install: string;
  signIn: string;
  keyEnv: string[];
  isDefault: boolean;
}

function binaryOf(h: Harness): string {
  // The fake agent runs on this very Node.
  return h.id === "fake" ? process.execPath : h.binary;
}

export function detectHarnesses(env: NodeJS.ProcessEnv = process.env): HarnessStatus[] {
  const path = searchPath(env);
  const chosen = defaultHarness(env);
  return HARNESSES.map((h) => {
    const found = which(binaryOf(h), path);
    return {
      id: h.id,
      name: h.name,
      installed: found !== null,
      ...(found ? { path: found } : {}),
      command: h.command,
      install: h.install,
      signIn: h.signIn,
      keyEnv: [...new Set(h.providers.flatMap((p) => p.env))],
      isDefault: h.id === chosen,
    };
  });
}

/** APP_DEFAULT_HARNESS, else Kiro when installed, else the first installed in table order, else the fake agent. */
export function defaultHarness(env: NodeJS.ProcessEnv = process.env): string {
  const wanted = env.APP_DEFAULT_HARNESS;
  if (wanted && findHarness(wanted)) return wanted;
  const path = searchPath(env);
  const real = HARNESSES.filter((h) => h.id !== "fake");
  return real.find((h) => which(binaryOf(h), path) !== null)?.id ?? "fake";
}
