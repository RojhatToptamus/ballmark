// Guardian service (hackathon prototype). Holds the market's oracleAuth and marketAdmin keys and runs:
//   1. follower oracle  — the mark follows the core's own trade-premium EWMA; heartbeat otherwise
//   2. keeper           — refreshes positions and liquidates (mode 0) when the core allows it
//   3. OI cap           — maxOi (units) = nominal cap / mark
//   4. transfer fixing  — after an oracle-finalized official transfer, carries the mark to the fee F
//   5. opening          — uniform-price auction over resting orders, on an empty market
//   6. deficit exit     — wind-down, force-close, reopen (the only remaining use of a reset)
// Everything financial happens in on-chain instructions; this service only decides which ones to send.
// It is a trusted party: whoever holds these keys can move the mark (see README, "Trust assumptions").
import fs from "fs";
import path from "path";
import { Keypair, PublicKey } from "@solana/web3.js";
import { Chain } from "../chain.ts";
import { Client } from "../client.ts";
import { Deployment } from "../deployment.ts";
import * as L from "../percolator/index.ts";
import { CLUSTER, E6, GUARDIAN } from "../config.ts";
import type { MarketPhase, MarketState } from "../sdk/api-types.ts";
import { portfolioFilters } from "../sdk/accounts.ts";
import { TxFailure } from "../sdk/errors.ts";
import { priceBand } from "../sdk/math.ts";
import { TransferOracle } from "./transfer-oracle.ts";
import { clearAuction, Clearing } from "./auction.ts";
import { RequestError } from "./request-error.ts";
import { acquireLock } from "./lock.ts";

interface State { opened: boolean; openingPrice?: string; deficitReset?: { startedSlot: string }; events: { at: string; slot: string; kind: string; detail: string; sig?: string }[] }

/** Follower rule: consume the premium accumulated since the last update, at most one decay period of it. */
export function followerStep(mk: L.Market, slot: bigint): bigint | null {
  const dt = slot - mk.lastOracleSlot;
  if (dt <= 0n || !mk.funding) return null;
  const D = BigInt(mk.funding.decaySlots), use = dt < D ? dt : D;
  return mk.markPrice + (mk.markPrice * mk.premiumE6 * use) / (D * 1_000_000n);
}
/** One carry step toward `target`, limited by the core's per-update band. */
export function carryStep(mk: L.Market, target: bigint): bigint {
  const M = mk.markPrice, lim = (M * mk.maxMoveBps) / 10_000n;
  if (target > M) return target - M > lim ? M + lim : target;
  return M - target > lim ? M - lim : target;
}

