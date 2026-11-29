import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
import { defineConfig } from "vite";

// The API has no path prefix, so the dev server forwards each of its routes. Same origin keeps the session cookie simple.
// "^/admin/" is a pattern so /admin.html (the admin console in dev) stays with Vite while the admin API goes through.
const API_ROUTES = ["/auth", "/workflows", "/runs", "/secrets", "/tokens", "/settings", "/ai", "/hooks", "/forms", "/approvals", "/mcp", "/step-schemas", "/templates", "/deliveries", "/workspace", "/my", "/bookings", "/payments", "/pay", "/events", "/usage", "/home", "/inbox", "/conversations", "/knowledge", "/resources", "/onboarding", "/support", "/brand", "/triggers", "/privacy", "/health", "/public", "^/admin/"];
const target = process.env.API_URL ?? "http://localhost:3000";
const here = import.meta.dirname;

const targetOrigin = new URL(target).origin;
const proxyEntry = {
  target,
  changeOrigin: true,
  configure: (proxy: { on: (ev: string, cb: (proxyReq: { setHeader: (k: string, v: string) => void }, req: { headers: Record<string, string | string[] | undefined> }) => void) => void }) => {
    proxy.on("proxyReq", (proxyReq, req) => {
      if (req.headers.origin) proxyReq.setHeader("origin", targetOrigin);
    });
  },
};

export default defineConfig(({ mode }) =>
  // `vite build --mode site` builds only the public demo, with relative paths, into the landing site (decision 0037).
  mode === "site"
    ? { plugins: [react()], root: resolve(here, "demo"), base: "./", publicDir: resolve(here, "public"), build: { outDir: resolve(here, "../../site/demo"), emptyOutDir: true } }
    : {
        plugins: [react()],
        server: { port: 5173, proxy: Object.fromEntries(API_ROUTES.map((r) => [r, proxyEntry])) },
        // The demo is a second page so the API serves it at /demo/ for Playwright. admin.html is the admin console, which
        // the API serves only at /admin, to platform admins (decision 0152).
        build: { rolldownOptions: { input: { main: resolve(here, "index.html"), demo: resolve(here, "demo/index.html"), admin: resolve(here, "admin.html") } } },
      },
);
