// Disclosed operator accounts: the file the agents write, and the split of volume between users and operator accounts.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import { Keypair } from "@solana/web3.js";
import { operatorAccountsReader, parseOperatorAccounts } from "../../src/guardian/operator-accounts.ts";
import { DAY_SECONDS, simulatedFigures } from "../../src/guardian/markets.ts";
import { Store } from "../../src/guardian/store.ts";
import type { Trade } from "../../src/sdk/api-types.ts";

const mm = Keypair.generate().publicKey.toBase58(), bot = Keypair.generate().publicKey.toBase58(), user = Keypair.generate().publicKey.toBase58();
const acc = (wallet: string, role = "activity-bot") => ({ wallet, label: "Test bot 1", role, purpose: "Opens and closes small positions." });

test("only well-formed entries are disclosed", () => {
  assert.deepEqual(parseOperatorAccounts({ accounts: [acc(mm, "market-maker")] }).map((a) => a.role), ["market-maker"]);
  assert.deepEqual(parseOperatorAccounts({ accounts: [acc("not a key"), acc(bot, "admin"), { ...acc(bot), label: "" }, acc(bot)] }).map((a) => a.wallet), [bot]);
  assert.deepEqual(parseOperatorAccounts(null), []);
  assert.deepEqual(parseOperatorAccounts({ accounts: "x" }), []);
});

test("the reader follows the file and treats a missing or broken file as no accounts", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ops-acc-")), file = path.join(dir, "agents", "operator-accounts.json"), read = operatorAccountsReader(dir);
  fs.mkdirSync(path.dirname(file));
  assert.deepEqual(read(), []);
  fs.writeFileSync(file, JSON.stringify({ version: 1, accounts: [acc(bot)] }));
  assert.equal(read().length, 1);
  fs.writeFileSync(file, "{ broken");
  fs.utimesSync(file, new Date(), new Date(Date.now() + 5_000));
  assert.deepEqual(read(), []);
  fs.rmSync(dir, { recursive: true });
});

test("simulated volume counts only fills between two operator accounts", () => {
  const now = 1_800_000_000, s = new Store(":memory:");
  let n = 0;
  const fill = (taker: string, maker: string, qty: bigint, time = now - 60) => s.addTrade({ id: `t${n}:0`, signature: `t${n++}`, slot: n, blockTime: time, qty: qty.toString(), price: "2000000",
    taker: { owner: taker, portfolio: taker }, maker: { owner: maker, portfolio: maker } } as unknown as Trade);
  fill(bot, mm, 10_000_000n);           // simulated: 20 USDC (E6 units, as volume24hUsdc)
  fill(user, mm, 5_000_000n);           // a user with the operator's liquidity: users' activity
  fill(user, bot, 1_000_000n);          // a user against a bot: users' activity
  fill(bot, mm, 50_000_000n, now - DAY_SECONDS - 1); // outside the window
  assert.deepEqual(simulatedFigures(s, now, new Set([mm, bot]), true), { volumeUsdc: "20000000", trades: 1 });
  assert.equal(simulatedFigures(s, now, new Set([mm, bot]), false), null, "no split when the total is not known");
  assert.deepEqual(simulatedFigures(s, now, new Set(), true), { volumeUsdc: "0", trades: 0 });
});
