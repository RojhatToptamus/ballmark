/// <reference types="vite/client" />

declare global {
  interface ImportMetaEnv {
    /** Base URL of the guardian HTTP API for production builds. Default: /api (same origin). */
    readonly VITE_API_URL?: string;
  }

  // Buffer (installed by src/polyfills.ts) is declared in ../types/browser-globals.d.ts, shared with the SDK check.
}

export {};
