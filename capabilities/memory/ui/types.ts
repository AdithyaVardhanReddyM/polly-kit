// Local copy of `CapApi` from docs/contracts.md (capability-kit exports no UI types).
export interface CapApi {
  base: string; // "/cap/memory"
  fetch(path: string, init?: RequestInit): Promise<Response>;
  ws(path: string): WebSocket;
}
