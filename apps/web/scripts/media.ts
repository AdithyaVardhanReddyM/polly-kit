// The README's banner, screenshots and tour GIF, made from the running app on the practice agent
// with the installed Chrome. Start the app first, then:
//   pnpm dev:practice          (in one terminal)
//   pnpm media                 (in another; writes docs/media/)
// Every picture is the real app: a chat with the tour, the approval card, the memory panel,
// Settings, the empty chat and the macOS notch surface. The GIF needs ffmpeg on PATH.

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { chromium, type Page } from "playwright-core";

const url = process.argv[2] ?? "http://127.0.0.1:5173/";
const out = new URL("../../../docs/media/", import.meta.url).pathname;
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ channel: "chrome", headless: true });
const problems: string[] = [];

const shot = async (page: Page, name: string, clip?: { x: number; y: number; width: number; height: number }) => {
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${out}/${name}.png`, ...(clip ? { clip } : {}) });
  console.log(`saved docs/media/${name}.png`);
};

async function open(page: Page, query = "") {
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  await page.goto(`${url}${query}`);
  await page.waitForFunction(() => window.__app?.ready === true, null, { timeout: 30_000 });
}

const helpers = (page: Page) => {
  const box = page.getByRole("textbox", { name: "Message" });
  return {
    // Enter is ignored while the last run is still closing: retry until the box empties.
    send: async (text: string) => {
      for (let i = 0; i < 20; i++) {
        await box.fill(text);
        await box.press("Enter");
        await page.waitForTimeout(150);
        if ((await box.inputValue()) === "") return;
      }
      throw new Error(`Could not send ${text}`);
    },
    idle: () => page.getByRole("button", { name: "Send", exact: true }).waitFor({ timeout: 30_000 }),
    ask: (title: string) => page.getByRole("region", { name: "Permission request" }).filter({ hasText: title }).waitFor({ timeout: 30_000 }),
    fresh: async () => {
      const empty = page.getByRole("heading", { name: "What should the agent do?" });
      if (await empty.isVisible().catch(() => false)) return; // the open chat is already empty
      await page.evaluate(() => window.__app?.go("new"));
      await page.getByRole("heading", { name: "What should the agent do?" }).waitFor({ timeout: 15_000 });
    },
  };
};

// ---- Banner: the real font and the same dither, drawn on a canvas -------------------------------

const require = createRequire(import.meta.url);
const fontDir = join(dirname(require.resolve("@fontsource/urbanist/package.json")), "files");
const font = (w: number) => `@font-face{font-family:Urbanist;font-weight:${w};src:url(data:font/woff2;base64,${readFileSync(join(fontDir, `urbanist-latin-${w}-normal.woff2`)).toString("base64")}) format("woff2")}`;

const bannerHtml = `<!doctype html><html><head><style>
${font(500)}${font(600)}${font(700)}
html,body{margin:0;background:transparent}
.b{position:relative;width:1280px;height:400px;border-radius:28px;overflow:hidden;background:#fff;border:1px solid #e4e2ea;font-family:Urbanist,sans-serif;color:#16141f}
canvas{position:absolute;inset:0;width:100%;height:100%;image-rendering:pixelated}
.t{position:absolute;left:72px;top:0;bottom:0;display:flex;flex-direction:column;justify-content:center;gap:14px;width:640px}
.m{width:96px;height:96px;border-radius:26px;background:#fff;border:1px solid #e4e2ea;box-shadow:0 12px 32px rgb(22 20 31/.09);display:grid;place-items:center;margin-bottom:10px}
.m canvas{position:static;width:60px;height:60px}
h1{margin:0;font-size:68px;line-height:1;font-weight:700;letter-spacing:-.03em}
p{margin:0;font-size:25px;font-weight:500;color:#6b6880}
.k{display:flex;gap:8px;margin-top:10px}
.k span{font-size:15px;font-weight:600;padding:6px 12px;border-radius:999px;background:#f1f0f5}
.k span:first-child{background:#16141f;color:#fff}
.fade{position:absolute;inset:0;background:linear-gradient(90deg,#fff 0%,#fff 46%,rgb(255 255 255/0) 72%)}
</style></head><body><div class="b" id="b"><canvas id="f"></canvas><div class="fade"></div>
<div class="t"><div class="m"><canvas id="mk"></canvas></div><h1>Polly Kit</h1><p>The Kiro starter for agent apps.</p>
<div class="k"><span>Kiro</span><span>ACP</span><span>AG-UI</span><span>MCP</span><span>CopilotKit</span></div></div></div>
<script>
const B=[[0,8,2,10],[12,4,14,6],[3,11,1,9],[15,7,13,5]];const th=(x,y)=>(B[y&3][x&3]+.5)/16;
const field=(x,y,c,r,s)=>{const u=x/(c-1),v=y/(r-1);const slope=.62*u+.38*(1-v);const w=.18*Math.sin(u*6+s*6)+.14*Math.sin(v*5+u*3);return Math.min(1,Math.max(0,slope+w))};
const tones=[[106,92,245],[169,159,250],[222,218,253]];
{const c=document.getElementById("f");const cell=8,cols=160,rows=50;c.width=cols;c.height=rows;const g=c.getContext("2d");const im=g.createImageData(cols,rows);
for(let y=0;y<rows;y++)for(let x=0;x<cols;x++){const val=field(x,y,cols,rows,.3);const lv=val*3+th(x,y)-.5;const t=3-Math.round(Math.max(0,Math.min(3,lv)));if(t>=3)continue;im.data.set([...tones[t],255],(y*cols+x)*4)}g.putImageData(im,0,0)}
{const c=document.getElementById("mk");const n=20;c.width=n;c.height=n;const g=c.getContext("2d");const im=g.createImageData(n,n);const st=[[124,92,255],[190,75,219],[236,72,153],[251,113,92],[251,191,36]];const ce=(n-1)/2;
const al=t=>{const x=Math.max(0,Math.min(.9999,t))*(st.length-1);const i=Math.floor(x),f=x-i;return st[i].map((a,k)=>a+(st[i+1][k]-a)*f)};
for(let y=0;y<n;y++)for(let x=0;x<n;x++){const d=(Math.abs(x-ce)+Math.abs(y-ce))/(n/2);if(d>1)continue;const e=d>.86?1-(d-.86)/.14:1;if(e<=th(Math.floor(Math.abs(x-ce)),Math.floor(Math.abs(y-ce))))continue;im.data.set([...al((x+y)/(2*(n-1))),255],(y*n+x)*4)}g.putImageData(im,0,0)}
</script></body></html>`;

try {
  {
    const page = await browser.newPage({ viewport: { width: 1280, height: 400 }, deviceScaleFactor: 2 });
    await page.setContent(bannerHtml);
    await page.evaluate(() => document.fonts.ready);
    await page.locator("#b").screenshot({ path: `${out}/banner.png`, omitBackground: true });
    console.log("saved docs/media/banner.png");
    await page.close();
  }

  // ---- Screenshots --------------------------------------------------------------------------------
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  await open(page);
  const h = helpers(page);

  // Memory first, so the panel has something to show later; that chat is deleted afterwards.
  await h.fresh();
  await h.send('apptool remember {"section":"about","text":"Likes short answers with a code sample","source":"user"}');
  await h.idle();
  await h.send('apptool remember {"section":"facts","text":"The app is built in Kiro and runs Kiro CLI as its agent","source":"agent"}');
  await h.idle();
  await h.send('apptool remember {"section":"threads","text":"Turn on the voice capability next week","source":"user"}');
  await h.idle();
  // A tidy sidebar: drop every chat so far, then two short ones to sit under the tour.
  await page.evaluate(async () => {
    const token = document.querySelector<HTMLMetaElement>('meta[name="app-token"]')?.content ?? sessionStorage.getItem("pk-token") ?? "";
    const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
    const list = (await (await fetch("/api/conversations", { headers })).json()) as { id: string }[];
    for (const c of list) await fetch(`/api/conversations/${c.id}`, { method: "DELETE", headers });
  });
  await page.reload();
  await page.waitForFunction(() => window.__app?.ready === true, null, { timeout: 30_000 });
  for (const text of ["Tool: list the files here", "Plan a small change"]) {
    await h.fresh();
    await h.send(text);
    await h.idle();
  }

  await h.fresh();
  await page.waitForTimeout(900);
  await shot(page, "empty");

  await page.getByRole("button", { name: /Take the tour/ }).click();
  await h.ask("Write NOTES.md");
  await shot(page, "approval");
  await page.getByRole("button", { name: "Allow", exact: true }).click();
  await h.idle();
  await page.locator(".pk-chat .pk-scroll").evaluate((el) => (el.scrollTop = el.scrollHeight));
  await shot(page, "tour");

  await page.getByRole("tab", { name: "Memory" }).click();
  await shot(page, "panel-memory");
  await page.getByRole("tab", { name: "Details" }).click();

  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("heading", { name: "Capabilities and keys" }).waitFor();
  await shot(page, "settings");

  // The notch surface over a desktop-like backdrop.
  const notch = await browser.newPage({ viewport: { width: 1000, height: 640 }, deviceScaleFactor: 2 });
  await open(notch, "?surface=notch");
  await notch.addStyleTag({ content: "html.pk-surface-notch,html.pk-surface-notch body{background:linear-gradient(160deg,#d9d4fb 0%,#f6d7e7 55%,#fde7c8 100%)!important}" });
  await notch.getByRole("button", { name: /Ask the agent|needs you|error|Working/ }).click();
  await notch.getByRole("textbox", { name: "Message" }).waitFor();
  await shot(notch, "notch");
  await notch.close();
  await page.close();

  // ---- The tour as a GIF ------------------------------------------------------------------------
  const videoDir = mkdtempSync(join(tmpdir(), "pk-media-"));
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, recordVideo: { dir: videoDir, size: { width: 1280, height: 800 } } });
    const rec = await context.newPage();
    await open(rec);
    const r = helpers(rec);
    await r.fresh();
    await rec.waitForTimeout(1200);
    await rec.getByRole("button", { name: /Take the tour/ }).click();
    await r.ask("Write NOTES.md");
    await rec.waitForTimeout(1600);
    await rec.getByRole("button", { name: "Allow", exact: true }).click();
    await r.idle();
    await rec.waitForTimeout(2600);
    await context.close();
    const video = readdirSync(videoDir).find((f) => f.endsWith(".webm"));
    if (!video) throw new Error("No video was recorded.");
    const src = join(videoDir, video);
    const palette = join(videoDir, "palette.png");
    const filters = "fps=12,scale=1100:-1:flags=lanczos";
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", src, "-vf", `${filters},palettegen=stats_mode=diff`, palette]);
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", src, "-i", palette, "-lavfi", `${filters}[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle`, `${out}/tour.gif`]);
    console.log("saved docs/media/tour.gif");
  } finally {
    rmSync(videoDir, { recursive: true, force: true });
  }

  console.log(JSON.stringify({ problems }, null, 2));
} finally {
  await browser.close();
}
