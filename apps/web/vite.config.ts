import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The page talks to the server through this proxy in dev, so it is same-origin and needs no
// CORS. When APP_TOKEN is set (the dev script and app-dev set it), the proxy adds it, so the
// page needs no ?token= either.
const server = process.env.APP_SERVER_URL ?? `http://127.0.0.1:${process.env.APP_PORT ?? 8787}`;
const token = process.env.APP_TOKEN;

const proxy = { target: server, changeOrigin: false, ws: true, ...(token ? { headers: { Authorization: `Bearer ${token}` } } : {}) };

export default defineConfig({
  plugins: [react()],
  // Capability UI lives in capabilities/*/ui and imports React from there: one copy only.
  resolve: { dedupe: ["react", "react-dom"] },
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    proxy: { "/api": proxy, "/cap": proxy },
  },
});
