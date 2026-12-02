// Drives the Chrome installed on this machine against a data: URL (no network).
// Skipped unless APP_TEST_LOCAL_BROWSER=1.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LocalBrowser } from "../src/local.ts";

const HTML = `<title>Local form</title><h1>Sign in</h1>
<form onsubmit="return false"><label>Email <input type="email"></label>
<label>Password <input type="password"></label>
<label>Number <input name="cardnumber" autocomplete="cc-number"></label>
<button>Submit</button></form>
<textarea aria-label="Message"></textarea>`;

describe.skipIf(process.env.APP_TEST_LOCAL_BROWSER !== "1")("local Chrome", () => {
  it("snapshots refs, marks the password field and screenshots", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pk-browser-"));
    const b = new LocalBrowser({ dataDir: dir, installId: "test", keys: {} }, true);
    try {
      await b.open("c", `data:text/html,${encodeURIComponent(HTML)}`);
      const s = await b.snapshot("c");
      expect(s.nodes[0]!.ref).toBe("e1");
      const pw = s.nodes.find((n) => n.role === "textbox" && /Password/.test(n.name));
      expect(pw?.kind).toBe("password");
      expect((await b.describe("c", pw!.ref))?.kind).toBe("password");
      await b.type("c", pw!.ref, "x");
      expect(s.nodes.some((n) => n.role === "button" && n.name === "Submit")).toBe(true);
      expect((await b.screenshot("c")).base64.startsWith("/9j/")).toBe(true);
      // Enter in the form presses Submit; the label never comes from the typed text.
      const email = s.nodes.find((n) => n.role === "textbox" && /Email/.test(n.name))!;
      await b.type("c", email.ref, "Pay");
      expect(await b.focused("c")).toMatchObject({ name: "Email", kind: "email", submits: true, submitLabel: "Submit" });
      const card = s.nodes.find((n) => n.role === "textbox" && /Number/.test(n.name))!;
      expect(await b.describe("c", card.ref)).toMatchObject({ inForm: true, hints: expect.stringContaining("cc-number") });
      const msg = s.nodes.find((n) => n.role === "textbox" && /Message/.test(n.name))!;
      await b.type("c", msg.ref, "hello");
      const f = await b.focused("c");
      expect(f).toMatchObject({ name: "Message", kind: "textarea", submits: true });
      expect(f?.submitLabel).toBeUndefined();
    } finally {
      await b.closeAll();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
