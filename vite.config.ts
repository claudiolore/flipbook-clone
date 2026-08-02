// defineConfig viene da "vitest/config", non da "vite": è quello che tipizza
// il blocco `test` qui sotto. Con l'import da "vite" TypeScript lo rifiuta.
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // in sviluppo il client sta su 5173 e le API su 3000
    proxy: { "/api": "http://localhost:3000" },
  },
  build: { outDir: "dist", emptyOutDir: true },
  test: {
    environment: "jsdom",
    setupFiles: ["./vitest.setup.ts"],
    // i test di lib/ e server girano con node:test, non con Vitest
    include: ["src/**/*.test.{ts,tsx}"],
  },
});
