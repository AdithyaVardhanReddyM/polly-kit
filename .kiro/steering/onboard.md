---
inclusion: manual
---

# Onboarding: set this repo up for the user's app

Run this when `.kiro/steering/product.md` still has the line `<!-- onboarding: fill me -->`, or when the user types `#onboard` or `/onboard`. It turns the template into the user's app: product and tech docs, the capabilities it needs, and a first spec. It writes files only in this repo and calls no real service.

## 1. Ask

Ask exactly this first, alone, and wait for the answer:

> What are you building?

Then ask 4 to 6 short questions, one message, numbered, each answerable in a few words. Skip any the first answer already covered. Pick from:

1. Who is it for? (just you, a team, the public)
2. What does the main screen show, and what does the user do most there?
3. What should the agent do for the user? What must it ask before doing?
4. Which of these does it need? sandbox (a cloud computer for the agent), voice (talk to the agent), phone (the agent places calls), browser (the agent browses the web), memory (it remembers across chats), integrations (connected apps). None is fine.
5. Where does it run? web page, desktop app (Tauri), Mac app, or several.
6. A name for the app?

Do not ask about keys. Every capability starts on its stand-in; keys come later in Settings.

## 2. Write product.md and tech.md

- `product.md`: fill every section from the answers, in short plain sentences. Leave a section with "_not decided_" rather than inventing. Remove the `<!-- onboarding: fill me -->` line.
- `tech.md`: keep the template stack as it is; fill only the `_fill_` rows (the app's own parts, commands and rules), or delete a `_fill_` row that does not apply. Remove the marker line.
- Set `name` in `app.config.ts` to the app's name.

Removing the marker from `product.md` is what keeps the first-run hook quiet next time.

## 3. Pick capabilities

From answer 4, list the capabilities with one line each on why. Confirm the list with the user in one short message if any pick is a guess. Leave out any the user did not need.

For each picked capability, in this order (memory, integrations, sandbox, browser, voice, phone):

- **Workflows on** (Kiro setting `kiroAgent.workflows.enabled`): run the `add-capability` workflow with `capability=<id>`. It works on a branch in a worktree and leaves the branch; tell the user its name.
- **Workflows off:** read `powers/<id>/workflow-step.md` and do its steps here: add the id to `capabilities` in `app.config.ts`, wire its UI in `apps/web/src/app/slots.ts`, add its key names (no values) to `.env.example`, run its tests and the core tests on stand-ins (`pnpm vitest --run capabilities/<id>`, `pnpm test`).

If `powers/<id>/workflow-step.md` does not exist, say so and skip that capability.

## 4. Write the first spec

Slug: the app name in kebab case (`<app-slug>`). Create `.kiro/specs/<app-slug>/`:

- `requirements.md`: `# Requirements: <App name>`, an Introduction (from product.md), then numbered requirements, each with a user story ("As a ..., I want ..., so that ...") and numbered acceptance criteria using SHALL. Cover the main screen, what the agent does, each picked capability, and the asks before risky actions. Follow the format of `.kiro/specs/starter-template/requirements.md` if it is present.
- `design.md`: `# Design: <App name>`: overview, the screens and their parts, the app tools the agent gets (name, input, risk), which capability does what, data the app keeps, testing on stand-ins, open questions.
- `tasks.md`: `# Tasks`, a checklist of small steps (`- [ ] 1. ...`, sub-tasks `- [ ] 1.1 ...`), each naming its requirement ids (`_Requirements: 1.2_`). First task: the main screen on the fake agent.
- `.config.kiro`: one line of JSON with a fresh UUID (`uuidgen` or `node -e "console.log(crypto.randomUUID())"`):

```json
{"specId": "<uuid>", "workflowType": "requirements-first", "specType": "feature"}
```

## 5. Stop for review

Stop. Tell the user, in a few lines: the files written, the capabilities enabled (and any branch a workflow left), and that the next step is to read the spec and say "go" for task 1. Do not start building.

## Rules

- Stand-ins only. Do not ask for, read or write a key. Never write to `.env`.
- Neutral text in the user's files: no tool or assistant names as authors.
- Do not edit `.kiro/specs/starter-template/` (the template's own build spec).
- If onboarding was already done (no marker), ask whether to redo it before overwriting `product.md` or `tech.md`.
