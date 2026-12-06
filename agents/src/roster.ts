// The agents of each market, and the disclosure entries that name their wallets.
import type { Keypair } from "@solana/web3.js";
import type { OperatorAccount } from "../../src/sdk/api-types.ts";
import { BOT_BOUNDS, BOT_DEFAULTS, MAKER_A_DEFAULTS, MAKER_B_DEFAULTS, MAKER_BOUNDS, MAKER_DEFAULTS, type BotConfig, type MakerConfig } from "./config.ts";
import { decideMaker, initialMakerMemory, type MakerMemory } from "./market-maker/agent.ts";
import { decideBot, initialBotMemory, type BotMemory } from "./activity/agent.ts";
import { initialMemory } from "./state.ts";
import type { AgentDef } from "./supervisor.ts";

export const MAKER_PURPOSE = "Rests test buy and sell orders around the market's own mark so that traders find a price; it holds test USDC only and has no special rights.";
export const BOT_PURPOSE = "Opens and closes small test positions against resting orders at random times so that the market shows trading; it holds test USDC only and has no special rights.";

const maker = (id: string, label: string, keypair: Keypair, defaults: MakerConfig): AgentDef<MakerConfig, MakerMemory> => ({
  id, kind: "market-maker", label, purpose: MAKER_PURPOSE, keypair,
  defaults, bounds: MAKER_BOUNDS, decide: decideMaker, initialMemory: () => initialMemory(initialMakerMemory()),
});
const bot = (id: string, label: string, keypair: Keypair): AgentDef<BotConfig, BotMemory> => ({
  id, kind: "activity-bot", label, purpose: BOT_PURPOSE, keypair,
  defaults: BOT_DEFAULTS, bounds: BOT_BOUNDS, decide: (s, c, m) => decideBot(s, c, m), initialMemory: () => initialMemory(initialBotMemory(), "paused"),
});

/** The agents of the market created before market slugs existed: one maker and two bots, with their existing ids. */
export function roster(keys: { maker: Keypair; bots: [Keypair, Keypair] }): AgentDef<any, any>[] {
  return [maker("market-maker", "Test maker", keys.maker, MAKER_DEFAULTS), bot("activity-1", "Test bot 1", keys.bots[0]), bot("activity-2", "Test bot 2", keys.bots[1])];
}

/** The agents of any other market: two makers with interleaved levels and two bots, ids prefixed with the market's slug. */
export function marketRoster(slug: string, key: (id: string) => Keypair): AgentDef<any, any>[] {
  const id = (x: string) => `${slug}-${x}`;
  return [maker(id("maker-a"), "Test maker A", key(id("maker-a")), MAKER_A_DEFAULTS), maker(id("maker-b"), "Test maker B", key(id("maker-b")), MAKER_B_DEFAULTS),
    bot(id("bot-1"), "Test bot 1", key(id("bot-1"))), bot(id("bot-2"), "Test bot 2", key(id("bot-2")))];
}

export const operatorAccounts = (defs: Pick<AgentDef, "keypair" | "label" | "kind" | "purpose">[]): OperatorAccount[] =>
  defs.map((d) => ({ wallet: d.keypair.publicKey.toBase58(), label: d.label, role: d.kind, purpose: d.purpose }));
