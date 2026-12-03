/// <reference types="vite/client" />

declare global {
  interface ImportMetaEnv {
    /** Base URL of the guardian HTTP API for production builds. Default: /api (same origin). */
    readonly VITE_API_URL?: string;
  }

  // Installed by src/polyfills.ts.
  var Buffer: typeof import("buffer").Buffer;
}

export {};
