import { describe, expect, it } from "vitest";
import { classify, type Action } from "../src/risk.ts";

const table: [Action, "ask" | "write"][] = [
  [{ op: "type", kind: "password" }, "ask"],
  [{ op: "type", kind: "email" }, "write"],
  [{ op: "type" }, "write"],
  [{ op: "click", label: "Submit" }, "ask"],
  [{ op: "click", label: "Send message" }, "ask"],
  [{ op: "click", label: "Pay now" }, "ask"],
  [{ op: "click", label: "Buy" }, "ask"],
  [{ op: "click", label: "Complete purchase" }, "ask"],
  [{ op: "click", label: "Delete list" }, "ask"],
  [{ op: "click", label: "Remove item" }, "ask"],
  [{ op: "click", label: "Publish" }, "ask"],
  [{ op: "click", label: "Place order" }, "ask"],
  [{ op: "click", label: "Checkout" }, "ask"],
  [{ op: "click", label: "Transfer funds" }, "ask"],
  [{ op: "click", label: "SUBMIT" }, "ask"],
  // whole words only
  [{ op: "click", label: "Payment history" }, "write"],
  [{ op: "click", label: "Sender details" }, "write"],
  [{ op: "click", label: "Ordering guide" }, "write"],
  [{ op: "click", label: "Search" }, "write"],
  [{ op: "click", label: "" }, "write"],
  [{ op: "press", key: "Enter", label: "Submit" }, "ask"],
  [{ op: "press", key: "NumpadEnter", label: "Pay" }, "ask"],
  [{ op: "press", key: "Enter", label: "Search" }, "write"],
  [{ op: "press", key: "Enter" }, "write"],
  [{ op: "press", key: "Tab", label: "Submit" }, "write"],
];

describe("risk table", () => {
  it.each(table)("%j -> %s", (action, risk) => {
    expect(classify(action)).toBe(risk);
  });
});
