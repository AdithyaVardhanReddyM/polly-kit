import { describe, expect, it } from "vitest";
import { classify, dangerWord, privateHost, sensitiveField, type Action } from "../src/risk.ts";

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
  // forms a button label uses
  [{ op: "click", label: "Continue to payment" }, "ask"],
  [{ op: "click", label: "Check out" }, "ask"],
  [{ op: "click", label: "Confirm booking" }, "ask"],
  [{ op: "click", label: "Reserve a table" }, "ask"],
  [{ op: "click", label: "Reply all" }, "ask"],
  [{ op: "click", label: "Share" }, "ask"],
  [{ op: "click", label: "Post" }, "ask"],
  [{ op: "click", label: "Subscribe" }, "ask"],
  [{ op: "click", label: "Sign up" }, "ask"],
  [{ op: "click", label: "Sign" }, "ask"],
  [{ op: "click", label: "I agree" }, "ask"],
  [{ op: "click", label: "Accept all" }, "ask"],
  // whole words only, and sign-in is navigation
  [{ op: "click", label: "Sender details" }, "write"],
  [{ op: "click", label: "Ordering guide" }, "write"],
  [{ op: "click", label: "Bookmark" }, "write"],
  [{ op: "click", label: "Marketplace" }, "write"],
  [{ op: "click", label: "Sign in" }, "write"],
  [{ op: "click", label: "Sign-out" }, "write"],
  [{ op: "click", label: "Signature help" }, "write"],
  [{ op: "click", label: "Search" }, "write"],
  [{ op: "click", label: "" }, "write"],
  // an unlabeled button inside a form may submit it
  [{ op: "click", label: "", role: "button", inForm: true }, "ask"],
  [{ op: "click", label: "", role: "button", inForm: false }, "write"],
  [{ op: "click", label: "", role: "textbox", inForm: true }, "write"],
  [{ op: "click", label: "Next", role: "button", inForm: true }, "write"],
  [{ op: "press", key: "Enter", label: "Submit" }, "ask"],
  [{ op: "press", key: "NumpadEnter", label: "Pay" }, "ask"],
  [{ op: "press", key: "Enter", label: "Search" }, "write"],
  [{ op: "press", key: "Enter" }, "write"],
  [{ op: "press", key: "Tab", label: "Submit" }, "write"],
  // Enter in a form: its submit button decides
  [{ op: "press", key: "Enter", label: "Email", submits: true, submitLabel: "Pay now" }, "ask"],
  [{ op: "press", key: "Enter", label: "Email", submits: true, submitLabel: "Search" }, "write"],
  [{ op: "press", key: "Enter", label: "Email", submits: true, submitLabel: "" }, "ask"],
  [{ op: "press", key: "Enter", label: "Message", submits: true }, "ask"],
  [{ op: "press", key: "Tab", label: "Message", submits: true }, "write"],
  // typing: passwords and fields that look like card numbers, security codes or SSNs
  [{ op: "type", kind: "text", label: "Card number" }, "ask"],
  [{ op: "type", kind: "text", label: "Number", hints: "cardnumber cc-number" }, "ask"],
  [{ op: "type", kind: "tel", label: "", hints: "cvc" }, "ask"],
  [{ op: "type", kind: "text", label: "Security code" }, "ask"],
  [{ op: "type", kind: "text", label: "SSN" }, "ask"],
  [{ op: "type", kind: "text", label: "", hints: "current-password" }, "ask"],
  [{ op: "type", kind: "text", label: "Name on card", hints: "name cc-name" }, "write"],
  [{ op: "type", kind: "search", label: "Search", hints: "q" }, "write"],
];

describe("risk table", () => {
  it.each(table)("%j -> %s", (action, risk) => {
    expect(classify(action)).toBe(risk);
  });
});

describe("danger words", () => {
  it("names the word that matched", () => {
    expect(dangerWord("Proceed to Check-out")).toBe("check-out");
    expect(dangerWord("Make a payment")).toBe("payment");
    expect(dangerWord("Signed in as Sam")).toBeUndefined();
  });
  it("spots sensitive field attributes", () => {
    expect(sensitiveField("cc-csc")).toBe(true);
    expect(sensitiveField("social_security")).toBe(true);
    expect(sensitiveField("postal-code")).toBe(false);
  });
});

describe("private hosts", () => {
  it.each([
    "http://localhost:3000/", "http://app.localhost/", "http://127.0.0.1/", "http://2130706433/", "http://10.0.0.5/",
    "http://172.20.1.1/", "http://192.168.1.1/admin", "http://169.254.169.254/latest", "http://[::1]:8080/",
    "http://[fd00::1]/", "http://[::ffff:127.0.0.1]/", "http://router/", "http://printer.local/", "http://0.0.0.0/",
  ])("%s is private", (u) => expect(privateHost(u)).toBe(true));
  it.each(["https://example.com/", "http://172.32.0.1/", "http://8.8.8.8/", "data:text/html,hi", "not a url"])("%s is not", (u) =>
    expect(privateHost(u)).toBe(false));
});
