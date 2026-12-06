// The agents this process runs, and the disclosure entries that name their wallets.
import type { Keypair } from "@solana/web3.js";
import type { OperatorAccount } from "../../src/sdk/api-types.ts";
import { BOT_BOUNDS, BOT_DEFAULTS, MAKER_BOUNDS, MAKER_DEFAULTS, type BotConfig, type MakerConfig } from "./config.ts";
import { decideMaker, initialMakerMemory, type MakerMemory } from "./market-maker/agent.ts";
import { decideBot, initialBotMemory, type BotMemory } from "./activity/agent.ts";
import { initialMemory } from "./state.ts";
import type { AgentDef } from "./supervisor.ts";

export const MAKER_PURPOSE = "Rests test buy and sell orders around the market's own mark so that traders find a price; it holds test USDC only and has no special rights.";
export const BOT_PURPOSE = "Opens and closes small test positions against resting orders at random times so that the market shows trading; it holds test USDC only and has no special rights.";

export function roster(keys: { maker: Keypair; bots: [Keypair, Keypair] }): AgentDef<any, any>[] {
  const maker: AgentDef<MakerConfig, MakerMemory> = {
    id: "market-maker", kind: "market-maker", label: "Test maker", purpose: MAKER_PURPOSE, keypair: keys.maker,
    defaults: MAKER_DEFAULTS, bounds: MAKER_BOUNDS, decide: decideMaker, initialMemory: () => initialMemory(initialMakerMemory()),
  };
  const bot = (n: 1 | 2, keypair: Keypair): AgentDef<BotConfig, BotMemory> => ({
    id: `activity-${n}`, kind: "activity-bot", label: `Test bot ${n}`, purpose: BOT_PURPOSE, keypair,
    defaults: BOT_DEFAULTS, bounds: BOT_BOUNDS, decide: (s, c, m) => decideBot(s, c, m), initialMemory: () => initialMemory(initialBotMemory(), "paused"),
  });
  return [maker, bot(1, keys.bots[0]), bot(2, keys.bots[1])];
}

export const operatorAccounts = (defs: Pick<AgentDef, "keypair" | "label" | "kind" | "purpose">[]): OperatorAccount[] =>
  defs.map((d) => ({ wallet: d.keypair.publicKey.toBase58(), label: d.label, role: d.kind, purpose: d.purpose }));
