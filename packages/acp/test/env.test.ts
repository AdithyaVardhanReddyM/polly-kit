import { describe, expect, it } from "vitest";
import { HARNESSES, defaultHarness, detectHarnesses, findHarness, harnessEnv, pickOption, searchPath, statusFor, type ApprovalOption } from "../src/index.ts";

const claude = findHarness("claude-code")!;
const kiro = findHarness("kiro")!;

describe("harnessEnv", () => {
  const base = {
    HOME: "/home/u",
    PATH: "/usr/bin",
    APP_TOKEN: "app-token-value",
    APP_GEMINI_KEY: "app-own-key",
    DAYTONA_API_KEY: "cap-key-1",
    COMPOSIO_API_KEY: "cap-key-2",
    ANTHROPIC_API_KEY: "stray-exported-key",
    ANTHROPIC_BASE_URL: "https://stray.example",
    UNRELATED: "kept",
  };
  const secretNames = ["DAYTONA_API_KEY", "COMPOSIO_API_KEY"];

  it("holds no declared secret and no other harness's key", () => {
    for (const h of HARNESSES) {
      const env = harnessEnv(h, { base, secretNames });
      const values = Object.values(env).join("\n");
      for (const secret of ["app-token-value", "app-own-key", "cap-key-1", "cap-key-2"]) expect(values).not.toContain(secret);
      expect(env.UNRELATED).toBe("kept");
      expect(env.HOME).toBe("/home/u");
    }
    // Kiro signs in with an account: an exported Anthropic key is someone else's.
    expect(harnessEnv(kiro, { base, secretNames }).ANTHROPIC_API_KEY).toBeUndefined();
    expect(harnessEnv(findHarness("codex")!, { base, secretNames }).ANTHROPIC_API_KEY).toBeUndefined();
  });

  it("keeps the harness's own inherited sign-in when no key is chosen", () => {
    const env = harnessEnv(claude, { base, secretNames });
    expect(env.ANTHROPIC_API_KEY).toBe("stray-exported-key");
    expect(env.ANTHROPIC_BASE_URL).toBe("https://stray.example");
    const gemini = harnessEnv(findHarness("gemini")!, { base: { ...base, GEMINI_API_KEY: "g", OPENAI_API_KEY: "o" }, secretNames: ["GEMINI_API_KEY", "OPENAI_API_KEY"] });
    expect(gemini.GEMINI_API_KEY).toBe("g");
    expect(gemini.OPENAI_API_KEY).toBeUndefined();
  });

  it("drops anything named like a credential, whoever declared it", () => {
    const leaky = {
      PATH: "/usr/bin",
      STRIPE_SECRET: "s1",
      GITHUB_TOKEN: "s2",
      SOME_SERVICE_API_KEY: "s3",
      TWILIO_ACCOUNT_SID: "s4",
      DB_PASSWORD: "s5",
      AWS_SECRET_ACCESS_KEY: "s6",
      lower_case_token: "s7",
      STRIPE_PUBLISHABLE_KEY: "pk_public",
      JWT_PUBLIC_KEY: "public",
      KEYBOARD_LAYOUT: "us",
      TOKENIZER_DIR: "/t",
    };
    for (const h of HARNESSES) {
      const env = harnessEnv(h, { base: leaky });
      for (const v of ["s1", "s2", "s3", "s4", "s5", "s6", "s7"]) expect(Object.values(env)).not.toContain(v);
      expect(env).toMatchObject({ STRIPE_PUBLISHABLE_KEY: "pk_public", JWT_PUBLIC_KEY: "public", KEYBOARD_LAYOUT: "us", TOKENIZER_DIR: "/t" });
    }
  });

  it("sets the chosen provider key and its fixed vars", () => {
    const env = harnessEnv(claude, { base, secretNames, chosenKey: { provider: "anthropic", value: "chosen" } });
    expect(env.ANTHROPIC_API_KEY).toBe("chosen");
    expect(env.ANTHROPIC_BASE_URL).toBeUndefined();
    const goose = harnessEnv(findHarness("goose")!, { base, chosenKey: { provider: "openai", value: "k" } });
    expect(goose).toMatchObject({ OPENAI_API_KEY: "k", GOOSE_PROVIDER: "openai" });
    expect(() => harnessEnv(kiro, { base, chosenKey: { provider: "x", value: "k" } })).toThrow();
  });

  it("extends PATH and applies extra last (null removes)", () => {
    const env = harnessEnv(kiro, { base, extra: { UNRELATED: null, ADDED: "1" } });
    expect(env.PATH!.startsWith("/usr/bin")).toBe(true);
    expect(env.PATH).toContain("/opt/homebrew/bin");
    expect(env.PATH).toContain(".local/bin");
    expect(env.UNRELATED).toBeUndefined();
    expect(env.ADDED).toBe("1");
    expect(searchPath({ Path: "C:\\x" }, "win32").split(";")[0]).toBe("C:\\x");
  });
});

describe("harness table", () => {
  it("lists kiro first and the required rows in order", () => {
    expect(HARNESSES.map((h) => h.id)).toEqual(["kiro", "claude-code", "codex", "cursor", "gemini", "opencode", "goose", "fake"]);
    for (const h of HARNESSES) expect(h.command.length).toBeGreaterThan(0);
  });

  it("default: APP_DEFAULT_HARNESS wins, else an installed one or fake", () => {
    expect(defaultHarness({ ...process.env, APP_DEFAULT_HARNESS: "codex" })).toBe("codex");
    const picked = defaultHarness({ PATH: "" });
    const status = detectHarnesses({ PATH: "" });
    const row = status.find((s) => s.id === picked)!;
    expect(row.isDefault).toBe(true);
    expect(picked === "fake" || row.installed).toBe(true);
    expect(status.find((s) => s.id === "fake")?.installed).toBe(true);
  });
});

describe("approval decisions", () => {
  const opts: ApprovalOption[] = [
    { id: "a2", label: "Always", kind: "allow_always" },
    { id: "a1", label: "Once", kind: "allow_once" },
    { id: "r1", label: "No", kind: "reject_once" },
  ];
  it("picks by id, then allow_once > allow_always, reject_once > reject_always", () => {
    expect(pickOption(opts, "a2")).toBe("a2");
    expect(pickOption(opts, "allow")).toBe("a1");
    expect(pickOption(opts, "deny")).toBe("r1");
    expect(pickOption(opts.slice(0, 2), "deny")).toBeNull();
    expect(statusFor(opts, "r1")).toBe("denied");
    expect(statusFor(opts, null)).toBe("cancelled");
  });
});
