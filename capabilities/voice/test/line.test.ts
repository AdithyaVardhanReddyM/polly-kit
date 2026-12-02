import { describe, expect, it } from "vitest";
import { DROPPED_MESSAGE, Line } from "../src/line.ts";

const hooks = () => {
  const log: string[] = [];
  return { log, hooks: { status: (s: string) => log.push(s), end: (m: string) => log.push(`end: ${m}`), shut: () => log.push("shut") } };
};

describe("keeping the line up", () => {
  it("renews a dropped line", async () => {
    let n = 0;
    const { log, hooks: h } = hooks();
    const line = new Line(async () => ++n, h, () => 0);
    await line.start();
    await line.renew();
    expect(line.conn).toBe(2);
    expect(log).toEqual(["reconnecting", "shut", "ready"]);
  });

  it("ends with words after three failed opens", async () => {
    let n = 0;
    const { log, hooks: h } = hooks();
    const line = new Line(async () => {
      if (++n > 1) throw new Error("down");
      return n;
    }, h, () => 0);
    await line.start();
    await line.renew();
    expect(n).toBe(4);
    expect(log.at(-1)).toBe(`end: ${DROPPED_MESSAGE}`);
  });

  it("ends after three drops with no finished turn, and counts again after one", async () => {
    let n = 0;
    const { log, hooks: h } = hooks();
    const line = new Line(async () => ++n, h, () => 0);
    await line.start();
    await line.renew();
    await line.renew();
    line.healthy();
    await line.renew();
    await line.renew();
    await line.renew();
    expect(log.some((l) => l.startsWith("end"))).toBe(false);
    await line.renew();
    expect(log.at(-1)).toBe(`end: ${DROPPED_MESSAGE}`);
  });
});
