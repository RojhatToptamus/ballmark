// Guardian service (hackathon prototype). The mark is computed on-chain: the market's oracle authority is the
// EwmaOracle program, which follows the trade premium, or walks to the price in the market's feed while that is fresh
// (docs/ORACLE.md). The guardian holds no oracle key. It holds the market admin key and runs:
//   1. crank            — sends the oracle's permissionless update: often while there is premium, a heartbeat otherwise
//   2. keeper           — refreshes positions and liquidates (mode 0) when the core allows it
//   3. OI cap           — maxOi (units) = nominal cap / mark
//   4. transfer fixing  — when the feed holds a verified transfer fee: closes the market to new positions, cranks the
//                         walk with the keeper after every step, ends the fixing, restores the cap
//   5. relay            — submits proposals to UMA, settles, publishes, brings the signed message to Solana
//                         (transfer-oracle.ts). No authority: UMA and the Wormhole guardians decide the content
//   6. opening          — uniform-price auction over resting orders; the admin sets the price in the feed of the
//                         closed, empty market
//   7. deficit exit     — wind-down, force-close, reopen closed (maxOi = 1); trading resumes only with a new opening
//   7b. retirement      — the operator retires a test market: closed to new positions (maxOi = 1) for good; holders
//                         close and withdraw as usual, and the crank and the keeper keep running
//   8. indexer          — keeps this market's on-chain history in the store (indexer.ts)
// Everything financial happens in on-chain instructions; this service only decides which ones to send.
// With the admin key it can close the market, set the opening price of an empty market and, through the core's
// UpdateMarketAuth, replace the oracle authority (see README, "Trust assumptions").
import fs from "fs";
import { errorText, redactUrls } from "../redact.ts";
import path from "path";
import { Connection, Keypair, PublicKey, type TransactionInstruction } from "@solana/web3.js";
import { Chain, guardianFailover } from "../chain.ts";
import { failoverConnection, type RpcFailover } from "../sdk/rpc.ts";
import { Client, type UserView } from "../client.ts";
import { Deployment, type OracleSetup } from "../deployment.ts";
import * as O from "../oracle/programs.ts";
import * as L from "../percolator/index.ts";
import { CLUSTER, E6, GUARDIAN } from "../config.ts";
import type { AuctionState, MarketEvent, MarketPhase, MarketState, OracleUpdateKind } from "../sdk/api-types.ts";
import { portfolioFilters } from "../sdk/accounts.ts";
import { TxFailure } from "../sdk/errors.ts";
import { priceBand } from "../sdk/math.ts";
import { simulate } from "../sdk/transactions.ts";
import type { TransferClaim, TransferOracle } from "./transfer-oracle.ts";
import { clearAuction, Clearing } from "./auction.ts";
import { atMarkProblem } from "./opening-rules.ts";
import { RequestError } from "./request-error.ts";
import { acquireLock } from "./lock.ts";
import { inGroups } from "./batch.ts";
import { Store, type LiquidationDetails } from "./store.ts";
import { Indexer } from "./indexer.ts";
import { eventMessage, price, quantity, type EventBody } from "./events.ts";

/** `opening`: an opening in progress, while the mark is carried to the clearing price (dust positions existed).
 *  `afterReset`: a deficit reset reopened the market closed (maxOi = 1); it waits for a new opening auction. */
interface State {
  opened: boolean; openingPrice?: string;
  opening?: { price: string; matchedQty: string; fromMark: string; startedSlot: string; steps: number };
  deficitReset?: { startedSlot: string; windDown?: boolean };
  /** The operator retired this test market (retire()): it stays closed to new positions. Nobody's position is closed by
   *  it: holders close and withdraw as usual. */
  retired?: boolean;
  /** A fixing this guardian is carrying out: the feed's price and assertion when it started. */
  fixing?: { price: string; assertionId: string | null; fromMark: string; startedSlot: string; steps: number; closed: boolean };
  afterReset?: boolean;
}
type OpenLeg = { pubkey: PublicKey; p: L.Portfolio; leg: L.Leg };

/** A state file of the older per-cluster format names no market. Its events and deficit-reset progress move into this
 *  market's store only when it was last written after the market was created (`writtenAfter`, ms); whether the market
 *  is open is never taken from it. Returns the adopted part, or null. */
export function adoptLegacyState(dataDir: string, store: Store, writtenAfter: number): Pick<State, "openingPrice" | "deficitReset"> | null {
  const file = path.join(dataDir, `guardian-state.${CLUSTER}.json`);
  if (!fs.existsSync(file)) return null;
  if (fs.statSync(file).mtimeMs < writtenAfter) {
    console.log(`[guardian] ${file} (older per-cluster format) was last written before this market was created; it is left as it is`);
    return null;
  }
  const old = JSON.parse(fs.readFileSync(file, "utf8")) as State & { events?: { at: string; slot: string; kind: string; detail: string; sig?: string }[] };
  store.atomic(() => (old.events ?? []).forEach((e, n) => store.addEvent({ type: "guardian", level: "info", id: `legacy:${n}`, at: e.at, slot: Number(e.slot),
    signature: e.sig?.split(" ")[0] ?? null, message: `${e.kind}: ${e.detail}` })));
  fs.renameSync(file, `${file}.migrated`);
  console.log(`[guardian] adopted ${file} (older per-cluster format) into this market's store and renamed it ${path.basename(file)}.migrated`);
  return { openingPrice: old.openingPrice, deficitReset: old.deficitReset };
}

