/// <reference types="vitest/config" />
import path from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

const here = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig(({ mode }) => {
  // GUARDIAN_URL: where the dev server forwards /api (the guardian HTTP API). WEB_PORT: the dev and preview server
  // port. Set them in web/.env.local or the environment.
  const env = { ...loadEnv(mode, here, ""), ...process.env };
  const guardian = env.GUARDIAN_URL || "http://127.0.0.1:8787";
  const port = Number(env.WEB_PORT || 5173);
  const proxy = { "/api": { target: guardian, changeOrigin: true, rewrite: (p: string) => p.replace(/^\/api/, "") } };
  return {
    plugins: [react()],
    resolve: {
      alias: [{ find: /^@ballmark\/sdk(?=\/|$)/, replacement: path.resolve(here, "../src/sdk") }],
      dedupe: ["@solana/web3.js", "buffer"],
    },
    server: {
      port,
      strictPort: true,
      // Serve only what the app needs: the app, the shared SDK and types, and dependencies. The repository root holds
      // the admin keypair (.keys/) and deployment records with the oracle secret (data/), so they are denied too.
      fs: {
        allow: [here, path.resolve(here, "../src"), path.resolve(here, "../types"), path.resolve(here, "../node_modules")],
        deny: [".env", ".env.*", "*.{crt,pem}", "**/.git/**", "**/.keys/**", "**/data/**", "**/results/**", "**/*keypair*.json"],
      },
      proxy,
    },
    preview: { port, strictPort: true, proxy },
    build: {
      rolldownOptions: {
        output: {
          // Libraries change less often than the app: separate chunks stay cached across app releases.
          codeSplitting: {
            groups: [
              { name: "react", test: /[\\/]node_modules[\\/](react|react-dom|scheduler|react-router)[\\/]/, priority: 2 },
              { name: "solana", test: /[\\/]node_modules[\\/](@solana|@solana-mobile|@wallet-standard|@noble|bn\.js|borsh|bs58|base-x|superstruct|rpc-websockets|jayson|buffer|eventemitter3)[\\/]/, priority: 1 },
            ],
          },
        },
      },
    },
    test: { include: ["src/**/*.test.ts"] },
  };
});
