// The last step of the relay: a signed Wormhole message with a verified transfer fee goes to the market's feed.
// Anybody can do this. The feed checks the message; the sender only pays the fees.
import type { Chain } from "../chain.ts";
import type { OracleSetup } from "../deployment.ts";
import { TxFailure } from "../sdk/errors.ts";
import { decodeFeePayload, parseFeed, publishFee } from "./programs.ts";
import { parseVaa, postVaa } from "./wormhole.ts";

const NOT_NEWER = 803;
/** "superseded": the feed already holds a newer verified fee, so this one will never apply. */
export async function deliverFee(chain: Chain, o: OracleSetup, vaa: Buffer): Promise<"applied" | "superseded"> {
  const posted = await postVaa(chain, o.wormhole, vaa);
  try { await chain.send("FixingFeed: Publish (verified transfer fee)", [publishFee(o, posted)]); return "applied"; }
  catch (e) {
    if (!(e instanceof TxFailure) || e.code !== NOT_NEWER) throw e;
    // somebody else delivered this message first, or a newer fee is in force
    const feed = parseFeed(await chain.data(o.feed));
    return feed.assertionId === decodeFeePayload(parseVaa(vaa).payload).assertionId ? "applied" : "superseded";
  }
}
