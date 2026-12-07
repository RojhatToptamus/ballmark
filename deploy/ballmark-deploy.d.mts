// Types of the parts of ballmark-deploy.mjs that tests/unit/deploy.test.ts uses.
export declare const EXIT: { OK: 0; FAIL: 1; ROLLBACK_FAILED: 2; ROLLED_BACK: 20; BUSY: 75; DEFERRED: 76 };
export declare const ID_RE: RegExp;
export declare class Failure extends Error { code: number; constructor(message: string, code?: number); }
export interface Check { name: string; ok: boolean; critical: boolean; detail: string }
export declare function releaseIdOf(fileName: string): string | null;
export declare function parseArgs(argv: string[]): { positional: string[]; force: boolean; waitMinutes?: number; reason?: string; remote?: string; expectSha?: string; expectRelease?: string };
export declare function pruneList(entries: string[], keep: number, protect: Set<string>): string[];
export declare function mmOrders(book: { orders: { owner: string; side: "bid" | "ask" }[] } | null, owner: string): { bids: number; asks: number };
export declare function mmShouldQuote(state: { phase: string; activeClaimId: string | null; oracleAgeSlots: number } | null, cfg: { maxOracleAgeSlots: number }): boolean;
export declare function failedCritical(checks: Check[]): Check[];
export declare function main(argv: string[]): Promise<number>;
export declare function parseServices(list: unknown[], where?: string): { unit: string; health: string | null }[];
export declare function crashLooping(startRestarts: number, nowRestarts: number, limit?: number): boolean;
export declare function describeAnswer(j: unknown): string;
export declare function runChecks(cfg: Record<string, unknown>, opts?: { remote?: string | null; expect?: { sha?: string; release?: string }; mmBaseline?: boolean | null }): Check[];
export declare const DEFAULTS: Record<string, unknown>;
