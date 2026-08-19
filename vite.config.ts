import { fileURLToPath } from "node:url";
import { reactRouter } from "@react-router/dev/vite";
import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import tsconfigPaths from "vite-tsconfig-paths";

export default defineConfig({
  plugins: [
    cloudflare({ viteEnvironment: { name: "ssr" } }),
    tailwindcss(),
    reactRouter(),
    tsconfigPaths(),
  ],
  server: {
    // IPv4 loopback explicitly: "localhost" resolves to ::1 first here, and a
    // server bound only to [::1] is unreachable from anything that dials
    // 127.0.0.1 — `tailscale serve` among them, which 502s on it.
    host: "127.0.0.1",
    // Dev only. Vite rejects requests whose Host header it does not recognise
    // (DNS-rebinding protection), which includes this machine's MagicDNS name —
    // so `tailscale serve` would 403 every request without this. The suffix
    // covers any tailnet host; the dev server still binds to localhost only, so
    // nothing is reachable except through Tailscale.
    allowedHosts: [".ts.net"],
  },
  resolve: {
    alias: {
      // Explicit `~/*` → app/* so alias resolution never depends on which
      // tsconfig vite-tsconfig-paths happens to load (we use two project files).
      "~": fileURLToPath(new URL("./app", import.meta.url)),
    },
  },
});