/** What the keeper knows about its own liquidation: the position before, and the opposite side's ADL index before
 *  and after, from a simulation of the liquidation. */
function liquidationDetails(x: OpenLeg, before: UserView, pre: L.Market, post: L.Market, open: OpenLeg[]): LiquidationDetails {
  const side = before.side === "short" ? "short" : "long", opp = side === "long" ? "short" : "long";
  const pick = (m: L.Market) => (opp === "long" ? { adl: m.adlLong, oi: m.oiLong } : { adl: m.adlShort, oi: m.oiShort });
  const b = pick(pre), a = pick(post), oppSide = opp === "long" ? L.SIDE.LONG : L.SIDE.SHORT;
  return {
    portfolio: x.pubkey.toBase58(), owner: x.p.owner.toBase58(), side, qty: before.qty.toString(), markPrice: pre.markPrice.toString(),
    adl: a.adl === b.adl ? null : {
      side: opp, closedQty: (b.oi - a.oi).toString(), indexBefore: b.adl.toString(), indexAfter: a.adl.toString(),
      wallets: open.filter((y) => y.leg.side === oppSide).map((y) => ({ owner: y.p.owner.toBase58(), portfolio: y.pubkey.toBase58(),
        qtyBefore: ((y.leg.rawBasis * b.adl) / L.ADL_ONE).toString(), qtyAfter: ((y.leg.rawBasis * a.adl) / L.ADL_ONE).toString() })),
    },
  };
}

export class Guardian {
  client: Client; state: State; store: Store; indexer: Indexer;
  /** The indexer's own failover when the guardian's chain has one (null otherwise), for GET /health. */
  indexerRpc: RpcFailover | null = null;
  private lockFile: string; private seq = 0; private lastWarning = "";
  private busy = false; private timer: NodeJS.Timeout | null = null; private releaseLock: (() => void) | null = null;
  private lastIndexerError = "";
  private dataDir: string; private acc: OracleSetup;
  /** Progress of the loop, for GET /health: the last tick that completed and the last failure. */
  health: { lastTickAt: string | null; lastTickSlot: number | null; lastError: string | null } = { lastTickAt: null, lastTickSlot: null, lastError: null };
  /** Test hook: with the keeper off, losses can outgrow collateral, which is how deficit mode arises. */
  keeperEnabled = true;
  /** Test hook: no oracle update, keeper run or fixing step while paused. The indexer keeps running. */
  paused = false;
  constructor(public chain: Chain, public d: Deployment, public admin: Keypair, public oracle: TransferOracle, dataDir: string, private say: (s: string) => void = console.log) {
    if (!d.oracle) throw new Error("this market's oracle authority is a key; the guardian runs markets with the on-chain oracle only");
    this.acc = d.oracle;
    this.client = new Client(chain, d);
    const market = d.market.toBase58();
    this.lockFile = path.join(dataDir, `guardian-${market}.lock`);
    this.store = new Store(path.join(dataDir, `store.${CLUSTER}.${market}.sqlite`));
    this.store.claimStateVersion();
    this.dataDir = dataDir;
    this.state = this.store.meta<State>("guardian") ?? { opened: false };
    this.save();
    // The indexer has its own connection: the same endpoint and request spacing, but without web3.js's automatic
    // HTTP 429 retries. On a public endpoint those retries keep the getTransaction budget used up; the indexer pauses.
    // It needs transaction history, so it stays on the guardian's endpoint, also with READ_RPC_URL set.
    // With a failover on the guardian's chain, the indexer has its own, in the same order and with its own breaker: an
    // endpoint without transaction history fails its calls, and its breaker moves on.
    if (chain.failover) this.indexerRpc = guardianFailover("main", "indexer");
    const indexerConn = this.indexerRpc ? failoverConnection(chain.conn.rpcEndpoint, this.indexerRpc)
      : new Connection(chain.conn.rpcEndpoint, { commitment: "confirmed", fetch: chain.fetch, disableRetryOnRateLimit: true });
    this.indexer = new Indexer(indexerConn, this.client.cfg, this.store, GUARDIAN.indexerPollMs, { oracleProgram: d.oracle.oracleProgram });
    oracle.onChange((c, what) => void this.claimChanged(c, what).catch((e) => this.say(`[guardian] could not record a claim change: ${(e as Error).message}`)));
  }
  private save() { this.store.setMeta("guardian", this.state); }

  /** Record a market event (GET /events) at the current slot. */
  async record(body: EventBody, signature: string | null = null, text?: string) {
    const slot = Number(await this.chain.slot()), message = eventMessage(body, text);
    this.store.addEvent({ ...body, id: `g:${Date.now().toString(36)}:${(this.seq++).toString(36)}`, at: new Date().toISOString(), slot, signature, message } as MarketEvent);
    this.say(`[guardian] ${message}`);
  }
  private claimChanged = (c: TransferClaim, what?: "disputed") => what === "disputed"
    ? this.record({ type: "guardian", level: "info" }, null, `Transfer claim ${c.id} was disputed on UMA. It waits for UMA's vote; the market trades as usual.`)
    : this.record({ type: "fixing", claimId: c.id, status: c.status, feeUsd: c.feeUsd });
  private failed(e: unknown) {
    const msg = errorText(e); // no endpoint address with its key reaches the log, GET /health or GET /events
    this.health.lastError = `${new Date().toISOString()} ${msg}`;
    this.say(`[guardian] tick failed: ${msg}`);
    if (msg === this.lastWarning) return;
    this.lastWarning = msg;
    void this.record({ type: "guardian", level: "warning" }, null, `A guardian step failed and will be retried: ${msg}`).catch(() => {});
  }

