# Ballmark

Perpetual futures on football players' transfer values, on Solana.

Each player has one perpetual market that is meant to stay open for the player's whole career. Between
transfers the price comes only from trades in the market itself. When the player is officially transferred for
a disclosed fee, the mark price is carried to that fee: every open position gains or loses
`quantity × (fee − mark)`, positions with enough collateral stay open, and trading continues from the new
price. Estimated valuations from third parties are never used.

This repository is a **hackathon prototype**. All financial operations (collateral, trades, PnL, liquidation,
withdrawal) are real on-chain instructions of a patched [percolator-lean](https://github.com/aeyakovenko/percolator-lean)
core. The market's oracle and admin authority is an off-chain TypeScript service, the *guardian*, which is a
trusted party. There is no frontend yet. Read "Trust assumptions" and "Known limitations" before relying on
anything here.

## Layout

| Path | Contents |
|---|---|
| `programs/` | Patch against percolator-lean, pinned build script, checksums. See `programs/README.md`. |
| `src/percolator/` | Instruction builders and account parsers for the core and the LimitMatcher. |
| `src/sdk/` | Browser-safe SDK: account discovery, reads, instruction builders, take planner, simulation preview, transaction lifecycle, errors, events, API client and the API wire types. |
| `src/chain.ts` | Operator RPC helper: send with the admin key, simulate, account reads, program deployment. |
| `src/deployment.ts` | Program deployment and creation of a Dex, a test-USDC mint and one player market. |
| `src/client.ts` | Keypair layer over the SDK for scripts and tests. |
| `src/guardian/` | Guardian service: internal oracle, keeper, opening auction, transfer fixing, deficit reset, transfer oracle, HTTP API. |
| `src/config.ts` | Risk parameters and environment configuration. |
| `scripts/` | Local validator, Agave installer, bootstrap, guardian runner, buffer clean-up. |
| `tests/` | End-to-end runs that send real transactions, and unit tests of the SDK's pure parts (`tests/unit/`). |
| `fixtures/` | A fictional disclosure document used by the tests. |

## Requirements

- Node.js ≥ 22.9 and pnpm
- git, curl, bash
- Agave ≥ 4.4.1 for the local validator (`pnpm install:agave` downloads 4.4.2 into `.tools/`)
- About 4 GB of disk for the Lean toolchain used by the program build

## Quick start (local validator)

```bash
pnpm install
pnpm build:programs      # builds programs/elf/*.so and verifies checksums (about 5 minutes the first time)
pnpm install:agave       # once; or set AGAVE_BIN to an existing Agave ≥ 4.4.1 bin directory

pnpm localnet            # terminal 1: clean local validator on 127.0.0.1:8899 (runs until stopped, prints nothing)

pnpm typecheck           # terminal 2: Node code, and src/sdk as browser code (DOM types, no Node types)
pnpm test:unit           # SDK unit tests, no validator needed
pnpm test:e2e            # full flow incl. transfer fixing      → results/e2e-localnet.md         (about 5 minutes)
pnpm test:deficit        # deficit-mode exit                    → results/e2e-deficit-localnet.md (about 2 minutes)
pnpm test:wallet         # two wallets through the SDK only     → results/e2e-wallet-localnet.md  (about 2 minutes)
```

The validator is ready when `getHealth` on `http://127.0.0.1:8899` returns `ok`. Stop it when you are done: its
ledger under `data/ledger` grows quickly.

Both test scripts deploy the programs if needed, create a fresh market, start the guardian in-process and
check every balance against on-chain accounts. On a local validator the admin keypair is created
automatically in `.keys/` and funded by airdrop.

## Running the service

```bash
pnpm bootstrap "Player name" 5000000 --club "Club" --position "Forward"   # deploys programs if needed, creates a closed market
ADMIN_TOKEN=change-me pnpm guardian      # oracle, keeper, fixing; HTTP API on GUARDIAN_HOST:GUARDIAN_PORT (127.0.0.1:8787)
```

`pnpm bootstrap` writes `data/deployment.<cluster>.json`. That file contains the market's oracle key and must
stay private. Club and position are optional facts shown in the app; the placeholder price only matters until the
opening auction. Users do not go through the service to trade: they sign their own transactions.

### HTTP API

The wire format of every endpoint is defined in `src/sdk/api-types.ts`. Amounts are decimal strings in E6 fixed
point; public keys are base58. Errors answer with a non-2xx status and `{ "error": "..." }`.

| Request | Auth | Purpose |
|---|---|---|
| `GET /health` | — | Whether the guardian loop made progress recently; current slot; last error |
| `GET /config` | — | Public deployment data for browsers: cluster, RPC URL, program ids, Dex, mint, vault, market, player, risk parameters, faucet settings. No secrets |
| `GET /state` | — | Market state read from chain: phase, mark, trade band, premium, oracle age, open interest, cap, ADL indices, deficit flag, active claim |
| `GET /book` | — | All live resting orders of the market, aggregated from the personal books (refreshed at most once per second) |
| `GET /accounts/:owner` | — | A wallet's portfolio and order-book accounts (null when not created) and its test-USDC token account address |
| `GET /accounts/:owner/activity` | — | The wallet's indexed history: account creation, faucet grants, deposits, withdrawals, orders, fills, liquidations, ADL reductions, forced closes |
| `GET /portfolio/:address` | — | One portfolio: capital, locked margin, equity, margins, withdrawable, position |
| `GET /history/mark?since&limit` | — | Confirmed oracle updates, oldest first, each with its kind (opening, follow, heartbeat, carry; unknown if the guardian did not send it) |
| `GET /history/trades?limit&before` | — | Indexed fills, newest first |
| `GET /events?limit&before` | — | Market events with a plain sentence each: opening, open-interest cap changes, fixing steps, liquidations, ADL, deficit reset, guardian warnings |
| `GET /auction` | — | Opening auction: indicative clearing price and matched quantity before the opening, the opening price after |
| `GET /fixings`, `GET /fixings/:id` | — | Transfer claims with status history and document metadata |
| `GET /fixings/:id/document` | — | The stored source document (SHA-256 in the `x-sha256` header) |
| `POST /fixings` | — | Propose a transfer: `{player, feeEur, source, proposer, documentUrl}` or `documentBase64` |
| `POST /fixings/:id/review` | `x-admin-token` | Take a proposal under review; new positions are disabled on-chain |
| `POST /fixings/:id/approve` | `x-admin-token` | Approve a claim under review; the mark is carried to the fee |
| `POST /fixings/:id/reject` | `x-admin-token` | Reject a proposed or reviewed claim |
| `POST /admin/open` | `x-admin-token` | Run the opening auction and open the market |
| `POST /faucet` | — | Test facility: `{owner}` receives test USDC in its associated token account (and SOL on localnet). One grant per wallet per cooldown; HTTP 429 with `retryAfterSeconds` otherwise |

Lists take `limit` and `before`; pass the answer's `nextBefore` as `before` for the next page. The history comes
from the guardian's indexer, which polls the market account, the Dex account and the LimitMatcher program for new
transactions and keeps what it derives in `data/store.<cluster>.<market>.sqlite`. A local validator keeps only a
few minutes of transaction history, so history is complete only for periods in which the guardian ran. A gap is
reported as a guardian warning in `GET /events`.

The API sends `access-control-allow-origin: *`. It has no TLS and one shared admin token; keep it on 127.0.0.1
unless a TLS proxy and access control sit in front of it.

## How the market works

Price unit: `1.000000` = EUR 1 million, so a price in E6 units equals a fee in whole euros. Collateral and PnL
are in a USDC-like token (the prototype mints its own test token).

- **Leverage** is 1x: initial margin is 100% of notional, maintenance margin 20%. Funding is zero.
- **Opening.** The market is created closed (`maxOi = 1`). Users rest limit orders; the guardian clears them
  at one price, sets the empty market's mark to it and opens the market.
- **Trading.** Each user has a personal LimitMatcher order book. A taker fills a maker's resting order with
  one signature. Trades must be within ±3% of the mark. Opening costs 0.2% per side.
- **Internal oracle.** The core keeps an average of how far opening trades executed from the mark
  (`premiumEwma`, capped at ±3%). The guardian moves the mark by
  `mark × premium × min(dt, D) / D` with `D = 4,800` slots, and the core consumes the same share of the
  premium. Resting orders do not move the mark. A trade that pushes the premium pays a price-impact fee.
- **Transfer fixing.** Anyone proposes `{player, fee, source, document}`; the document is downloaded and
  stored with its hash. Nothing happens until an admin takes it under review (new positions disabled) and then
  approves it. The guardian then moves the mark toward the fee by at most 3% per oracle update while the keeper
  liquidates positions that fall below half their maintenance margin.
- **Liquidation and ADL.** A liquidated position is closed at the mark and the opposite side is reduced pro
  rata, keeping the profit earned so far.
- **Deficit reset.** If a loss outgrows the loser's collateral, the market enters deficit mode; the guardian
  winds it down, pays winners pro rata, and reopens the same market.

Profits are paid only from the collateral of the losing side. There is no insurance fund. A winner is paid in
full only while the losers' collateral covers the move; at 1x a short covers a rise of about 82% and a long
covers any fall.

## Devnet

The programs deploy and run on devnet with the same scripts. The public devnet RPC endpoint rate-limits parallel
requests, so the client spaces them. The settings below are for the public endpoint. A private RPC endpoint can
use higher limits.

```bash
export SOLANA_RPC_URL=https://api.devnet.solana.com RPC_MAX_RPS=3 DEPLOY_PARALLEL=1
export GUARDIAN_TICK_MS=4000 INDEXER_POLL_MS=5000 E2E_POLL_MS=3000 E2E_TIMEOUT_MS=1800000
export ADMIN_KEYPAIR=/path/to/funded-keypair.json     # about 2 SOL for a first program deployment
pnpm bootstrap "Player name" 5000000
```

An interrupted deployment resumes from `data/deploy-*.devnet.json`. `pnpm tsx scripts/close-buffers.ts`
reclaims SOL from abandoned loader buffers.

### How the code behaves on an unreliable endpoint

- Every RPC request has a 30-second limit. Network errors, time-outs and HTTP 502, 503 and 504 are retried up to four
  times with growing waits. web3.js retries HTTP 429 itself. `RPC_DEBUG=1` prints every answer that is not HTTP 200.
- Transactions are confirmed by polling their signature status, not over a websocket. While a transaction is not
  seen, the same signed bytes are sent again.
- A transaction is signed again only after its blockhash expired without it, or when it was never sent. If its
  outcome is unknown, the code reports `timeout` and the guardian decides again in its next step from chain state.
- The guardian and the indexer retry a failed step in their next round. `GET /health` shows the last error of each.

### Run plan

Do not start this without the lead's go-ahead: it spends devnet SOL from the admin key.

1. Use the admin key and the deployment record of the existing devnet deployment, or run `pnpm bootstrap` for a new
   market on the deployed programs (`data/programs.devnet.json`). A new market costs about 0.03 SOL in rent and fees.
2. Set the variables above, and `PUBLIC_RPC_URL` to the endpoint browsers use. Set `FAUCET_SOL_LAMPORTS` (for
   example `50000000`, 0.05 SOL) only if test wallets cannot get devnet SOL elsewhere; the admin key pays it.
3. Start the guardian with `ADMIN_TOKEN=... pnpm guardian` on a host that stays up. On first start the indexer reads
   the market's whole transaction history, in pages of 1,000 signatures.
4. Make sure that `GET /health` answers `ok: true` and that `indexer.lagSlots` stays below a few hundred.
5. Run `pnpm test:wallet` first, then `pnpm test:e2e`. Each test creates its own market and starts its own guardian
   and API, so give it a `GUARDIAN_PORT` that the guardian of step 3 does not use. The wallet test needs
   `FAUCET_SOL_LAMPORTS` of at least `30000000` (0.03 SOL), because its two wallets pay their own rent and fees; it
   costs about 0.1 SOL. The full run costs about 0.4 SOL: its six users get 0.05 SOL each for rent.
6. Keep the reports in `results/`. Record the cluster, the endpoint, the duration and every check that did not
   match.

## Trust assumptions

- The guardian holds the market's `oracleAuth` and `marketAdmin` keys. Whoever controls them can move the mark
  anywhere (3% per update), change the open-interest cap and the impact-fee rate, and start a wind-down. Users
  must trust the operator completely.
- A transfer fee becomes effective on the decision of a single administrator. Documents are stored, not
  verified.
- The admin key is also the upgrade authority of both programs and the mint authority of the test token.

## Known limitations

Open problems that block any use with real money:

1. **Permanent price deadlock.** The core rejects trades outside ±3% of the mark. If expectations move far
   from the mark, nobody trades, so the mark cannot follow; the market can stay stuck until the next official
   transfer, or forever.
2. **Slow, expensive price discovery.** The mark moves at most 3% per 32 minutes, and with the impact fee at
   100% the side pushing the price pays more than the PnL it creates.
3. **Wash trading is only made expensive, not prevented.** The fee setting was measured on a 2x market, not
   re-measured at 1x, and several attack patterns are untested.
4. **Centralized guardian and manual transfer approval** (see above).
5. **Information advantage around a transfer.** Whoever sees the disclosure first can trade against resting
   orders at the old mark before the admin acts.
6. **Collateral withdrawal before a fixing.** The losing side can withdraw everything above its initial margin
   before the mark moves, so winners can only rely on the losers' initial margin.
7. **Broken proofs.** The patches break three upstream Lean proofs; the patched programs are not formally
   verified and have not been audited.
8. **Coverage gaps.** The deficit reset is tested only for a market already emptied by ADL (the
   `ForceClosePair` path is not exercised on a validator). There is no takeover (mode 1) liquidation bot.
9. **Weak anchor.** Most transfers never publish an official fee; a market whose player is never transferred
   for a disclosed fee has no external anchor at all.

Third-party code and licenses: `THIRD_PARTY.md`.
