// Everything the server runs, wired together: the hub, the ACP source, the app tools and their
// gate, the capabilities from app.config.ts and the settings store. main.ts listens; tests call
// this directly.

import { randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync, readdirSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { defaultHarness, detectHarnesses, findHarness, harnessEnv, sessionStamp, type HarnessStatus, type TurnSetup } from "@polly-kit/acp";
import type { ConfigOption } from "@polly-kit/agui";
import { appMcpServerEntry, createSampleTools, createToolRoutes, Gate, ToolRegistry, type ToolRoutes } from "@polly-kit/app-tools";
import type { AppConfig } from "@polly-kit/capability-kit";
import { AcpSource, type AcpSourceOptions } from "./acp-source.ts";
import { CAPABILITIES_DIR, CapabilityHost } from "./capabilities.ts";
import { Hub } from "./hub.ts";
import { createServices } from "./services.ts";
import { dataDir as defaultDataDir, SettingsStore, type KeySource } from "./settings.ts";

export const APP_CONFIG_PATH = new URL("../../../app.config.ts", import.meta.url);

export async function loadAppConfig(): Promise<AppConfig> {
  return ((await import(APP_CONFIG_PATH.href)) as { default: AppConfig }).default;
}

export interface CapabilitySettings {
  id: string;
  name: string;
  on: boolean;
  provider: string;
  problem?: string;
  providers: { id: string; name: string; keys: { name: string; hasKey: boolean; source: KeySource }[] }[];
}

export interface SettingsView {
  harness: string;
  model: string | null;
  effort: string | null;
  capabilities: CapabilitySettings[];
}

export interface SettingsPatch {
  harness?: string | null;
  model?: string | null;
  effort?: string | null;
  keys?: Record<string, string | null>;
  providers?: Record<string, string | null>;
}

export interface RuntimeOptions {
  token: string;
  config?: AppConfig;
  dataDir?: string;
  /** The agent's working folder; default APP_WORKDIR, else `<data>/workspace`. */
  workdir?: string;
  env?: NodeJS.ProcessEnv;
  session?: AcpSourceOptions["session"];
  /** How long one tool HTTP answer waits before `{ pending }` (tests). */
  toolPendingMs?: number;
}

export class SettingsError extends Error {}

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export async function createRuntime(opts: RuntimeOptions) {
  const env = opts.env ?? process.env;
  const config = opts.config ?? (await loadAppConfig());
  const data = opts.dataDir ?? defaultDataDir(config.name, env);
  mkdirSync(data, { recursive: true });
  const workdir = opts.workdir ?? env.APP_WORKDIR ?? join(data, "workspace");
  mkdirSync(workdir, { recursive: true });
  const settings = new SettingsStore(data, env);
  const installId = readInstallId(data);

  let baseUrl = "";
  const harnessId = () => {
    const wanted = settings.harness ?? env.APP_DEFAULT_HARNESS ?? config.defaultHarness;
    return wanted && findHarness(wanted) && (wanted === "fake" || detectHarnesses(env).find((h) => h.id === wanted)?.installed) ? wanted : defaultHarness(env);
  };

  const hub = new Hub({ prompt: async () => {}, cancel: () => {}, answer: () => false }, harnessId);
  const services = createServices(hub);

  // App tools: the samples, then each capability's (added by the host as it loads).
  const registry = new ToolRegistry(createSampleTools().tools);
  const gate = new Gate(registry);
  const toolTokens = new Map<string, string>(); // token -> conversationId
  const tokenFor = (conversationId: string) => {
    for (const [t, c] of toolTokens) if (c === conversationId) return t;
    const t = randomBytes(24).toString("base64url");
    toolTokens.set(t, conversationId);
    return t;
  };
  let source: AcpSource;
  const tools: ToolRoutes = createToolRoutes(
    registry,
    gate,
    (req) => {
      const header = req.headers.get("authorization") ?? "";
      const given = header.startsWith("Bearer ") ? header.slice(7) : "";
      for (const [t, conversationId] of toolTokens) {
        if (given && same(given, t) && hub.has(conversationId)) return { conversationId, approve: (card, signal) => source.askApp(conversationId, card, signal) };
      }
      return null;
    },
    opts.toolPendingMs ? { pendingAfterMs: opts.toolPendingMs } : {},
  );

  const host = new CapabilityHost({ ids: config.capabilities, settings, registry, services, dataDir: data, installId, env });
  await host.start();

  // Per-conversation choices made in the chat (model, effort, mode). Not part of the session
  // stamp: changing one sets it live instead of restarting the session.
  const choices = new Map<string, Record<string, string>>();

  const setup = (conversationId: string): TurnSetup => {
    const c = hub.get(conversationId)?.conversation;
    const harness = findHarness(c?.harness ?? harnessId()) ?? findHarness("fake")!;
    const extra: Record<string, string> = {};
    if (harness.model.via === "env" && settings.model) extra[harness.model.env] = settings.model;
    if (harness.effort.via === "env" && settings.effort) extra[harness.effort.env] = settings.effort;
    const childEnv = harnessEnv(harness, { secretNames: host.secrets(), extra, base: env });
    const base: Record<string, string> = {
      // Every tool call reaches the user (ask-first): Kiro's autopilot off, the harness's strict mode.
      autopilot: "off",
      ...(harness.strictModes[0] ? { mode: harness.strictModes[0] } : {}),
      ...(harness.model.via === "acp" && settings.model ? { model: settings.model } : {}),
      ...(harness.effort.via === "acp" && settings.effort ? { thought_level: settings.effort } : {}),
    };
    const mcpServers = [appMcpServerEntry({ url: baseUrl, token: tokenFor(conversationId), conversationId }), ...host.harnessMcp()];
    const preamble = host.preamble();
    return {
      harness,
      env: childEnv,
      mcpServers,
      choices: { ...base, ...(choices.get(conversationId) ?? {}) },
      ...(preamble ? { preamble } : {}),
      stamp: sessionStamp(harness.id, childEnv, base, mcpServers.map((m) => m.name), preamble),
    };
  };

  source = new AcpSource({
    emit: (id, e) => hub.emit(id, e),
    setup,
    cwd: () => workdir,
    isAppTool: (name) => registry.get(name) !== undefined,
    cancelTools: (id) => tools.cancel(id),
    ...(opts.session ? { session: opts.session } : {}),
  });
  hub.setSource(source);
  hub.onRemoved((id) => {
    choices.delete(id);
    gate.clearQuiet(id);
    for (const [t, c] of toolTokens) if (c === id) toolTokens.delete(t);
  });

  const harnesses = (): HarnessStatus[] => {
    const chosen = harnessId();
    return detectHarnesses(env).map((h) => ({ ...h, isDefault: h.id === chosen }));
  };

  const settingsView = (): SettingsView => {
    const folders = existsSync(CAPABILITIES_DIR) ? readdirSync(CAPABILITIES_DIR).filter((d) => existsSync(join(CAPABILITIES_DIR, d, "capability.ts"))) : [];
    const ids = [...new Set([...config.capabilities, ...folders])];
    return {
      harness: harnessId(),
      model: settings.model ?? null,
      effort: settings.effort ?? null,
      capabilities: ids.map((id) => {
        const m = host.manifests.get(id);
        const loaded = host.loaded.get(id);
        const problem = host.problems.get(id);
        return {
          id,
          name: m?.name ?? id[0]!.toUpperCase() + id.slice(1),
          on: config.capabilities.includes(id),
          provider: loaded?.provider ?? "",
          ...(problem ? { problem } : {}),
          providers: (m?.providers ?? []).map((p) => ({ id: p.id, name: p.name, keys: p.keys.map((k) => ({ name: k, hasKey: !!settings.key(k), source: settings.source(k) })) })),
        };
      }),
    };
  };

  const updateSettings = async (patch: SettingsPatch): Promise<SettingsView> => {
    if (patch.harness && !findHarness(patch.harness)) throw new SettingsError(`There is no agent called ${JSON.stringify(patch.harness)}.`);
    const allowed = host.keyNames();
    for (const name of Object.keys(patch.keys ?? {})) if (!allowed.has(name)) throw new SettingsError(`${name} is not a key any capability reads.`);
    for (const [cap, provider] of Object.entries(patch.providers ?? {})) {
      const m = host.manifests.get(cap);
      if (!m) throw new SettingsError(`${cap} is not on.`);
      if (provider && !m.providers.some((p) => p.id === provider)) throw new SettingsError(`${m.name} has no provider ${JSON.stringify(provider)}.`);
    }
    settings.update(patch);
    // Restart each capability whose keys or provider changed.
    const touched = new Set(Object.keys(patch.providers ?? {}));
    for (const [id, m] of host.manifests) if (m.providers.some((p) => p.keys.some((k) => k in (patch.keys ?? {})))) touched.add(id);
    for (const id of touched) await host.load(id);
    return settingsView();
  };

  /** Sets an option live when the agent runs; otherwise keeps it for the next session. */
  const setOption = async (conversationId: string, optionId: string, value: string): Promise<ConfigOption[]> => {
    const found = hub.get(conversationId);
    if (!found) throw new SettingsError("No such conversation.");
    const runner = source.runnerFor(conversationId);
    let options: ConfigOption[];
    if (runner?.current?.alive) {
      options = await runner.setOption(optionId, value);
    } else {
      const known = found.conversation.options.find((o) => o.id === optionId);
      if (known && !known.choices.some((c) => c.value === value)) throw new SettingsError(`${known.name} cannot be ${JSON.stringify(value)}.`);
      options = found.conversation.options.map((o) => (o.id === optionId ? { ...o, value } : o));
      hub.emit(conversationId, { type: "options", options });
    }
    choices.set(conversationId, { ...(choices.get(conversationId) ?? {}), [optionId]: value });
    return options;
  };

  return {
    config,
    hub,
    source,
    host,
    settings,
    registry,
    tools,
    dataDir: data,
    workdir,
    harnesses,
    settingsView,
    updateSettings,
    setOption,
    /** What a conversation's next turn runs on (probes and tests). */
    setup,
    setBaseUrl(url: string) {
      baseUrl = url;
    },
    async close() {
      await source.dispose();
      await host.close();
    },
  };
}

export type Runtime = Awaited<ReturnType<typeof createRuntime>>;

/** A random id for this install, kept in the data folder (labels sandboxes and the like). */
function readInstallId(dir: string): string {
  const file = join(dir, "install-id");
  try {
    const id = readFileSync(file, "utf8").trim();
    if (/^[a-z0-9]{8,64}$/.test(id)) return id;
  } catch {
    // first run
  }
  const id = randomBytes(8).toString("hex");
  writeFileSync(file, `${id}\n`, { mode: 0o600 });
  return id;
}

