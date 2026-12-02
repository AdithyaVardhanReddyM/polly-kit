// Local copies of the shell types this UI reads. `@polly-kit/acp` has no package.json yet,
// so its items cannot be imported; these match `packages/acp/src/items.ts` and docs/contracts.md.

export interface CapApi {
  base: string;
  fetch(path: string, init?: RequestInit): Promise<Response>;
  ws(path: string): WebSocket;
}

export interface StepView {
  id: string;
  tool?: string;
  title: string;
  status: "pending" | "running" | "done" | "failed";
  input?: unknown;
  output?: string;
}
