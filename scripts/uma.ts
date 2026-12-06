// What anybody can do on the EVM side, from the command line. Needs EVM_RPC_URL, EVM_PRIVATE_KEY, TRANSFER_FEE_ORACLE.
//   pnpm uma assert <market address> <fee in whole USD> "<player>" "<evidence: address of the official disclosure>"
//   pnpm uma dispute <assertion id>     dispute on UMA with an equal bond
//   pnpm uma settle <assertion id>      settle on UMA, when the challenge period is over or the vote is in
//   pnpm uma publish <assertion id>     publish a verified fee as a Wormhole message
//   pnpm uma status <assertion id>
//   pnpm uma mint                       test tokens for ten bonds (the Sepolia test token mints for anybody)
import { PublicKey } from "@solana/web3.js";
import { ORACLE } from "../src/config.ts";
import { EvmOracle } from "../src/oracle/evm.ts";

if (!ORACLE.evmRpc || !ORACLE.evmPrivateKey || !ORACLE.transferFeeOracle) throw new Error("set EVM_RPC_URL, EVM_PRIVATE_KEY and TRANSFER_FEE_ORACLE");
const evm = new EvmOracle(ORACLE.evmRpc, ORACLE.transferFeeOracle, ORACLE.evmPrivateKey), [cmd, ...a] = process.argv.slice(2);
const show = async (id: string) => {
  const s = await evm.assertion(id);
  if (!s) { console.log("unknown assertion"); return; }
  const now = Math.floor(Date.now() / 1000);
  console.log({ ...s, market: new PublicKey(s.market).toBase58(), challenge: s.resolved ? "over" : s.disputed ? "disputed; waits for UMA's vote" : s.expiresAt > now ? `${s.expiresAt - now} s left` : "over; can be settled" });
};
if (cmd === "assert" && a.length === 4) {
  const e = await evm.assert(new PublicKey(a[0]), BigInt(a[1]), a[2], a[3]);
  console.log(`asserted in transaction ${e.txHash}\nassertion id ${e.assertionId}`);
  await show(e.assertionId);
} else if (cmd === "dispute" && a.length === 1) { console.log(`disputed in transaction ${await evm.dispute(a[0])}`); await show(a[0]); }
else if (cmd === "settle" && a.length === 1) { console.log((await evm.settle(a[0])) ? "settled" : "UMA does not allow a settlement yet"); await show(a[0]); }
else if (cmd === "publish" && a.length === 1) console.log(`published; Wormhole sequence ${await evm.publish(a[0])}`);
else if (cmd === "status" && a.length === 1) await show(a[0]);
else if (cmd === "mint" && a.length === 0) { const { token, bond } = await evm.info(); await (await token.mint(evm.wallet.address, 10n * bond)).wait(); console.log(`minted ${10n * bond} units of the bond token to ${evm.wallet.address}`); }
else { console.log("usage: pnpm uma assert <market> <fee USD> <player> <evidence> | dispute|settle|publish|status <assertion id> | mint"); process.exit(1); }
