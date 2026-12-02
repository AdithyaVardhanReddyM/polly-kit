// Stand-in for apps/server: same env and ready-line contract, one page.
// Reads APP_TOKEN and APP_PORT (0 = free port), prints `APP_SERVER_READY port=<n>`.
import { createServer } from "node:http";

const token = process.env.APP_TOKEN ?? "";
const wanted = Number(process.env.APP_PORT ?? "0");

const page = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Stand-in server</title>
<style>
  body { font: 15px/1.5 -apple-system, system-ui, sans-serif; margin: 48px; color: #1f2328; background: #fafafa; }
  h1 { font-size: 20px; font-weight: 600; }
  button { font: inherit; padding: 6px 12px; }
  #log { margin-top: 16px; color: #57606a; }
</style></head>
<body>
  <h1>Stand-in server page</h1>
  <p>The desktop shell started this server, waited for its ready line and loaded this page with the token.</p>
  <button id="pick">Pick a file</button>
  <div id="log"></div>
  <script>
    const log = (t) => { document.getElementById("log").textContent = t; };
    const tauri = window.__TAURI__;
    if (tauri) {
      tauri.event.listen("app:push-to-talk", (e) => log("Hotkey: " + e.payload.state));
      document.getElementById("pick").onclick = async () => {
        const path = await tauri.dialog.open({ multiple: false, directory: false });
        log(path ? "Picked: " + path : "No file picked");
      };
    } else {
      log("Not inside the desktop shell.");
    }
  </script>
</body></html>`;

const server = createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  if (url.pathname === "/api/health") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end('{"ok":true}');
    return;
  }
  const given = url.searchParams.get("token") ?? (req.headers.authorization ?? "").replace(/^Bearer /, "");
  if (!token || given !== token) {
    res.writeHead(401, { "content-type": "text/plain" });
    res.end("Wrong or missing token");
    return;
  }
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(page);
});

server.listen(wanted, "127.0.0.1", () => {
  const { port } = server.address();
  console.log(`APP_SERVER_READY port=${port}`);
});

for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => server.close(() => process.exit(0)));
