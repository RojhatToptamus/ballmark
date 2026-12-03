// The browser globals (browser-globals.d.ts) take Buffer's type from the `buffer` package, and skipLibCheck hides an
// unresolved import inside a .d.ts file. This checked file fails at its source when `buffer` is not installed.
import type { Buffer as BufferClass } from "buffer";
export type BrowserBuffer = BufferClass;
