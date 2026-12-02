import { defineApp } from "@polly-kit/capability-kit";

// The one switchboard. `add-capability` edits the `capabilities` list.
export default defineApp({
  name: "My App",
  capabilities: ["memory"],
  defaultHarness: "kiro",
});
