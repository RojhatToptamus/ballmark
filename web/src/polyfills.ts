// web3.js 1.x and the Percolator instruction builders use Node's Buffer. main.tsx imports this module before
// everything else, so the global exists before any of them is evaluated.
import { Buffer } from "buffer";

globalThis.Buffer ??= Buffer;
