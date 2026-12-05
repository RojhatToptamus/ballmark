# Handoff: on-chain oracle and verified transfer fees

> Historical document, written before the public network run. The public run, its addresses and the results are in
> `README.md` ("Devnet"), restarts and the limitations found in review in `docs/ORACLE.md`, and the hosting in
> `deploy/README.md`. Sections 7 and 9 below are done, except item 7 of section 9 (the admin key's future).

Branch `feat/onchain-oracle`, based on `main` at `468e8d5`. Written 5 December 2026 for the lead implementation
agent. Read this file first, then `docs/ORACLE.md` (architecture, lifecycle, trust assumptions).

## 1. State in one paragraph

The implementation is complete and passes every local test. It has **not** run on public networks: the two test
wallets were unfunded when this was written. Nothing is deployed anywhere. `main` and the existing devnet programs
are untouched. Your work: fund the wallets, deploy the contract on Sepolia, deploy four new programs and a new
market on devnet, run the end-to-end test there, update the browser tests, merge.

## 2. Architecture and decisions

```
Sepolia                                              Solana devnet
anybody -> TransferFeeOracle.assertTransferFee
           -> UMA Optimistic Oracle V3 (challenge period, dispute, vote)
           -> settleAssertion -> callback records "true"
           -> publish -> Wormhole core (message)
                                  guardians sign
                                                     Wormhole core: verify + post message   (anybody)
                                                     FixingFeed.Publish -> feed is fresh    (anybody)
                                                     EwmaOracle.Crank -> core UpdateOracle  (anybody)
```

| Decision | Reason |
|---|---|
| The market's `oracleAuth` is the EwmaOracle program address | No key can set the mark. The guardian only sends the permissionless crank |
| Core and LimitMatcher are unchanged (pinned upstream `9431d62` + patch 0001) | Keep the C0 financial mechanism |
| EwmaOracle is built from upstream `9a1eedf` + patch 0002 (one check) | Upstream refuses the C0 parameters (error 704). The patch also accepts "impact fee 100% and horizon >= premium decay". With horizon 4,800 the mark moves exactly as the old follower did. **Safe only with the patched core** |
| A fixing is "the feed is fresh"; internal pricing is "the feed is stale" | EwmaOracle's `MODE_AFTER_HOURS` with a custom feed does this without further changes |
| The feed is our own small program (`FixingFeed`) | It must accept a price only from a verified Wormhole message, or from the admin on a closed empty market (opening auction) |
| Standard UMA, no escalation manager | Owner's instruction: no custom dispute design |
| The Wormhole payload names the market by its Solana address | No player registry is needed |
| Fees are ordered by assertion time (`block.timestamp` of the assertion), strictly increasing | Replay protection and "newest wins" in one rule |
| The market stays open during the challenge period; it closes only for the walk | Anybody can assert, so closing earlier would let anybody pause the market |
| Claim statuses are unchanged; their meaning changed | No API or web type break. See section 4 |
| `GET /state` phase is `OPEN` during the challenge period, `FIXING_CARRYING` during the walk | The web treats `FIXING_UNDER_REVIEW` as "new positions off", which is no longer true. Those two phases are not emitted any more |
| The relay is not awaited by the guardian tick | An EVM transaction takes many seconds; it must not delay cranks and the keeper |
| An existing market cannot be migrated | `oracleAuth` is set at `CreateMarket`. A new market is required; new program ids are used |

## 3. Files

### New

| Path | What |
|---|---|
| `programs/oracle/FixingFeed.lean` | Feed program. Ops: 0 Init, 1 Publish (anybody, posted Wormhole message), 2 Touch (anybody), 3 Open (admin). Account 224 bytes; errors 800 to 807 |
| `programs/patches/0002-ewma-oracle-impact-fee-budget.patch` | The one changed check in `handleInitEwmaOracle` |
| `evm/src/TransferFeeOracle.sol`, `evm/foundry.toml` | The EVM contract (no owner, no dependencies). `evm/test/MockVote.sol` replaces UMA's vote on the local fork |
| `src/oracle/programs.ts` | Instruction builders and parsers for EwmaOracle and FixingFeed; payload codec |
| `src/oracle/wormhole.ts` | VAA parser, `postVaa` (verify signatures + post, hand-built for the core bridge), `WormholescanSource` |
| `src/oracle/evm.ts` | `EvmOracle` (ethers v6): assert, read, settle, publish, dispute, event queries |
| `src/oracle/evm-deploy.ts` | Sepolia addresses (`SEPOLIA`), contract deployment from `evm/out` |
| `src/oracle/deliver.ts` | `deliverFee`: post the VAA, then `FixingFeed.Publish` |
| `src/oracle/test-guardian.ts` | TEST ONLY: one-key Wormhole guardian for localnet, `deliverTestFee` |
| `scripts/deploy-evm.ts` (`pnpm deploy:evm`), `scripts/uma.ts` (`pnpm uma ...`), `scripts/install-wormhole.sh` | EVM deployment, command line for assert/dispute/settle/publish/status/mint, Wormhole core download for localnet |
| `tests/evm.ts` | anvil fork of Sepolia for the end-to-end run |
| `docs/ORACLE.md` | Architecture, lifecycle, deployment, trust assumptions, limitations |

### Modified

| Path | Change |
|---|---|
| `programs/build.sh`, `programs/SHA256SUMS`, `programs/README.md` | Builds four programs; second upstream checkout for the oracle |
| `src/config.ts` | `ORACLE` block (environment variables in section 6), `LOCAL_TEST_EMITTER` |
| `src/deployment.ts` | Deploys four programs (per-program reuse). `bootstrap` creates feed and oracle. `Deployment.oracle` is now `OracleSetup | null` (addresses, no secret). `keyOracle: true` gives a key-driven market for `tests/programs.ts` only. An old deployment record (oracle = secret key array) is refused with a clear error |
| `src/guardian/guardian.ts` | No `UpdateOracle` by key. `crank()`, `fixingStep()` driven by the feed, opening through `FixingFeed.Open`, `state.fixing`. `followerStep` and `carryStep` are removed |
| `src/guardian/transfer-oracle.ts` | `AdminApprovalOracle` is replaced by `UmaTransferOracle` (claims store + relay). `decide` is async |
| `src/guardian/indexer.ts` | Reads mark updates from EwmaOracle cranks (`opts.oracleProgram`) |
| `src/guardian/api.ts`, `events.ts` | `await decide`; new event wording |
| `src/sdk/api-types.ts` | `TransferClaimView.uma` (nullable); comment on `MarketPhase` |
| `scripts/localnet.sh` | Loads the Wormhole core program; `LOCALNET_RPC_PORT` |
| `scripts/guardian.ts`, `bootstrap.ts`, `demo-localnet.ts` | Build the relay link from the environment; print oracle addresses |
| `tests/*` | All guardian tests run on the on-chain oracle. `tests/e2e.ts` covers UMA and Wormhole |
| `web/src/lib/api.ts`, `pages/AdminPage.tsx`, `pages/claims.tsx`, `pages/TransferPage.tsx`, `pages/TransfersPage.tsx`, `pages/ProposeTransfer.tsx`, `market/EventsList.tsx` | Decoder for `uma`; texts and labels; operator page: "Submit to UMA" and "Drop", no approval |
| `package.json` | Dependency `ethers` ^6; scripts `build:evm`, `deploy:evm`, `uma`, `install:wormhole` |

## 4. Claim statuses and the API

| Status | Meaning now | Set by |
|---|---|---|
| `PROPOSED` | Stored with its document. No effect | `POST /fixings` |
| `UNDER_REVIEW` | Asserted on UMA: challenge period, or disputed and waiting for the vote. Market open | `POST /fixings/:id/review` (admin token; the guardian asserts and posts the bond), or discovered from the contract's events |
| `REJECTED` | UMA said false; or the operator dropped a proposal; or a newer verified fee superseded it | relay / `POST /fixings/:id/reject` (only from `PROPOSED`) |
| `APPROVED` | UMA settled as true; being published and delivered | relay |
| `CARRYING` | The feed holds the fee; the mark walks | guardian, from the feed |
| `DONE` | The mark reached the fee | guardian |

`POST /fixings/:id/approve` always answers 409. `review` answers 503 without an EVM connection.

## 5. Build, local test, commands

Requirements: Node >= 22.9, pnpm, git, curl, bash, Foundry (`forge`, `anvil`), about 4 GB for the Lean toolchain.

```bash
pnpm install
pnpm build:programs        # programs/elf/{percolator,limit_matcher,ewma_oracle,fixing_feed}.so, checksums verified
pnpm build:evm             # evm/out
pnpm install:agave         # once
pnpm install:wormhole      # once: .tools/wormhole/wormhole_core.so, copied from devnet

pnpm localnet              # terminal 1 (LOCALNET_RPC_PORT=18899 moves it off 8899; then set SOLANA_RPC_URL)
pnpm typecheck && pnpm web:typecheck
pnpm test:unit
pnpm test:e2e              # starts anvil on ANVIL_PORT (18545) as a fork of EVM_FORK_URL (public Sepolia by default)
pnpm test:programs && pnpm test:deficit && pnpm test:recovery && pnpm test:wallet
pnpm test:opening-dust && pnpm test:close-band && pnpm test:close-exact
pnpm web:test
```

Results of the last local run (5 December 2026, validator on port 18899, `GUARDIAN_PORT=18787`):

| Suite | Checks | Result |
|---|---|---|
| `test:e2e` | 57 | pass |
| `test:programs` | 33 | pass |
| `test:recovery` | 28 | pass |
| `test:wallet` | 33 | pass |
| `test:deficit` | 7 | pass |
| `test:opening-dust`, `test:close-band`, `test:close-exact` | 8 each | pass |
| `test:unit` | 77 | pass |
| `web:test` | 467 | pass |
| `web:e2e` (Playwright) | — | **not run; known to need changes, section 9** |

Simulated in the local end-to-end run: the challenge period (the fork's clock is moved), UMA's vote (`MockVote`),
the Wormhole guardian signature (test key; the real Wormhole core program verifies it). Real: UMA's Optimistic
Oracle and the Wormhole EVM core through the fork, the Wormhole Solana core copied from devnet, all four programs.

A leftover anvil on port 18545 makes `tests/evm.ts` refuse to start: `pkill -f "anvil --port 18545"`.

## 6. Networks, addresses, environment

Solana **devnet** with Ethereum **Sepolia**. Checked with read-only calls on 5 December 2026.

| Item | Value |
|---|---|
| UMA Optimistic Oracle V3 (Sepolia) | `0xFd9e2642a170aDD10F53Ee14a93FcF2F31924944` |
| Wormhole core (Sepolia), Wormhole chain id | `0x4a8bc80Ed5a4067f1CCf107057b8270E0cC11A78`, `10002` |
| Bond token (Sepolia; on UMA's whitelist, final fee 0, anybody can `mint`) | `0x96d738c9Fd8Ab12d92ef215FE4cbd6A07F254799` (symbol "USDC", 6 decimals; not Circle's) |
| Wormhole core (Solana devnet) | `3u8hJUVTA4jH1wYAyUur7FFZVQ8H635K3tSHHF4ssjQ5`; guardian set 0, one guardian `0x13947Bd48b18E53fdAeEe77F3473391aC727C638` |
| Signed messages | `https://api.testnet.wormholescan.io/api/v1/vaas/10002/<emitter 32 bytes hex>/<sequence>` |
| TransferFeeOracle, the four programs, the market | **not deployed yet** |
| Existing devnet programs of `main` (do not touch) | core `Ab4UMHF7KPQzMUBohN7LzNYAADgcGCVFdvtgJFjeeizN`, LimitMatcher `CbDikqAgJQtiWE1epmemXPiUXCYjnJNoXMwZwAwEjVoa` |

UMA's dispute vote on Sepolia is a real voting contract with test voters. A dispute there cannot be decided by us.

Environment variables added (all documented in `.env.example`):

| Variable | Use |
|---|---|
| `TRANSFER_FEE_ORACLE` | Contract address. Required for `pnpm bootstrap` off localnet; the feed is bound to it for good |
| `EVM_RPC_URL`, `EVM_PRIVATE_KEY` | The relay's EVM endpoint and account (gas and bonds) |
| `EVM_FROM_BLOCK` | First block to scan for assertions on the first start (printed by `pnpm deploy:evm`) |
| `EVM_POLL_MS` | Relay interval, default 10,000 |
| `WORMHOLE_PROGRAM`, `WORMHOLE_EMITTER_CHAIN`, `WORMHOLESCAN_API` | Defaults: devnet core, 10002, testnet Wormholescan |
| `ORACLE_LIVENESS_SECONDS`, `ORACLE_BOND`, `ORACLE_CONSISTENCY_LEVEL` | Only for `pnpm deploy:evm`. Defaults 7200, 1000, 200 |
| `EVM_FORK_URL`, `ANVIL_PORT`, `ANVIL_BIN`, `LOCALNET_RPC_PORT` | Local runs |

### Test wallets

Created for this work. Unfunded when last checked. The key files exist **only on the owner's machine**, in the
worktree `/Users/rojhat/Developer/ballmark-onchain-oracle`; they are git-ignored. In a fresh clone, create new ones.

| Wallet | Address | Key file | Needs |
|---|---|---|---|
| Solana devnet admin | `CMnLFidBq7yc4DkHgjitUPr7SqjqqwXUgFUP8YXiXeLa` | `.keys/devnet-admin-keypair.json` | 6 SOL |
| Sepolia | `0x18905069adE333C79F444f6a7B070A88D6953CB6` | `.keys/evm-test-key` (one line, hex) | 0.1 ETH |

Why 6 SOL: about 1 SOL stays in the four programs, about 1 more is needed while deploying, the test faucet gives
SOL only while the admin holds 3 SOL (`FAUCET_ADMIN_RESERVE_LAMPORTS`), the test users get 0.05 SOL each. The
public devnet airdrop was rate-limited. The owner offered devnet SOL, Sepolia ETH and a private devnet RPC URL.

## 7. Public network run (not done)

Use a separate data directory so that no record of `main`'s devnet deployment is read or written.

```bash
export BALLMARK_DATA=data/devnet ADMIN_KEYPAIR=.keys/devnet-admin-keypair.json
export SOLANA_RPC_URL=<private devnet endpoint> PUBLIC_RPC_URL=https://api.devnet.solana.com
export EVM_RPC_URL=<Sepolia endpoint> EVM_PRIVATE_KEY=$(cat .keys/evm-test-key)
export GUARDIAN_TICK_MS=4000 INDEXER_POLL_MS=5000 E2E_POLL_MS=3000 E2E_TIMEOUT_MS=1800000
# on a public devnet endpoint also: RPC_MAX_RPS=3 DEPLOY_PARALLEL=2

ORACLE_LIVENESS_SECONDS=120 pnpm deploy:evm     # prints TRANSFER_FEE_ORACLE and EVM_FROM_BLOCK; export both
pnpm test:e2e                                   # deploys the four programs, creates its own market, full flow
```

Off localnet `tests/e2e.ts` uses Sepolia itself, waits the real challenge period, fetches the signed message from
Wormholescan, and leaves out the dispute section. Never run `REDEPLOY_PROGRAMS` or any upgrade against the
addresses of `main`'s deployment.

For a market that stays up: `pnpm deploy:evm` (default 7,200 s), `pnpm bootstrap "Player"`, `pnpm guardian`, then
the opening auction, as in `docs/ORACLE.md`.

First-time-on-public-network risks, none tested yet:

1. `postVaa` against the devnet Wormhole core with the real guardian's signature. Locally the same binary verified
   the test key. `src/oracle/wormhole.ts` assumes `Chain.send` puts exactly one compute-budget instruction first
   (the secp256k1 instruction index is 1).
2. How long Wormholescan needs to serve the message at consistency level 200.
3. Gas estimation and nonces on real Sepolia. `EvmOracle` disables the provider's response cache for this.
4. `eth_getLogs` range limits of the EVM endpoint. The relay asks for 2,000 blocks per query, 10 queries per poll.
5. Faucet and rate limits of the devnet endpoint (see "Devnet" in `README.md`).
6. A dispute on Sepolia: can be raised (`pnpm uma dispute`), stays undecided. Expected: the claim stays
   `UNDER_REVIEW`, nothing reaches Solana.

## 8. Guardian: restart, recovery, operations

Services that must run for a live market:

| Service | Needs |
|---|---|
| `pnpm guardian` (one process per market: cranks, keeper, relay, indexer, HTTP API) | Admin keypair with SOL; `SOLANA_RPC_URL`, `PUBLIC_RPC_URL`; for the relay `EVM_RPC_URL`, `EVM_PRIVATE_KEY` with Sepolia ETH and bond tokens (`pnpm uma mint`), `TRANSFER_FEE_ORACLE`; `ADMIN_TOKEN` |
| Web app | The guardian's API |

- **A crank at least every 9,000 slots** (about an hour), or the core refuses trades (error 106) until the next
  crank. The guardian sends one every 150 slots. Anybody can send it.
- **During a walk the feed must be touched within 150 slots**, or the walk pauses. The guardian touches with every step.
- **State on disk**, in `BALLMARK_DATA`: `store.<cluster>.<market>.sqlite` (guardian state incl. `opened`,
  `opening`, `fixing`, `deficitReset`; indexed history), `transfer-claims.<cluster>.<market>.json`,
  `evm-cursor.<cluster>.<market>.json`, `deployment.<cluster>.json`, `programs.<cluster>.json`. Keep the directory.
- **Restart.** The guardian reads its state and the feed and continues: a walk continues from the feed's price; an
  assertion continues from its on-chain state; the event scan continues from the cursor. Restarts around a deficit
  reset are tested (`test:recovery`). A restart in the middle of a walk follows from the design but has no test of
  its own.
- **Lost data directory.** The guardian no longer knows that the market was opened (`state.opened`), as on `main`.
  Not handled; restore the directory.
- **Without the relay** the guardian still carries out a fee that somebody else relays.
- **Second instance.** The lock file works per data directory only, as on `main`.

## 9. Remaining work

| # | Task | Notes |
|---|---|---|
| 1 | Public network run (section 7) | Record transaction signatures and the result file `results/e2e-devnet.md` |
| 2 | Browser tests | `web/e2e/fixing.spec.ts` and `web/e2e/transfers.spec.ts` click "Start review" and "Approve" and expect texts that no longer exist. New flow: "Submit to UMA" opens the dialog "Submit this transfer fee to UMA?", checkbox, button "Assert €… on UMA". The guardian in those tests needs an EVM link (see `tests/e2e.ts` for the fork setup), or the tests should deliver a fee with `deliverTestFee` |
| 3 | Web: show an assertion that waits on UMA on the market page | Today the banner (`FixingBanner`) appears only in phase `FIXING_CARRYING`. `GET /state.activeClaimId` and `TransferClaimView.uma` (challenge end, disputed) have the data. The branch `review` of `FixingBanner` and the `FIXING_UNDER_REVIEW` / `FIXING_APPROVED` cases in `web/src/lib/market.ts` are now unreachable |
| 4 | Web: unused pieces | `carrySteps` is still used for the summary. Check `AdminPage` for leftovers of the approval flow |
| 5 | `GET /config` does not publish the oracle addresses or the contract address | Add an optional `oracle` field if the web should link to them; the web decoder must accept it |
| 6 | `README.md` "Devnet" section and "Status" still describe `main`'s deployment | Update after the public run |
| 7 | Decide the admin key's future | It can still replace the oracle authority (core `UpdateMarketAuth` role 1) and upgrade the programs |

## 10. Integration and merge

- `main` had no commit after the branch point `468e8d5` when this was written; no other local branch was ahead of
  `main`. If `main` has moved, conflicts are most likely in `src/guardian/guardian.ts`,
  `src/guardian/transfer-oracle.ts`, `src/deployment.ts`, `tests/e2e.ts`, `README.md` and `web/src/pages/AdminPage.tsx`.
- Anything on `main` that calls `AdminApprovalOracle`, `followerStep`, `carryStep`, `d.oracle.publicKey` or expects
  phases `FIXING_UNDER_REVIEW` / `FIXING_APPROVED` must be adapted.
- `programs/SHA256SUMS` has four lines. The core and LimitMatcher checksums are unchanged, so the patch
  simplification of PR #1 is intact.
- Merging does not change any deployment. The devnet deployment of `main` keeps running its old market with the
  old guardian only from a checkout of the old code: this version refuses that market's deployment record.
- Do not force-push. Do not upgrade the existing devnet programs without the owner's approval.

## 11. Authorities, assumptions, limitations

The full tables are in `docs/ORACLE.md` ("Trust assumptions", "Known limitations") and `programs/README.md`
("Administrative authorities"). The points that matter most:

- No key signs prices. The admin key is still fully trusted: it can replace the oracle authority, close the market,
  wind it down, set the opening price of a closed empty market, and upgrade all four programs.
- A false assertion that nobody disputes within the challenge period becomes a fixing. A later true assertion is
  the only correction.
- The Wormhole guardians (one key on testnet) can sign any fee. A bug in the Wormhole core program would allow the same.
- The asserted fee is public for the whole challenge period; resting orders near the old mark can be taken.
- Nothing is audited. Upstream's proofs do not cover patch 0002 or FixingFeed.
- The patched EwmaOracle must only be used with the patched core.

## 12. Not in this branch

Earlier research (proof of concept, notes on UMA, Wormhole and alternatives) is on the local, unpushed branch
`research/onchain-oracle` in `/Users/rojhat/Developer/ballmark-oracle`. It is not needed to continue; everything
that the implementation relies on is in this file and in `docs/ORACLE.md`.
