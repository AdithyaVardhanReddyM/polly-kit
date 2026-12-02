// The capabilities listed in app.config.ts: each one's manifest, the adapter `pickProvider`
// chose (stand-in unless its keys are set), its tools in the registry, its routes under
// /cap/<id>/, its preamble and its extra harness MCP servers. Loaded from the capability's
// folder, so removing the folder and its line in app.config.ts removes it from the server too.

import { existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { TurnSetup } from "@polly-kit/acp";
import type { ToolRegistry } from "@polly-kit/app-tools";
import { pickProvider, type CapabilityManifest, type CapabilityServices, type CapabilitySocket, type ToolDef } from "@polly-kit/capability-kit";
import type { SettingsStore } from "./settings.ts";

/** The repo's capabilities folder. */
export const CAPABILITIES_DIR = fileURLToPath(new URL("../../../capabilities/", import.meta.url));

type McpServer = NonNullable<TurnSetup["mcpServers"]>[number];
type Handler = (req: Request) => Response | Promise<Response>;
type WsHandler = (socket: CapabilitySocket, req: Request) => void;

export interface LoadedCapability {
  id: string;
  manifest: CapabilityManifest;
  adapter: unknown;
  provider: string;
  tools: ToolDef[];
  get: Map<string, Handler>;
  post: Map<string, Handler>;
  ws: Map<string, WsHandler>;
  /** Listeners this load registered on the services; dropped on unload. */
  offs: (() => void)[];
}

export async function loadManifest(id: string, dir = CAPABILITIES_DIR): Promise<CapabilityManifest | null> {
  const file = `${dir}${id}/capability.ts`;
  if (!/^[a-z][a-z0-9-]*$/.test(id) || !existsSync(file)) return null;
  const mod = (await import(pathToFileURL(file).href)) as { default: CapabilityManifest };
  return mod.default;
}

export interface CapabilityHostOptions {
  ids: string[];
  settings: SettingsStore;
  registry: ToolRegistry;
  services: CapabilityServices;
  dataDir: string;
  installId: string;
  dir?: string;
  env?: NodeJS.ProcessEnv;
}

export class CapabilityHost {
  readonly loaded = new Map<string, LoadedCapability>();
  /** Manifests of every listed capability, even one that failed to start. */
  readonly manifests = new Map<string, CapabilityManifest>();
  readonly problems = new Map<string, string>();

  constructor(private readonly opts: CapabilityHostOptions) {}

  async start(): Promise<void> {
    for (const id of this.opts.ids) {
      const m = await loadManifest(id, this.opts.dir);
      if (!m) {
        this.problems.set(id, `There is no capability folder capabilities/${id}.`);
        continue;
      }
      this.manifests.set(id, m);
      await this.load(id);
    }
  }

  /** (Re)starts one capability with the current keys and provider choice. */
  async load(id: string): Promise<void> {
    const m = this.manifests.get(id);
    if (!m) return;
    await this.unload(id);
    try {
      const picked = await pickProvider(
        m,
        { dataDir: `${this.opts.dataDir}/${id}`, installId: this.opts.installId },
        (name) => this.opts.settings.key(name),
        this.opts.settings.provider(id),
        this.opts.env,
      );
      const cap: LoadedCapability = { id, manifest: m, adapter: picked.adapter, provider: picked.provider, tools: m.tools?.(picked.adapter) ?? [], get: new Map(), post: new Map(), ws: new Map(), offs: [] };
      const services: CapabilityServices = {
        ...this.opts.services,
        onConversationRemoved: (cb) => {
          const off = this.opts.services.onConversationRemoved(cb);
          cap.offs.push(off);
          return off;
        },
      };
      m.routes?.(
        { get: (p, h) => void cap.get.set(p, h), post: (p, h) => void cap.post.set(p, h), ws: (p, h) => void cap.ws.set(p, h) },
        picked.adapter,
        services,
      );
      this.opts.registry.add(...cap.tools);
      this.loaded.set(id, cap);
      this.problems.delete(id);
    } catch (e) {
      this.problems.set(id, `${m.name} could not start: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  async unload(id: string): Promise<void> {
    const cap = this.loaded.get(id);
    if (!cap) return;
    this.loaded.delete(id);
    for (const off of cap.offs) off();
    for (const t of cap.tools) this.opts.registry.remove(t.name);
    await cap.manifest.close?.(cap.adapter).catch(() => {});
  }

  async close(): Promise<void> {
    for (const id of [...this.loaded.keys()]) await this.unload(id);
  }

  /** Every secret any listed capability declares: kept out of the harness env. */
  secrets(): string[] {
    return [...new Set([...this.manifests.values()].flatMap((m) => m.secrets))];
  }

  /** Every key name a provider of a listed capability reads (what Settings may save). */
  keyNames(): Set<string> {
    return new Set([...this.manifests.values()].flatMap((m) => [...m.secrets, ...m.providers.flatMap((p) => p.keys)]));
  }

  preamble(): string {
    return [...this.loaded.values()].map((c) => c.manifest.preamble?.trim()).filter(Boolean).join("\n\n");
  }

  harnessMcp(): McpServer[] {
    const out: McpServer[] = [];
    for (const c of this.loaded.values()) {
      for (const s of c.manifest.harnessMcp?.(c.adapter) ?? []) {
        out.push({ type: "http", name: s.name, url: s.url, headers: Object.entries(s.headers ?? {}).map(([name, value]) => ({ name, value })) });
      }
    }
    return out;
  }

  /** The route for `/cap/<id><path>`, or null. */
  route(method: string, id: string, path: string): Handler | null {
    const c = this.loaded.get(id);
    if (!c) return null;
    return (method === "GET" ? c.get : method === "POST" ? c.post : null)?.get(path) ?? null;
  }

  socket(id: string, path: string): WsHandler | null {
    return this.loaded.get(id)?.ws.get(path) ?? null;
  }
}
