// Two sample app actions, in memory. Delete this file and its export to remove them.
import { z } from "zod";
import { defineTool, type AppTool } from "./define.ts";

export interface SampleState {
  route: string;
  notes: { text: string; at: string }[];
}

export function createSampleTools(state: SampleState = { route: "/", notes: [] }): { tools: AppTool[]; state: SampleState } {
  const screenState = defineTool({
    name: "screen_state",
    description: "What the app screen shows now: the route and how many notes there are.",
    input: z.object({}),
    risk: "read",
    async run(_input, ctx) {
      const view = { route: state.route, conversationId: ctx.conversationId, notes: state.notes.length };
      return { text: JSON.stringify(view), data: view };
    },
  });

  const notesAdd = defineTool({
    name: "notes_add",
    description: "Add a note to the user's notes. Asks the user first.",
    input: z.object({ text: z.string().min(1).max(2000).describe("The note text") }),
    risk: "ask",
    async run({ text }) {
      state.notes.push({ text, at: new Date().toISOString() });
      return { text: `Added the note. There are ${state.notes.length} notes now.` };
    },
  });

  return { tools: [screenState, notesAdd] as AppTool[], state };
}

export const sampleTools: AppTool[] = createSampleTools().tools;
