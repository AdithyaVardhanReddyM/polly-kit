import { defineApp } from "@polly-kit/capability-kit";

// The one switchboard. Onboarding (#onboard) fills in the name, tagline and starters for your app;
// the `add-capability` workflow edits the `capabilities` list.
export default defineApp({
  name: "My App",
  tagline: "An agent app built with Kiro",
  capabilities: ["memory"],
  defaultHarness: "kiro",
  starters: [
    { label: "Explain this project", prompt: "Read this project and explain what it does in five bullet points." },
    { label: "Find the rough edges", prompt: "Look through the code for TODOs, dead code and missing tests. List the top five with file paths." },
    { label: "Remember a preference", prompt: "Remember that I like short answers with a code sample." },
  ],
});
