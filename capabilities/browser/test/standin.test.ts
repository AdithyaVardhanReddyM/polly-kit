import { describe, expect, it } from "vitest";
import { MAX_NODES, outline } from "../src/adapter.ts";
import { STANDIN_ORIGIN, StandinBrowser } from "../src/standin.ts";

const C = "c1";
const find = (nodes: { role: string; name: string; ref: string }[], role: string, name: string) => {
  const n = nodes.find((x) => x.role === role && x.name === name);
  if (!n) throw new Error(`no ${role} ${name}`);
  return n;
};

describe("stand-in browser", () => {
  it("numbers refs e1..eN in order and marks the password field", async () => {
    const b = new StandinBrowser();
    await b.open(C, `${STANDIN_ORIGIN}/form`);
    const s = await b.snapshot(C);
    expect(s.nodes.map((n) => n.ref)).toEqual(s.nodes.map((_, i) => `e${i + 1}`));
    expect(find(s.nodes, "textbox", "Password")).toMatchObject({ kind: "password" });
    expect(find(s.nodes, "textbox", "Email")).toMatchObject({ kind: "email" });
    expect(outline(s)).toContain('- button "Submit" [ref=e4]');
  });

  it("stops at 250 nodes and says so", async () => {
    const b = new StandinBrowser();
    await b.open(C, `${STANDIN_ORIGIN}/long`);
    const s = await b.snapshot(C);
    expect(s.nodes).toHaveLength(MAX_NODES);
    expect(s.truncated).toBe(true);
    expect(outline(s)).toContain("snapshot stopped at 250 nodes");
  });

  it("types, submits with Enter, and goes back", async () => {
    const b = new StandinBrowser();
    await b.open(C, `${STANDIN_ORIGIN}/search`);
    const s = await b.snapshot(C);
    await b.type(C, find(s.nodes, "textbox", "Search").ref, "lamps");
    expect((await b.press(C, "Enter")).url).toBe(`${STANDIN_ORIGIN}/results?q=lamps`);
    const r = await b.snapshot(C);
    expect((await b.click(C, find(r.nodes, "link", "lamps 2").ref)).url).toBe(`${STANDIN_ORIGIN}/item/2`);
    expect((await b.back(C)).url).toBe(`${STANDIN_ORIGIN}/results?q=lamps`);
  });

  it("serves any other URL as its home page and opens no real site", async () => {
    const b = new StandinBrowser();
    const p = await b.open(C, "https://example.com/");
    expect(p.title).toBe("Stand-in browser");
    expect(outline(await b.snapshot(C))).toContain("the stand-in opens no real site");
  });

  it("keeps conversations apart and needs an open page", async () => {
    const b = new StandinBrowser();
    await b.open("a", `${STANDIN_ORIGIN}/list`);
    await expect(b.snapshot("b")).rejects.toThrow(/browser_open/);
    await expect(b.click("a", "e1")).rejects.toThrow(/browser_snapshot/);
  });

  it("returns a JPEG screenshot and remembers it for the panel", async () => {
    const b = new StandinBrowser();
    await b.open(C, `${STANDIN_ORIGIN}/list`);
    const shot = await b.screenshot(C);
    expect(shot.mime).toBe("image/jpeg");
    expect(Buffer.from(shot.base64, "base64").subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
    expect(b.view(C)).toMatchObject({ url: `${STANDIN_ORIGIN}/list`, shot });
  });
});
