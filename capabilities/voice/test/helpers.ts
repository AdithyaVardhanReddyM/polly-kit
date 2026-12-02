import type { CapabilityRouter, CapabilitySocket } from "@polly-kit/capability-kit";
import type { VoiceBridge } from "../src/adapter.ts";

/** An in-process page socket: what the server sent, and a way to send as the page. */
export class FakeSocket implements CapabilitySocket {
  frames: Record<string, unknown>[] = [];
  audio: Uint8Array[] = [];
  raw: (string | Uint8Array)[] = [];
  closed: { code?: number; reason?: string } | null = null;
  private onMsg: (d: string | Uint8Array) => void = () => {};
  private onEnd: () => void = () => {};

  send(data: string | Uint8Array) {
    this.raw.push(data);
    if (typeof data === "string") this.frames.push(JSON.parse(data));
    else this.audio.push(data);
  }
  close(code?: number, reason?: string) {
    if (this.closed) return;
    this.closed = { code, reason };
    this.onEnd();
  }
  onMessage(cb: (d: string | Uint8Array) => void) {
    this.onMsg = cb;
  }
  onClose(cb: () => void) {
    this.onEnd = cb;
  }
  /** As the page. */
  put(data: string | Uint8Array | object) {
    this.onMsg(typeof data === "string" || data instanceof Uint8Array ? data : JSON.stringify(data));
  }
  states() {
    return this.frames.filter((f) => f.type === "state").map((f) => f.state);
  }
}

export function fakeRouter() {
  const gets = new Map<string, (r: Request) => Response | Promise<Response>>();
  const sockets = new Map<string, (s: CapabilitySocket, r: Request) => void>();
  const router: CapabilityRouter = {
    get: (p, h) => void gets.set(p, h),
    post: () => {},
    ws: (p, h) => void sockets.set(p, h),
  };
  return { router, gets, sockets };
}

export function fakeBridge() {
  const calls: { fn: string; args: unknown[] }[] = [];
  const bridge: VoiceBridge = {
    async sendToAgent(...args) {
      calls.push({ fn: "sendToAgent", args });
    },
    async status(...args) {
      calls.push({ fn: "status", args });
      return "working";
    },
    async waiting(...args) {
      calls.push({ fn: "waiting", args });
      return [];
    },
    async answer(...args) {
      calls.push({ fn: "answer", args });
    },
    async cancel(...args) {
      calls.push({ fn: "cancel", args });
    },
  };
  return { bridge, calls };
}

export const until = async (ok: () => boolean, ms = 2000) => {
  const t = Date.now();
  while (!ok()) {
    if (Date.now() - t > ms) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 5));
  }
};

export const HOST = "http://app.test";
