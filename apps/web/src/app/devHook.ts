// `window.__app` for app-dev (dev builds only): lets a test read where the page is and move it.
//   { ready, state(): { route, conversationId, items, approvals, panel }, go(route) }
// Routes: "chat" (the open conversation), "chat/<id>" (open that one), "new" (start a chat).

export interface AppDevState {
  route: string;
  conversationId: string | null;
  items: number;
  approvals: number;
  panel: string;
}

export interface AppDevHook {
  ready: boolean;
  state(): AppDevState;
  go(route: string): void;
}

declare global {
  interface Window {
    __app?: AppDevHook;
  }
}

let current: AppDevState = { route: "chat", conversationId: null, items: 0, approvals: 0, panel: "details" };
let navigate: (route: string) => void = () => {};

export function reportState(patch: Partial<AppDevState>): void {
  current = { ...current, ...patch };
}

export function installDevHook(go: (route: string) => void): void {
  navigate = go;
  if (!import.meta.env.DEV) return;
  window.__app = {
    ready: false,
    state: () => ({ ...current }),
    go: (route) => navigate(route),
  };
}

export function markReady(): void {
  if (window.__app) window.__app.ready = true;
}
