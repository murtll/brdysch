import { defineConfig } from "vitest/config";
import { fileURLToPath, URL } from "node:url";

export default defineConfig({
  resolve: {
    alias: {
      "@shared": fileURLToPath(new URL("./shared", import.meta.url)),
      "@": fileURLToPath(new URL("./client", import.meta.url)),
    },
  },
  test: {
    globals: true,
    environment: "node",
    include: ["shared/**/*.test.ts", "server/**/*.test.ts", "client/**/*.test.ts"],
    // Each DB test file rewrites process.env.DATABASE_URL to its own schema before a dynamic import;
    // isolation keeps those module-level pools (and env) from leaking between files in one worker.
    isolate: true,
  },
});
