import type { LineStatus } from "./adapter.ts";

export const MAX_FAILURES = 3;
export const DROPPED_MESSAGE = "The voice line dropped and could not reconnect. Start the voice again.";

export interface LineHooks<C> {
  status(s: LineStatus): void;
  end(message: string): void;
  shut(conn: C): void;
}

/**
 * Keeps one provider connection up. `open` makes a new connection (a provider passes its resume
 * handle in there). Three failed opens in a row, or three drops with no finished turn between
 * them, end the line with words.
 */
export class Line<C> {
  conn: C | null = null;
  private renewing = false;
  private closed = false;
  private drops = 0;

  constructor(
    private readonly open: () => Promise<C>,
    private readonly hooks: LineHooks<C>,
    private readonly waitMs: (attempt: number) => number = (n) => 400 * n,
  ) {}

  /** First connection. A failure here throws to the caller. */
  async start(): Promise<void> {
    this.conn = await this.open();
  }

  /** A turn finished, so the line works: drops start counting again. */
  healthy(): void {
    this.drops = 0;
  }

  /** True when `c` is the live connection (late events from an old one are ignored). */
  isCurrent(c: C): boolean {
    return this.conn === c;
  }

  /** The connection dropped or the provider asked to move: open a new one. */
  async renew(): Promise<void> {
    if (this.renewing || this.closed) return;
    this.renewing = true;
    this.hooks.status("reconnecting");
    const old = this.conn;
    this.conn = null;
    if (old) this.hooks.shut(old);
    this.drops++;
    if (this.drops <= MAX_FAILURES) {
      for (let attempt = 1; attempt <= MAX_FAILURES && !this.closed; attempt++) {
        try {
          const c = await this.open();
          if (this.closed) {
            this.hooks.shut(c);
            return;
          }
          this.conn = c;
          this.renewing = false;
          this.hooks.status("ready");
          return;
        } catch {
          if (attempt < MAX_FAILURES) await new Promise((r) => setTimeout(r, this.waitMs(attempt)));
        }
      }
    }
    this.renewing = false;
    if (this.closed) return;
    this.closed = true;
    this.hooks.end(DROPPED_MESSAGE);
  }

  close(): void {
    this.closed = true;
    if (this.conn) this.hooks.shut(this.conn);
    this.conn = null;
  }
}
