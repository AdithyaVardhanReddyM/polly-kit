import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

// The page talks to the server through this proxy in dev, so it is same-origin and needs no
// CORS. The proxy adds no credentials: a request through it is only as trusted as the token it
// carries. When APP_TOKEN is set (the dev script and app-dev set it), the dev page gets it in a
// <meta name="app-token"> tag and sends it itself (api.ts), so it needs no ?token= either.
const server = process.env.APP_SERVER_URL ?? `http://127.0.0.1:${process.env.APP_PORT ?? 8787}`;
const token = process.env.APP_TOKEN;

const proxy = { target: server, changeOrigin: false, ws: true };

/** Dev server only: the token goes into the page, never into a build. */
const devToken = (): Plugin => ({
  name: "app-dev-token",
  apply: "serve",
  transformIndexHtml: () => (token ? [{ tag: "meta", attrs: { name: "app-token", content: token }, injectTo: "head" }] : []),
});

export default defineConfig({
  plugins: [react(), devToken()],
  // Capability UI lives in capabilities/*/ui and imports React from there: one copy only.
  resolve: { dedupe: ["react", "react-dom"] },
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    proxy: { "/api": proxy, "/cap": proxy },
  },
});
