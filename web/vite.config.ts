/// <reference types="vitest/config" />
import path from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

const here = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig(({ mode }) => {
  // GUARDIAN_URL: where the dev server forwards /api (the guardian HTTP API). Set it in web/.env.local.
  const guardian = loadEnv(mode, here, "").GUARDIAN_URL || "http://127.0.0.1:8787";
  const proxy = { "/api": { target: guardian, changeOrigin: true, rewrite: (p: string) => p.replace(/^\/api/, "") } };
  return {
    plugins: [react()],
    resolve: {
      alias: [{ find: /^@ballmark\/sdk(?=\/|$)/, replacement: path.resolve(here, "../src/sdk") }],
      dedupe: ["@solana/web3.js", "buffer"],
    },
    server: { port: 5173, strictPort: true, fs: { allow: [path.resolve(here, "..")] }, proxy },
    preview: { port: 5173, strictPort: true, proxy },
    test: { include: ["src/**/*.test.ts"] },
  };
});
