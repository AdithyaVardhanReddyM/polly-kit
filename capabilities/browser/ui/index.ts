import { BrowserPanel } from "./Panel.tsx";
import { BrowserSettings } from "./Settings.tsx";
import { BrowserStep } from "./Step.tsx";

const TOOLS = ["browser_open", "browser_snapshot", "browser_click", "browser_type", "browser_press", "browser_scroll", "browser_back", "browser_screenshot"];

export const ui = {
  panel: BrowserPanel,
  // Steps carry app tool names as "app_<name>" (packages/acp/src/items.ts).
  renderers: Object.fromEntries(TOOLS.map((t) => [`app_${t}`, BrowserStep])),
  settings: BrowserSettings,
};

export default ui;
