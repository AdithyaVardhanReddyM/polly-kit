import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The page talks to the server through this proxy in dev, so it is same-origin and needs no
// CORS. When APP_TOKEN is set (the dev script and app-dev set it), the proxy adds it, so the
// page needs no ?token= either.
const server = process.env.APP_SERVER_URL ?? `http://127.0.0.1:${process.env.APP_PORT ?? 8787}`;
const token = process.env.APP_TOKEN;

export default defineConfig({
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": {
        target: server,
        changeOrigin: false,
        ...(token ? { headers: { Authorization: `Bearer ${token}` } } : {}),
      },
    },
  },
});
