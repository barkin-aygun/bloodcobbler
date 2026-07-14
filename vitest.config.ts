import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["app/**/*.test.ts", "scripts/**/*.test.ts"],
    environment: "node",
  },
  resolve: {
    alias: {
      // Match the tsconfig `~/*` → app/* path alias so tests can import `~/...`.
      "~": fileURLToPath(new URL("./app", import.meta.url)),
    },
  },
});
