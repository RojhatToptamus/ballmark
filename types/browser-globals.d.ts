// Globals of the browser build of src/sdk: the web app installs the `buffer` package as globalThis.Buffer before it
// loads the SDK (web3.js 1.x and the account parsers need it). Nothing else from Node is available.
import type { Buffer as BufferClass } from "buffer";

// buffer@6 types its BigInt methods with number arguments and BigInt results, and subarray as Uint8Array; at run
// time they take and return bigint and Buffer, as in Node.
declare module "buffer" {
  interface Buffer {
    readBigUInt64LE(offset?: number): bigint;
    readBigInt64LE(offset?: number): bigint;
    writeBigUInt64LE(value: bigint, offset?: number): number;
    writeBigInt64LE(value: bigint, offset?: number): number;
    subarray(start?: number, end?: number): Buffer;
  }
}

declare global {
  var Buffer: typeof BufferClass;
  type Buffer = BufferClass;
}
export {};
