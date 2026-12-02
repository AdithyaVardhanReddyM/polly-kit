import { z } from "zod";
import type { AppTool } from "./define.ts";

/** What `GET /api/tools` answers for each tool. */
export interface ToolListing {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

const NAME = /^[a-z][a-z0-9_]*$/;

export class ToolRegistry {
  #tools = new Map<string, AppTool>();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- tools with any input schema
  constructor(tools: AppTool<any>[] = []) {
    this.add(...tools);
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- tools with any input schema
  add(...tools: AppTool<any>[]): this {
    for (const t of tools) {
      if (!NAME.test(t.name)) throw new Error(`Tool name "${t.name}" must be snake_case.`);
      if (this.#tools.has(t.name)) throw new Error(`Tool "${t.name}" is registered twice.`);
      this.#tools.set(t.name, t as AppTool);
    }
    return this;
  }

  remove(name: string): boolean {
    return this.#tools.delete(name);
  }

  get(name: string): AppTool | undefined {
    return this.#tools.get(name);
  }

  list(): AppTool[] {
    return [...this.#tools.values()];
  }

  /** Name, description and JSON Schema of the input, for the MCP server's tool list. */
  describe(): ToolListing[] {
    return this.list().map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: z.toJSONSchema(t.input, { io: "input", unrepresentable: "any" }) as Record<string, unknown>,
    }));
  }
}