export class Guardian {
  client: Client; state: State; private stateFile: string; private lockFile: string;
  private busy = false; private timer: NodeJS.Timeout | null = null; private releaseLock: (() => void) | null = null;
  /** Progress of the loop, for GET /health: the last tick that completed and the last failure. */
  health: { lastTickAt: string | null; lastTickSlot: number | null; lastError: string | null } = { lastTickAt: null, lastTickSlot: null, lastError: null };
  /** Test hook: with the keeper off, losses can outgrow collateral, which is how deficit mode arises. */
  keeperEnabled = true;
  constructor(public chain: Chain, public d: Deployment, public admin: Keypair, public oracle: TransferOracle, dataDir: string, private say: (s: string) => void = console.log) {
    this.client = new Client(chain, d);
    this.stateFile = path.join(dataDir, `guardian-state.${CLUSTER}.json`);
    this.lockFile = path.join(dataDir, `guardian-${d.market.toBase58()}.lock`);
    this.state = fs.existsSync(this.stateFile) ? JSON.parse(fs.readFileSync(this.stateFile, "utf8")) : { opened: false, events: [] };
  }
  private save() { fs.writeFileSync(this.stateFile, JSON.stringify(this.state, null, 1)); }
  private async event(kind: string, detail: string, sig?: string) {
    const slot = (await this.chain.slot()).toString();
    this.state.events.push({ at: new Date().toISOString(), slot, kind, detail, sig }); this.save();
    this.say(`[guardian] ${kind}: ${detail}`);
  }
  /** Start the loop. Throws when another guardian with the same data directory runs for this market. */
  start() {
    this.releaseLock ??= acquireLock(this.lockFile);
    this.timer = setInterval(() => void this.tick().catch((e) => {
      this.health.lastError = `${new Date().toISOString()} ${(e as Error).message}`;
      this.say(`[guardian] tick failed: ${(e as Error).message}`);
    }), GUARDIAN.tickMs);
  }
  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.releaseLock?.();
    this.releaseLock = null;
  }

  private P = () => this.d.percolator;
  private updateOracle = (label: string, price: bigint) =>
    this.chain.send(label, [L.updateOracle(this.P(), { market: this.d.market, oracleAuth: this.d.oracle.publicKey, price })], [this.d.oracle]);
  private setMaxOi = (label: string, maxOi: bigint) => this.chain.send(label, [L.setMaxOi(this.P(), { market: this.d.market, admin: this.admin.publicKey, maxOi })], [this.admin]);
  private capFor = (mark: bigint) => (GUARDIAN.oiCapUsd * E6) / mark;

  /** Portfolios of this Dex with an open leg in our market. */
  async openPortfolios(): Promise<{ pubkey: PublicKey; p: L.Portfolio; leg: L.Leg }[]> {
    const out: { pubkey: PublicKey; p: L.Portfolio; leg: L.Leg }[] = [];
    for (const a of await this.chain.programAccounts(this.P(), portfolioFilters(this.client.cfg))) {
      const p = L.parsePortfolio(a.data);
      const leg = L.openLegs(p).find((l) => l.market.equals(this.d.market));
      if (leg) out.push({ pubkey: a.pubkey, p, leg });
    }
    return out;
  }

  /** Refresh stale legs (losing side first, so winners can be paid) and liquidate what the core lets us. */
  async keeper(losersAreShort: boolean, force = false) {
    if (!this.keeperEnabled) return;
    const mk = await this.client.market();
    let open = await this.openPortfolios();
    const order = (xs: typeof open) => xs.sort((a, b) => Number((a.leg.side === L.SIDE.SHORT) === losersAreShort ? 0 : 1) - Number((b.leg.side === L.SIDE.SHORT) === losersAreShort ? 0 : 1));
    const stale = order(open.filter((x) => force || x.leg.lastRefreshSlot < mk.lastOracleSlot));
    // RefreshLeg fails (107) for a position that is already below its margin; such a position must be
    // liquidated, not refreshed. Refresh one by one so a failing account does not block the others.
    const unrefreshable = new Set<string>();
    for (const x of stale) {
      try { await this.chain.send("keeper: RefreshLeg", [this.client.refreshIx(x.pubkey)]); }
      catch (e) { if (!(e instanceof TxFailure)) throw e; unrefreshable.add(x.pubkey.toBase58()); }
    }
    if (stale.length) open = await this.openPortfolios();
    for (const x of open) {
      if (!unrefreshable.has(x.pubkey.toBase58()) && x.p.capital + x.p.totalLockedMm >= x.p.totalMm) continue; // above maintenance margin
      const ix = L.liquidate(this.P(), this.client.cfg, { market: this.d.market, portfolio: x.pubkey, liquidatorToken: this.d.keeperToken, mode: 0 });
      const code = await this.chain.simulate([ix]);
      if (code !== null) continue; // 116: still inside the takeover-only band (patch C3)
      const before = await this.client.view(x.pubkey);
      const sig = await this.chain.send("keeper: Liquidate (mode 0)", [ix]);
      await this.event("liquidation", `${x.pubkey.toBase58()} ${before.side} ${before.qty} units at mark ${(await this.client.market()).markPrice}; equity before ${before.equity}`, sig);
    }
  }

  async tick() {
    if (this.busy) return; this.busy = true;
    try {
      const data = await this.chain.data(this.d.market), mk = L.parseMarket(data), slot = await this.chain.slot();
      await this.step(data, mk, slot);
      this.health.lastTickAt = new Date().toISOString(); this.health.lastTickSlot = Number(slot);
    } finally { this.busy = false; }
  }

  private async step(data: Buffer, mk: L.Market, slot: bigint) {
    if (mk.status === L.STATUS.WINDDOWN) return await this.continueDeficitReset(mk, slot);
    if (mk.status !== L.STATUS.ACTIVE) return;
    if (L.deficitMode(data) && this.state.opened && !this.state.deficitReset) {
      const sig = await this.chain.send("deficit reset 1/3: StartWindDown", [L.startWindDown(this.P(), { market: this.d.market, caller: this.admin.publicKey })], [this.admin]);
      this.state.deficitReset = { startedSlot: slot.toString() };
      return await this.event("deficit-reset", "market is in deficit mode; wind-down started", sig);
    }
    const dt = slot - mk.lastOracleSlot;
    const claim = this.oracle.active();
    if (claim) {
      if (mk.maxOi !== 1n) await this.event("fixing", `claim ${claim.id} is ${claim.status}: new positions disabled (maxOi = 1)`, await this.setMaxOi("fixing: SetParams maxOi = 1", 1n));
      const F = BigInt(claim.feeEur);
      if (claim.status === "APPROVED") {
        this.oracle.executed(claim.id, "CARRYING", { fromMark: mk.markPrice.toString(), startedSlot: slot.toString(), steps: 0 });
        await this.event("fixing", `carry started: mark ${mk.markPrice} → F ${F}`);
      }
      if (claim.status === "CARRYING" || claim.status === "APPROVED") {
        const up = F > BigInt(claim.execution?.fromMark ?? mk.markPrice);
        if (mk.markPrice === F) {
          await this.keeper(up, true);
          const sig = await this.setMaxOi("fixing: SetParams maxOi restored", this.capFor(F));
          this.oracle.executed(claim.id, "DONE", { finishedSlot: slot.toString() });
          return await this.event("fixing", `carry finished at ${F}; market open again`, sig);
        }
        if (dt < 2n) return; // the core gives the full ±3% band only two slots after the last update
        await this.updateOracle("fixing: UpdateOracle", carryStep(mk, F));
        const c = this.oracle.get(claim.id)!; c.execution!.steps = (c.execution!.steps ?? 0) + 1;
        return await this.keeper(up);
      }
      // UNDER_REVIEW: keep following trades below
    }
    // follower / heartbeat
    if (mk.premiumE6 !== 0n && dt >= GUARDIAN.crankSlots) {
      const next = followerStep(mk, slot)!;
      await this.updateOracle("crank: UpdateOracle (follower)", next);
      if (next !== mk.markPrice) await this.keeper(next > mk.markPrice);
    } else if (dt >= GUARDIAN.heartbeatSlots) await this.updateOracle("crank: UpdateOracle (heartbeat)", mk.markPrice);
    // nominal OI cap
    if (this.state.opened && !claim) {
      const cur = await this.client.market(), target = this.capFor(cur.markPrice), diff = cur.maxOi > target ? cur.maxOi - target : target - cur.maxOi;
      if (diff * 100n > target) await this.setMaxOi("SetParams maxOi (nominal cap)", target);
    }
  }

  /** Opening: clear the resting orders at one price, snap the empty market's mark to it, open the market. */
  async open(): Promise<Clearing> {
    if (this.state.opened) throw new RequestError("market is already open", 409);
    const mk = await this.client.market();
    if (mk.oiLong !== 0n || mk.oiShort !== 0n) throw new RequestError("market has open positions", 409);
    const orders = await this.client.orderBook();
    const pfls = new Map<string, L.Portfolio>();
    for (const o of orders) if (!pfls.has(o.portfolio.toBase58())) pfls.set(o.portfolio.toBase58(), await this.client.portfolio(o.portfolio));
    const c = clearAuction(mk, orders.map((o) => ({ isBuy: o.side === "bid", limitPrice: o.price, qty: o.qty, portfolio: o.portfolio.toBase58() })), pfls);
    if (c.qty === 0n) throw new RequestError("no crossing orders; the market stays closed", 409);
    while ((await this.chain.slot()) <= mk.lastOracleSlot) await this.chain.waitSlots(1);
    const s1 = await this.updateOracle("opening: UpdateOracle (auction price, empty market)", c.price);
    const s2 = await this.setMaxOi("opening: SetParams maxOi", this.capFor(c.price));
    this.state.opened = true; this.state.openingPrice = c.price.toString(); this.save();
    await this.event("opening", `auction cleared ${c.qty} units at ${c.price} (${c.bids} bids, ${c.asks} asks)`, `${s1} ${s2}`);
    return c;
  }

  private async continueDeficitReset(mk: L.Market, slot: bigint) {
    if (slot < mk.windDownSlot + mk.exitWindow) return;
    // every portfolio that still has a leg entry in this market, including legs emptied by ADL
    const legs: { pubkey: PublicKey; leg: L.Leg }[] = [];
    for (const a of await this.chain.programAccounts(this.P(), portfolioFilters(this.client.cfg))) {
      const leg = L.parsePortfolio(a.data).legs.find((l) => l.market.equals(this.d.market));
      if (leg) legs.push({ pubkey: a.pubkey, leg });
    }
    const live = legs.filter((x) => x.leg.rawBasis > 0n && x.leg.side !== L.SIDE.FLAT);
    const longs = live.filter((x) => x.leg.side === L.SIDE.LONG), shorts = live.filter((x) => x.leg.side === L.SIDE.SHORT);
    if (longs.length && shorts.length && mk.oiLong > 0n && mk.oiShort > 0n) {
      const sig = await this.chain.send("deficit reset 2/3: ForceClosePair", [L.forceClosePair(this.P(), { dex: this.d.dex, market: this.d.market, longPortfolio: longs[0].pubkey, shortPortfolio: shorts[0].pubkey })]);
      return await this.event("deficit-reset", `force-closed ${longs[0].pubkey.toBase58()} / ${shorts[0].pubkey.toBase58()} at ${mk.markPrice}`, sig);
    }
    if (live.length) { // one side has no open interest left (ADL): the remaining legs are dead and only need clearing
      for (const x of live) {
        const sig = await this.chain.send("deficit reset 2/3: ClearDeadLeg", [L.clearDeadLeg(this.P(), { dex: this.d.dex, market: this.d.market, portfolio: x.pubkey })]);
        await this.event("deficit-reset", `cleared dead leg of ${x.pubkey.toBase58()}`, sig);
      }
      return;
    }
    // pay out what the pool holds (pro rata when it is short), then reopen
    for (const x of legs) await this.chain.send("deficit reset: RefreshLeg", [this.client.refreshIx(x.pubkey)]).catch(() => {});
    try {
      const sig = await this.chain.send("deficit reset 3/3: Reopen", [L.reopenMarket(this.P(), { market: this.d.market, admin: this.admin.publicKey })], [this.admin]);
      delete this.state.deficitReset; this.save();
      await this.event("deficit-reset", "market reopened", sig);
    } catch (e) { if (!(e instanceof TxFailure)) throw e; this.say(`[guardian] reopen not possible yet: ${e.message}`); }
  }

  /** Phase as published in GET /state. Precedence: on-chain status, deficit mode, opening, active claim. */
  phase(mk: L.Market, deficit: boolean): MarketPhase {
    if (mk.status === L.STATUS.WINDDOWN) return "WIND_DOWN";
    if (mk.status === L.STATUS.RESOLVED) return "RESOLVED";
    if (mk.status === L.STATUS.TOMBSTONED) return "TOMBSTONED";
    if (deficit) return "DEFICIT";
    if (!this.state.opened) return "PRE_OPENING";
    const claim = this.oracle.active();
    return claim ? `FIXING_${claim.status as "UNDER_REVIEW" | "APPROVED" | "CARRYING"}` : "OPEN";
  }

  /** Market state read from chain, for GET /state. */
  async marketState(): Promise<MarketState> {
    const [info, slot] = await Promise.all([this.chain.conn.getAccountInfo(this.d.market, "confirmed"), this.chain.conn.getSlot("confirmed")]);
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
