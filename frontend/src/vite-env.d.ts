/// <reference types="vite/client" />

/*
  Enables Vite's `?url` asset imports (used to locate the pdf.js worker) and the
  typed `import.meta.env` used for VITE_API_BASE.
*/

/** Injected by vite.config.ts from package.json. */
declare const __APP_VERSION__: string
