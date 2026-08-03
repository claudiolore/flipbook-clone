// defineConfig comes from "vitest/config", not from "vite": that is what types
// the `test` block below. Imported from "vite", TypeScript rejects it.
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // in development the client sits on 5173 and the API on 3000
    proxy: { "/api": "http://localhost:3000" },
  },
  build: { outDir: "dist", emptyOutDir: true },
  test: {
    environment: "jsdom",
    setupFiles: ["./vitest.setup.ts"],
    // the lib/ and server tests run under node:test, not Vitest
    include: ["src/**/*.test.{ts,tsx}"],
  },
});