  /** Start the loop and the indexer. Throws when another guardian with the same data directory runs for this market. */
  start() {
    this.releaseLock ??= acquireLock(this.lockFile);
    this.timer ??= setInterval(() => void this.tick().catch((e) => this.failed(e)), GUARDIAN.tickMs);
    // a failing poll is retried; the same message is printed again once a minute with its count, so a loop shows
    let repeats = 0, printedAt = 0;
    this.indexer.start((msg) => {
      if (msg === this.lastIndexerError && Date.now() - printedAt < 60_000) { repeats++; return; }
      const again = msg === this.lastIndexerError ? ` (${repeats + 1} times in the last minute)` : "";
      this.lastIndexerError = msg; repeats = 0; printedAt = Date.now();
      this.say(`[guardian] indexer poll failed (retried next poll)${again}: ${redactUrls(msg)}`);
    });
  }
  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.indexer.stop();
    this.releaseLock?.();
    this.releaseLock = null;
  }

  private P = () => this.d.percolator;
  private feed = async () => O.parseFeed(await this.chain.data(this.acc.feed));
  /** One oracle update: EwmaOracle's permissionless crank, which computes the next mark on-chain (toward the feed's
   *  price while the feed is fresh, else along the trade premium). `before`: instructions for the same transaction.
   *  The update is recorded with its kind when it is signed, so that the indexed mark history can tell an opening,
   *  a follower step, a heartbeat and a fixing step apart. */
  private crank(label: string, kind: OracleUpdateKind, before: TransactionInstruction[] = [], signers: Keypair[] = []): Promise<string> {
    return this.chain.send(label, [...before, O.crank(this.acc)], signers, undefined, { onSignature: (s) => this.store.setOracleKind(s, kind) });
  }
  private setMaxOi = (label: string, maxOi: bigint) => this.chain.send(label, [L.setMaxOi(this.P(), { market: this.d.market, admin: this.admin.publicKey, maxOi })], [this.admin]);
  private capFor = (mark: bigint) => (GUARDIAN.oiCapUsd * E6) / mark;

  /** Portfolios of this Dex with an open leg in our market. */
  async openPortfolios(): Promise<OpenLeg[]> {
    const out: OpenLeg[] = [];
    for (const a of await this.chain.programAccounts(this.P(), portfolioFilters(this.client.cfg))) {
      const p = L.parsePortfolio(a.data);
      const leg = L.openLegs(p).find((l) => l.market.equals(this.d.market));
      if (leg) out.push({ pubkey: a.pubkey, p, leg });
    }
    return out;
  }

  /** Settle in the order the core's payouts depend on, with native instructions only:
   *  1. refresh every stale leg whose loss since its last refresh (`entryK` above its side's K index) is larger than
   *     its unpaid profit (`posPnl`), so that the losses reach the market's pool. The core first burns unpaid profit
   *     with a loss and pays out the rest, so a smaller loss adds nothing to the pool and waits for step 3;
   *  2. liquidate every position below its maintenance margin (mode 0), so that a bankruptcy puts the market into
   *     deficit mode before any profit is released;
   *  3. refresh the other stale legs, which releases profit from the pool. In deficit mode the core holds the profit
   *     back until every position is closed, then pays pro rata. Only UpdateOracle moves a K index, so a loss shows up
   *     here only for a leg that opened during the run;
   *  4. liquidate again, for positions that the third pass left below their margin.
   *  The sign comes from the core's K indices, not from the last mark move, so a leg that stayed stale over several
   *  moves is sorted by its net result. A leg counts as stale when its `entryK` differs from its side's K index, also
   *  when it was refreshed in the slot of the last UpdateOracle but before it. RefreshLeg fails only for a bankrupt leg (107); such a leg is liquidated
   *  instead. RefreshLeg is permissionless, so this order binds only the keeper's own sends. */
  async keeper(force = false) {
    if (!this.keeperEnabled) return;
    const refreshed = new Set<string>(), unrefreshable = new Set<string>();
    const refresh = async (xs: OpenLeg[], label: string) => {
      const r = await this.refreshLegs(xs.map((x) => x.pubkey), label);
      r.refreshed.forEach((k) => refreshed.add(k)); r.failed.forEach((k) => unrefreshable.add(k));
    };
    // stale legs not yet tried in this run; `loss`: the next refresh adds money to the pool (as settleFirewallLoss)
    const staleLegs = async () => {
      const mk = await this.client.market();
      const k = (x: OpenLeg) => (x.leg.side === L.SIDE.LONG ? mk.kLong : mk.kShort);
      const loss = (x: OpenLeg) => x.leg.entryK > k(x) && (x.leg.rawBasis * (x.leg.entryK - k(x)) + L.POS_SCALE - 1n) / L.POS_SCALE > x.leg.posPnl;
      const tried = (x: OpenLeg) => refreshed.has(x.pubkey.toBase58()) || unrefreshable.has(x.pubkey.toBase58());
      const xs = (await this.openPortfolios()).filter((x) => !tried(x) && (force || x.leg.entryK !== k(x) || x.leg.lastRefreshSlot < mk.lastOracleSlot));
      return { losses: xs.filter(loss), others: xs.filter((x) => !loss(x)) };
    };
    await refresh((await staleLegs()).losses, "keeper: RefreshLeg (loss)");
    await this.liquidateBelowMargin(unrefreshable);
    const rest = await staleLegs();
    await refresh(rest.losses, "keeper: RefreshLeg (loss)");
    await refresh(rest.others, "keeper: RefreshLeg (gain)");
    await this.liquidateBelowMargin(unrefreshable);
  }

  /** RefreshLeg for each portfolio, up to GUARDIAN.refreshBatch per transaction. A transaction fails as a whole, and
   *  preflight rejects it before it costs a fee; then its group is sent again one by one, so that a failing account
   *  (107: already under its margin) does not block the others. Returns the portfolios refreshed and those that failed. */
  async refreshLegs(portfolios: PublicKey[], label: string): Promise<{ refreshed: Set<string>; failed: Set<string> }> {
    const ix = (p: PublicKey) => this.client.refreshIx(p);
    const r = await inGroups(portfolios, GUARDIAN.refreshBatch,
      (group) => this.chain.send(group.length > 1 ? `${label} ×${group.length}` : label, group.map(ix)).then(() => {}),
      (e) => e instanceof TxFailure);
    return { refreshed: new Set(r.done.map((p) => p.toBase58())), failed: new Set(r.failed.map((p) => p.toBase58())) };
  }

  /** Liquidate (mode 0) every position that is below its maintenance margin or could not be refreshed, as far as the
   *  core allows it in a simulation first. */
  private async liquidateBelowMargin(unrefreshable: Set<string>) {
    const open = await this.openPortfolios();
    for (const x of open) {
      if (!unrefreshable.has(x.pubkey.toBase58()) && x.p.capital + x.p.totalLockedMm >= x.p.totalMm) continue; // above maintenance margin
      const ix = L.liquidate(this.P(), this.client.cfg, { market: this.d.market, portfolio: x.pubkey, liquidatorToken: this.d.keeperToken, mode: 0 });
      const [pre, sim] = await Promise.all([this.client.market(), simulate(this.chain.conn, this.admin.publicKey, [ix], { accounts: [this.d.market], core: this.P() })]);
      if (sim.failure || !sim.accounts[0]) continue; // e.g. 116: the core does not see it below its maintenance margin
      const before = await this.client.view(x.pubkey);
      const ev = sim.events.find((e) => e.type === "liquidate");
      const details: LiquidationDetails = { ...liquidationDetails(x, before, pre, L.parseMarket(sim.accounts[0]), open),
        ...(ev?.type === "liquidate" ? { expected: { rawClose: ev.rawClose.toString(), fee: ev.fee.toString(), shortfall: ev.shortfall.toString() } } : {}) };
      await this.chain.send("keeper: Liquidate (mode 0)", [ix], [], undefined, { onSignature: (s) => this.store.setLiquidation(s, details) });
      this.say(`[guardian] liquidated ${before.side} ${before.qty} of ${x.pubkey.toBase58()} at mark ${pre.markPrice}`);
    }
  }

  async tick() {
    if (this.busy || this.paused) return;
    this.busy = true;
    try {
      // The relay runs beside the tick and is not awaited: an EVM transaction takes many seconds to confirm, and a slow
      // or failing EVM endpoint must not stop the crank and the keeper. It starts nothing while its last round runs.
      void this.oracle.advance().catch((e) => this.failed(e));
      const data = await this.chain.data(this.d.market), mk = L.parseMarket(data), slot = await this.chain.slot();
      await this.step(data, mk, slot);
      this.health.lastTickAt = new Date().toISOString(); this.health.lastTickSlot = Number(slot);
    } finally { this.busy = false; }
  }

  /** Wait until a tick that is running ends. */
  async idle() { while (this.busy) await new Promise((r) => setTimeout(r, 50)); }

  /** For a graceful stop: no new tick starts; then wait until the running tick, an opening or a fee delivery
   *  (`exclusive`) and the relay's running round have ended, and stop the indexer. Resolves true, or false at
   *  `deadline` (ms since the epoch) with work still running. The lock is released by `stop()`. */
  async drain(deadline: number): Promise<boolean> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    const quiet = async () => { await this.idle(); await this.oracle.idle?.(); await this.idle(); return true; };
    const done = await Promise.race([quiet(), new Promise<boolean>((r) => setTimeout(() => r(false), Math.max(0, deadline - Date.now())))]);
    this.indexer.stop();
    return done;
  }

  /** Run `fn` while no tick runs, and keep ticks out until it ends (the tick skips while `busy`). */
  private async exclusive<T>(fn: () => Promise<T>): Promise<T> {
    while (this.busy) await new Promise((r) => setTimeout(r, 50));
    this.busy = true; // no await between the check and this assignment
    try { return await fn(); } finally { this.busy = false; }
  }

  /** Files of the older per-cluster format are taken over on the first tick, when the market's state on chain is known. */
  private adoptLegacy(mk: L.Market) {
    if (this.store.meta<boolean>("legacyChecked")) return;
    const writtenAfter = Date.parse(this.d.createdAt);
    // positions above one raw unit exist only after an opening; maxOi is 1 before the opening and during a fixing
    const opened = mk.maxOi > 1n || mk.oiLong > 1n || mk.oiShort > 1n;
    const old = adoptLegacyState(this.dataDir, this.store, writtenAfter);
    if (old) { this.state = { ...this.state, ...old, opened }; this.save(); }
    this.store.setMeta("legacyChecked", true);
  }

  private async step(data: Buffer, mk: L.Market, slot: bigint) {
    this.adoptLegacy(mk);
    if (mk.status === L.STATUS.WINDDOWN) return await this.continueDeficitReset(mk, slot);
    if (mk.status !== L.STATUS.ACTIVE) return;
    // Active while a reset is recorded: either Reopen landed and its bookkeeping was lost (a restart right after the
    // transaction; Reopen clears deficit mode and set maxOi = 1 in the same transaction), or this read is older than
    // the StartWindDown (still in deficit mode): then wait for a fresh read.
    if (this.state.deficitReset) {
      if (L.deficitMode(data)) return;
      if (mk.maxOi !== 1n) await this.setMaxOi("deficit reset: SetMaxOi 1", 1n);
      return await this.finishReset(null);
    }
    if (L.deficitMode(data) && (this.state.opened || this.state.afterReset)) {
      const sig = await this.chain.send("deficit reset 1/3: StartWindDown", [L.startWindDown(this.P(), { market: this.d.market, caller: this.admin.publicKey })], [this.admin]);
      this.state.deficitReset = { startedSlot: slot.toString() };
      this.save();
      return await this.record({ type: "deficit", stage: "started" }, sig);
    }
    const feed = await this.feed();
    if (this.state.opening) return await this.continueOpening(mk, slot, feed);
    if (feed.active || this.state.fixing) return await this.fixingStep(mk, slot, feed);
    this.concludeClaims(feed, slot);
    // crank: follow the trade premium, or a heartbeat
    const dt = slot - mk.lastOracleSlot;
    if (mk.premiumE6 !== 0n && dt >= GUARDIAN.crankSlots) {
      await this.crank("crank: EwmaOracle (follower)", "follow");
      if ((await this.client.market()).markPrice !== mk.markPrice) await this.keeper();
    } else if (dt >= GUARDIAN.heartbeatSlots) await this.crank("crank: EwmaOracle (heartbeat)", "heartbeat");
    // nominal OI cap
    if (this.state.opened) {
      const cur = await this.client.market(), target = this.capFor(cur.markPrice), diff = cur.maxOi > target ? cur.maxOi - target : target - cur.maxOi;
      if (diff * 100n > target) await this.setMaxOi("SetMaxOi (nominal cap)", target);
    }
  }

  /** Delivered fees whose walk this guardian never saw stay APPROVED otherwise: a walk that others cranked to its end
   *  while no guardian ran, a newer fee published before the next tick, or an opening price set over it. Only a feed
   *  that has moved to the claim's assertion time or later counts, so a reading older than a delivery decides nothing. */
  private concludeClaims(feed: O.Feed, slot: bigint) {
    for (const c of this.oracle.list()) {
      const u = c.uma;
      if (c.status !== "APPROVED" || !u?.delivered || feed.assertedAt < BigInt(u.assertedAt)) continue;
      if (feed.assertionId?.toLowerCase() === u.assertionId.toLowerCase())
        this.oracle.concluded(c.id, "DONE", "the fixing ended while no guardian carried it out (anybody can crank and touch the feed)", slot.toString());
      else if (feed.assertionId === null && feed.assertedAt === BigInt(u.assertedAt))
        this.oracle.concluded(c.id, "REJECTED", "an opening price replaced this fee in the feed before its walk", slot.toString());
      else if (feed.assertedAt > BigInt(u.assertedAt))
        this.oracle.concluded(c.id, "REJECTED", "a newer verified fee reached the market before this one was carried out", slot.toString());
    }
  }

  /** Run `fn` while no tick runs and no opening is decided: the relay hands fees to the feed through this, so that no fee
   *  lands between the opening's check of the feed and its Open (which would overwrite the fee). */
  serialized<T>(fn: () => Promise<T>): Promise<T> { return this.exclusive(fn); }

  /** A fixing: the feed holds a price that the mark has not reached (a verified transfer fee that anybody relayed).
   *  The oracle walks the mark there by itself, one band step per crank. The guardian closes an open market to new
   *  positions for the walk, sends the cranks, runs the keeper after every step, ends the fixing and restores the
   *  cap. On a market that is not open (before its opening, or closed after a deficit reset) the cap is left alone. */
  private async fixingStep(mk: L.Market, slot: bigint, feed: O.Feed) {
    const claimOf = (id: string | null) => (id ? this.oracle.byAssertion(id) : undefined);
    const now = { price: feed.price.toString(), assertionId: feed.assertionId };
    let f = this.state.fixing;
    if (f && feed.active && (f.price !== now.price || f.assertionId !== now.assertionId)) {
      // a newer verified fee replaced the target during the walk: the earlier claim ends where the mark is
      const old = claimOf(f.assertionId);
      if (old?.status === "CARRYING") this.oracle.executed(old.id, "DONE", { finishedSlot: slot.toString() });
      f = undefined;
    }
    if (!f) {
      f = this.state.fixing = { ...now, fromMark: mk.markPrice.toString(), startedSlot: slot.toString(), steps: 0, closed: false };
      this.save();
      const c = claimOf(f.assertionId);
      if (c && (c.status === "APPROVED" || c.status === "UNDER_REVIEW")) this.oracle.executed(c.id, "CARRYING", { fromMark: f.fromMark, startedSlot: f.startedSlot, steps: 0 });
      else if (!c) await this.record({ type: "guardian", level: "info" }, null, `A verified transfer fee of ${price(feed.price)} reached the market's feed${feed.assertionId ? ` (UMA assertion ${feed.assertionId})` : ""}. The fixing starts at ${price(mk.markPrice)}.`);
    }
    if (this.state.opened && !f.closed) {
      if (mk.maxOi !== 1n) await this.setMaxOi("fixing: SetMaxOi 1", 1n);
      f.closed = true; this.save();
    }
    const F = BigInt(f.price), claim = claimOf(f.assertionId);
    if (!feed.active || mk.markPrice === F) {
      await this.keeper(true);
      if (feed.active) await this.chain.send("fixing: FixingFeed Touch (the mark is at the fee)", [O.touchFeed(this.acc)]);
      // a deficit reset in between closed the market for good: only a market that is still open gets its cap back
      if (f.closed && this.state.opened) await this.setMaxOi("fixing: SetMaxOi restored", this.capFor(mk.markPrice));
      else if (!this.state.opened && this.state.afterReset) await this.record({ type: "guardian", level: "info" }, null, `The transfer fixing finished at ${price(mk.markPrice)} on the closed market. The market stays closed until a new opening auction.`);
      if (claim && claim.status !== "DONE" && claim.status !== "REJECTED") this.oracle.executed(claim.id, "DONE", { finishedSlot: slot.toString() });
      delete this.state.fixing; this.save();
      return;
    }
    if (slot - mk.lastOracleSlot < 2n) return; // the core gives the full ±3% band only two slots after the last update
    await this.crank("fixing: FixingFeed Touch + EwmaOracle crank", "carry", [O.touchFeed(this.acc)]);
    f.steps++; this.save();
    if (claim?.status === "CARRYING") this.oracle.carryStepped(claim.id);
    await this.keeper();
  }

  /** Uniform-price clearing of the resting orders; each order counts only up to what its portfolio can afford. */
  private async clearing(mk: L.Market, client: Client = this.client): Promise<{ c: Clearing; bidQty: bigint; askQty: bigint }> {
    const orders = await client.orderBook();
    const keys = [...new Map(orders.map((o) => [o.portfolio.toBase58(), o.portfolio])).values()];
    const infos = keys.length ? await client.chain.conn.getMultipleAccountsInfo(keys, "confirmed") : [];
    const pfls = new Map<string, L.Portfolio>();
    infos.forEach((info, i) => { if (info) pfls.set(keys[i].toBase58(), L.parsePortfolio(info.data)); });
    const c = clearAuction(mk, orders.map((o) => ({ isBuy: o.side === "bid", limitPrice: o.price, qty: o.qty, portfolio: o.portfolio.toBase58(), owner: o.owner.toBase58(),
      book: o.book.toBase58(), index: o.index, ocoLink: o.ocoLink ?? null })), pfls);
    const sum = (side: "bid" | "ask") => orders.filter((o) => o.side === side).reduce((s, o) => s + o.qty, 0n);
    return { c, bidQty: sum("bid"), askQty: sum("ask") };
  }

  /** Opening: clear the resting orders at one price, snap the empty market's mark to it, open the market. Runs while
   *  no tick runs, so that no heartbeat decided before the opening lands after it.
   *  `atMark`: open at the market's current mark instead, under the rules of opening-rules.ts (a fictional market, or a
   *  reopening after a deficit reset; never with crossing orders, never on an open market). The operator decides this;
   *  nothing opens a market by itself. */
  open(opts: { atMark?: boolean } = {}): Promise<Clearing> { return this.exclusive(() => this.openNow(opts.atMark === true)); }
  private async openNow(atMark: boolean): Promise<Clearing> {
    if (this.state.retired) throw new RequestError("the market is retired; it does not open again", 409);
    if (this.state.opened) throw new RequestError("market is already open", 409);
    if (this.state.opening) throw new RequestError("the opening is in progress", 409);
    if (this.state.deficitReset) throw new RequestError("a deficit reset is in progress", 409);
    if ((await this.feed()).active || this.state.fixing) throw new RequestError("a transfer fixing is in progress; the market can open when it has finished", 409);
    const data = await this.chain.data(this.d.market), mk = L.parseMarket(data);
    if (mk.status !== L.STATUS.ACTIVE || L.deficitMode(data)) throw new RequestError(`the market is ${mk.statusName}${L.deficitMode(data) ? " in deficit mode" : ""}; it cannot open now`, 409);
    const { c: auction } = await this.clearing(mk);
    if (atMark) {
      const problem = atMarkProblem({ fictional: this.d.player.fictional, afterReset: this.state.afterReset === true, opened: this.state.opened, maxOi: mk.maxOi, crossingQty: auction.qty });
      if (problem) throw new RequestError(auction.qty > 0n ? `resting orders cross at ${price(auction.price)}; open at the auction price instead` : problem, 409);
    }
    if (!atMark && auction.qty === 0n) throw new RequestError("no crossing orders; the market stays closed", 409);
    const c: Clearing = atMark ? { price: mk.markPrice, qty: 0n, bids: auction.bids, asks: auction.asks } : auction;
    if (c.price <= 0n || c.price > L.MAX_PRICE || this.capFor(c.price) <= 1n)
      throw new RequestError(`the clearing price ${c.price} is outside the core's price range or gives no open-interest cap; the market stays closed`, 409);
    while ((await this.chain.slot()) <= mk.lastOracleSlot) await this.chain.waitSlots(1);
    // The admin sets the auction price in the feed (the feed allows it only on a closed market without positions);
    // the crank in the same transaction moves the mark: at once on an empty market.
    const sig = await this.crank("opening: FixingFeed Open + EwmaOracle crank", "opening", [O.openPrice(this.acc, this.admin.publicKey, c.price)], [this.admin]);
    if ((await this.client.market()).markPrice === c.price) { await this.finishOpening(c.price, c.qty, sig); return c; }
    // "Closed" (maxOi = 1 raw unit) still allows positions of 0.000001 units. The mark of a market with positions
    // moves at most one band step per update, so it is walked to the clearing price as in a fixing.
    this.state.opening = { price: c.price.toString(), matchedQty: c.qty.toString(), fromMark: mk.markPrice.toString(), startedSlot: (await this.chain.slot()).toString(), steps: 1 };
    this.save();
    await this.record({ type: "guardian", level: "info" }, null, `The opening started at the auction price ${price(c.price)}. Positions of dust size exist (open interest ${quantity(mk.oiLong)} long and ${quantity(mk.oiShort)} short), so the mark is carried from ${price(mk.markPrice)} in steps of at most 3%; the market opens when the mark reaches the auction price.`);
    return c;
  }

  /** One step of an opening with dust positions: walk the mark toward the auction price, or open when it is there. */
  private async continueOpening(mk: L.Market, slot: bigint, feed: O.Feed) {
    const o = this.state.opening!, target = BigInt(o.price);
    if (feed.price !== target) {
      // a verified transfer fee replaced the auction price in the feed: the fixing runs first, on the closed market
      delete this.state.opening; this.save();
      return await this.record({ type: "guardian", level: "warning" }, null, `A verified transfer fee reached the market during the opening. The opening at ${price(target)} is cancelled; open the market again after the fixing.`);
    }
    if (mk.markPrice === target) {
      await this.keeper(true);
      return await this.finishOpening(target, BigInt(o.matchedQty), null);
    }
    if (slot - mk.lastOracleSlot < 2n) return; // the core gives the full band only two slots after the last update
    await this.crank("opening: FixingFeed Touch + EwmaOracle crank", "opening", [O.touchFeed(this.acc)]);
    o.steps++;
    this.save();
    await this.keeper();
  }

  private async finishOpening(price: bigint, matchedQty: bigint, sig: string | null) {
    // end the feed's fixing state (the mark is at the price) and open, in one transaction
    const capSig = await this.chain.send("opening: FixingFeed Touch + SetMaxOi", [...((await this.feed()).active ? [O.touchFeed(this.acc)] : []),
      L.setMaxOi(this.P(), { market: this.d.market, admin: this.admin.publicKey, maxOi: this.capFor(price) })], [this.admin]);
    this.state.opened = true; this.state.openingPrice = price.toString(); delete this.state.opening; delete this.state.afterReset; this.save();
    await this.record({ type: "market_opened", price: price.toString(), matchedQty: matchedQty.toString() }, sig ?? capSig);
  }

  /** Retire a test market (operator): close it to new positions for good (maxOi = 1, as during a fixing walk). No
   *  position is closed by it: holders close against resting orders and withdraw as usual, and the crank and the keeper
   *  keep running, so the oracle stays fresh. Allowed for a market of a fictional player only. */
  retire(): Promise<void> {
    return this.exclusive(async () => {
      if (!this.d.player.fictional) throw new RequestError("only a market of a fictional player can be retired", 409);
      if (this.state.retired) throw new RequestError("the market is already retired", 409);
      if (this.state.opening || this.state.fixing || this.state.deficitReset || (await this.feed()).active)
        throw new RequestError("an opening, a transfer fixing or a deficit reset is in progress; retire the market when it has finished", 409);
      const mk = await this.client.market();
      const sig = mk.maxOi === 1n ? null : await this.setMaxOi("retire: SetMaxOi 1", 1n);
      // not opened: the guardian never restores the cap, and a fixing leaves it closed
      this.state = { ...this.state, opened: false, retired: true };
      this.save();
      await this.record({ type: "guardian", level: "info" }, sig, "The operator retired this test market. New positions are off for good. Open positions stay: their holders can close them and withdraw their collateral as usual.");
    });
  }

  /** Opening auction for GET /auction: the indicative clearing on the current books before the opening. */
  /** `client`: the connection to read with (the API passes its own, so that its reads never delay the guardian). */
  async auction(client: Client = this.client): Promise<AuctionState> {
    const mk = await client.market(), { c, bidQty, askQty } = await this.clearing(mk, client);
    const pre = !this.state.opened;
    const atMarkAllowed = atMarkProblem({ fictional: this.d.player.fictional, afterReset: this.state.afterReset === true, opened: this.state.opened, maxOi: mk.maxOi, crossingQty: c.qty }) === null;
    return { preOpening: pre, indicativePrice: pre && c.qty > 0n ? c.price.toString() : null, matchedQty: (pre ? c.qty : 0n).toString(),
      bidQty: bidQty.toString(), askQty: askQty.toString(), openingPrice: this.state.openingPrice ?? null, atMarkAllowed };
  }

  private async continueDeficitReset(mk: L.Market, slot: bigint) {
    if (slot < mk.windDownSlot + mk.exitWindow) return;
    // every portfolio that still has a leg entry in this market, including legs emptied by ADL
    const legs: { pubkey: PublicKey; leg: L.Leg }[] = [];
    for (const a of await this.chain.programAccounts(this.P(), portfolioFilters(this.client.cfg))) {
      const leg = L.parsePortfolio(a.data).legs.find((l) => l.market.equals(this.d.market));
      if (leg) legs.push({ pubkey: a.pubkey, leg });
    }
    const windDown = async (sig: string) => {
      if (!this.state.deficitReset || this.state.deficitReset.windDown) return;
      this.state.deficitReset.windDown = true;
      this.save();
      await this.record({ type: "deficit", stage: "wind_down" }, sig);
    };
    const live = legs.filter((x) => x.leg.rawBasis > 0n && x.leg.side !== L.SIDE.FLAT);
    const longs = live.filter((x) => x.leg.side === L.SIDE.LONG), shorts = live.filter((x) => x.leg.side === L.SIDE.SHORT);
    if (longs.length && shorts.length && mk.oiLong > 0n && mk.oiShort > 0n)
      return await windDown(await this.chain.send("deficit reset 2/3: ForceClosePair", [L.forceClosePair(this.P(), { dex: this.d.dex, market: this.d.market, longPortfolio: longs[0].pubkey, shortPortfolio: shorts[0].pubkey })]));
    if (live.length) { // one side has no open interest left (ADL): the remaining legs are dead and only need clearing
      for (const x of live) await windDown(await this.chain.send("deficit reset 2/3: ClearDeadLeg", [L.clearDeadLeg(this.P(), { dex: this.d.dex, market: this.d.market, portfolio: x.pubkey })]));
      return;
    }
    // pay out what the pool holds (see README, "Haircut order in a deficit"), then reopen closed: maxOi = 1 and Reopen in one
    // transaction, so the market never trades at the old mark. maxOi = 1 still admits 0.000001-unit positions.
    await this.refreshLegs(legs.map((x) => x.pubkey), "deficit reset: RefreshLeg");
    try {
      const sig = await this.chain.send("deficit reset 3/3: SetMaxOi 1 + Reopen", [
        L.setMaxOi(this.P(), { market: this.d.market, admin: this.admin.publicKey, maxOi: 1n }),
        L.reopenMarket(this.P(), { market: this.d.market, admin: this.admin.publicKey }),
      ], [this.admin]);
      await this.finishReset(sig);
    } catch (e) { if (!(e instanceof TxFailure)) throw e; this.say(`[guardian] reopen not possible yet: ${e.message}`); }
  }

  /** The reset is done: the market is Active, empty and closed. It opens again only through a new opening auction. */
  private async finishReset(sig: string | null) {
    this.state.opened = false; this.state.afterReset = true;
    delete this.state.deficitReset; delete this.state.openingPrice; delete this.state.opening;
    this.save();
    await this.record({ type: "deficit", stage: "reset_done" }, sig);
  }

  /** Phase as published in GET /state. Precedence: on-chain status, deficit mode, retirement, a fixing in progress,
   *  opening. An assertion on UMA that is not yet a fixing does not change the phase: the market is open and trades as
   *  usual (GET /state names it in `activeClaimId`). */
  phase(mk: L.Market, deficit: boolean): MarketPhase {
    if (mk.status === L.STATUS.WINDDOWN) return "WIND_DOWN";
    if (mk.status === L.STATUS.RESOLVED) return "RESOLVED";
    if (mk.status === L.STATUS.TOMBSTONED) return "TOMBSTONED";
    if (deficit) return "DEFICIT";
    if (this.state.retired) return "RETIRED";
    // a fixing on a market that is not open (before the opening, or one that a deficit reset interrupted) is shown
    if (this.state.fixing) return "FIXING_CARRYING";
    return this.state.opened ? "OPEN" : "PRE_OPENING";
  }

  /** Market state read from chain, for GET /state. */
  async marketState(conn = this.chain.conn): Promise<MarketState> {
    const [info, slot] = await Promise.all([conn.getAccountInfo(this.d.market, "confirmed"), conn.getSlot("confirmed")]);
    if (!info) throw new Error(`market account ${this.d.market.toBase58()} not found`);
    const mk = L.parseMarket(info.data), deficit = L.deficitMode(info.data), band = priceBand(mk.markPrice, mk.maxMoveBps);
    const age = BigInt(slot) - mk.lastOracleSlot;
    return {
      slot, phase: this.phase(mk, deficit), markPrice: mk.markPrice.toString(),
      band: { low: band.low.toString(), high: band.high.toString() }, premiumE6: mk.premiumE6.toString(),
      lastOracleSlot: Number(mk.lastOracleSlot), oracleAgeSlots: Number(age > 0n ? age : 0n),
      oiLong: mk.oiLong.toString(), oiShort: mk.oiShort.toString(), maxOi: mk.maxOi.toString(),
      adlLong: mk.adlLong.toString(), adlShort: mk.adlShort.toString(), deficitMode: deficit,
      activeClaimId: this.oracle.active()?.id ?? null,
    };
  }
}
