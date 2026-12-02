import { describe, expect, it } from "vitest";
import { createDevSource } from "../src/dev-events.ts";
import { Hub } from "../src/hub.ts";
import { createServices } from "../src/services.ts";

describe("capability services: waiting approvals as data", () => {
  it("lists only this conversation's waiting approvals, with their card and data", async () => {
    const hub = new Hub(createDevSource({ delayMs: 0 }));
    const a = hub.create();
    const b = hub.create();
    const ask = (conversationId: string, id: string, extra: Record<string, unknown>) =>
      hub.emit(conversationId, {
        type: "item",
        item: { type: "approval", id, conversationId, source: "app", title: "Allow sandbox_run?", options: [{ id: "allow", label: "Allow", kind: "allow_once" }, { id: "deny", label: "Deny", kind: "reject_once" }], status: "waiting", at: Date.now(), ...extra },
      });
    ask(a.id, "apr-1", { card: "phone.call", data: { to: "+15550100" } });
    ask(a.id, "apr-2", { card: "tool.sandbox_run", status: "allowed" });
    ask(b.id, "apr-3", { card: "browser.action" });

    const services = createServices(hub);
    expect(await services.waiting(a.id)).toEqual([{ id: "apr-1", source: "app", title: "Allow sandbox_run?", card: "phone.call", data: { to: "+15550100" }, options: ["allow", "deny"] }]);
    expect((await services.waiting(b.id)).map((x) => x.id)).toEqual(["apr-3"]);
    expect(await services.waiting("nope")).toEqual([]);
  });
});
