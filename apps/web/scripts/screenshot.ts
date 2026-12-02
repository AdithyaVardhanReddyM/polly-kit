// Screenshot of the chat on the scripted event source, with the installed Chrome.
//   APP_TOKEN=... pnpm --filter @polly-kit/server start   (APP_PORT=8787)
//   APP_TOKEN=... pnpm --filter @polly-kit/web dev
//   pnpm --filter @polly-kit/web exec tsx scripts/screenshot.ts [url] [out.png]
// Plays one finished turn, then a second that waits on an approval, and captures that moment.

import { chromium } from "playwright-core";

const url = process.argv[2] ?? "http://127.0.0.1:5173/";
const out = process.argv[3] ?? new URL("../screenshots/chat.png", import.meta.url).pathname;

const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));

  await page.goto(url);
  await page.waitForFunction(() => window.__app?.ready === true, null, { timeout: 30_000 });

  const box = page.getByRole("textbox", { name: "Message" });
  await box.fill("The add test in math.test.ts is red. Can you fix it?");
  await box.press("Enter");
  await page.getByRole("button", { name: "Send" }).waitFor({ timeout: 30_000 });

  await box.fill("Thanks. Now write the same fix to the copy in src/legacy, but ask me first.");
  await box.press("Enter");
  await page.getByRole("region", { name: "Permission request" }).waitFor({ timeout: 30_000 });
  await page.waitForTimeout(400);

  await page.screenshot({ path: out });
  if (process.env.SHOT_TOP) {
    await page.locator(".pk-scroll").evaluate((el) => (el.scrollTop = 0));
    await page.screenshot({ path: process.env.SHOT_TOP });
  }
  const state = await page.evaluate(() => window.__app?.state());
  console.log(JSON.stringify({ out, state, problems }, null, 2));
} finally {
  await browser.close();
}
