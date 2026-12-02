// Screenshots of the app on the fake agent, with the installed Chrome.
//   APP_DEFAULT_HARNESS=fake APP_DATA_DIR=/tmp/pk-dev pnpm dev
//   pnpm --filter @polly-kit/web exec tsx scripts/screenshot.ts [url] [out-dir] [panel...]
// Plays a plan, a shell step, a write that waits on approval (shot), the notes_add app tool
// (shot), a slow turn that is stopped, then each capability panel named on the command line,
// Settings, and the notch surface.

import { mkdirSync } from "node:fs";
import { chromium, type Page } from "playwright-core";

const url = process.argv[2] ?? "http://127.0.0.1:5173/";
const out = process.argv[3] ?? new URL("../screenshots/", import.meta.url).pathname;
const panels = process.argv.slice(4).length ? process.argv.slice(4) : ["Memory"];
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ channel: "chrome", headless: true });
const problems: string[] = [];
const shot = async (page: Page, name: string) => {
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${out}/${name}.png` });
  console.log(`saved ${out}/${name}.png`);
};

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  await page.goto(url);
  await page.waitForFunction(() => window.__app?.ready === true, null, { timeout: 30_000 });

  const box = page.getByRole("textbox", { name: "Message" });
  // Enter is ignored while the last run is still closing: retry until the box empties.
  const send = async (text: string) => {
    for (let i = 0; i < 20; i++) {
      await box.fill(text);
      await box.press("Enter");
      await page.waitForTimeout(150);
      if ((await box.inputValue()) === "") return;
    }
    throw new Error(`Could not send ${text}`);
  };
  const idle = () => page.getByRole("button", { name: "Send" }).waitFor({ timeout: 30_000 });
  const ask = (title: string) => page.getByRole("region", { name: "Permission request" }).filter({ hasText: title }).waitFor({ timeout: 30_000 });

  await send("plan");
  await idle();
  await send("tool");
  await idle();
  await send("write notes.md");
  await ask("Write notes.md");
  await shot(page, "chat-approval");
  await page.getByRole("button", { name: "Allow", exact: true }).click();
  await idle();

  await send('apptool notes_add {"text":"Call the plumber on Monday"}');
  await ask("Allow notes_add?");
  await shot(page, "chat-app-tool");
  await page.getByRole("button", { name: "Allow", exact: true }).click();
  await idle();

  await send("slow");
  await page.getByRole("button", { name: "Stop" }).waitFor({ timeout: 10_000 });
  await page.waitForTimeout(600);
  await page.getByRole("button", { name: "Stop" }).click();
  await idle();
  await shot(page, "chat-after-stop");

  for (const name of panels) {
    await page.getByRole("tab", { name }).click();
    await shot(page, `panel-${name.toLowerCase()}`);
  }

  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("heading", { name: "Capabilities and keys" }).waitFor();
  await page.waitForTimeout(600);
  await shot(page, "settings");
  await page.locator(".pk-settings .pk-scroll").evaluate((el) => (el.scrollTop = el.scrollHeight));
  await shot(page, "settings-keys");

  const notch = await browser.newPage({ viewport: { width: 900, height: 700 }, deviceScaleFactor: 2 });
  notch.on("pageerror", (e) => problems.push(`notch: ${e.message}`));
  await notch.goto(`${url}?surface=notch`);
  await notch.getByRole("button", { name: /Ask the agent|needs you|error/ }).click();
  await notch.getByRole("textbox", { name: "Message" }).waitFor();
  await shot(notch, "notch-open");

  console.log(JSON.stringify({ state: await page.evaluate(() => window.__app?.state()), problems }, null, 2));
} finally {
  await browser.close();
}
