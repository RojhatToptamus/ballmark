# On-chain programs

Ballmark deploys four programs, written in Lean 4 and compiled to sBPF v3 by
[lean-svm](https://github.com/aeyakovenko/lean-svm). Three are built from
[percolator-lean](https://github.com/aeyakovenko/percolator-lean) with a patch applied; the fourth is Ballmark's own.

| Program | Upstream module | Size | SHA-256 |
|---|---|---|---|
| `percolator.so` | `Percolator.Program` | 93,736 B | `82ef84a3…9da301f` |
| `limit_matcher.so` | `Percolator.LimitMatcher` | 14,752 B | `e28d40c4…2a4229` |
| `ewma_oracle.so` | `Percolator.EwmaOracle`, from a later upstream commit, patch 0002 | 21,712 B | `2b3af15d…7cf9c7` |
| `fixing_feed.so` | none: `programs/oracle/FixingFeed.lean` | 5,240 B | see `SHA256SUMS` |

`ewma_oracle.so` computes every mark update; its program address is each market's oracle authority.
`fixing_feed.so` owns the price feed it reads. `docs/ORACLE.md` describes both.

Full checksums are in `SHA256SUMS`. The binaries are not committed.

The live devnet deployment runs these binaries. On 6 December 2026 the program data of the core
`4wgFUSYLAbGezLQGxkyrrh6gY1EjSxDFSBUsitsLZQfG`, the LimitMatcher `BvwH5v1QExiVNc63JiuetggW7Y47qPQTqWSd5RFE66Aw`, the
EwmaOracle `8aRF1opBjUcqbYhCYaNtsM45PhpHsTZpCzTfzNgrdqS2` and FixingFeed `5V6cPHvyKvuNVSXLkQkDx1tbzc7zekJVH1PJpzCfQq7T`
matched `SHA256SUMS`. An earlier deployment (core `Ab4UMHF7KPQzMUBohN7LzNYAADgcGCVFdvtgJFjeeizN`, LimitMatcher
`CbDikqAgJQtiWE1epmemXPiUXCYjnJNoXMwZwAwEjVoa`) runs a previous build of the core, `9c6722fe…bc56e0` (95,232 B), with
the changes C3, C4b and C5b that this version removes. The app does not use it.

## Build

```bash
bash programs/build.sh     # or: pnpm build:programs
```

The script installs elan (the Lean toolchain manager) into `programs/.build/` unless `lake` is already on
`PATH`. It clones the pinned repositories (percolator-lean at two commits), applies the patches, compiles the four modules
and verifies the checksums. A clean build takes about five minutes on an Apple-silicon laptop and needs roughly 4 GB of disk.
The build is deterministic: a clean-room run reproduced both checksums.

| Input | Pin |
|---|---|
| percolator-lean (core, LimitMatcher) | `9431d6216fa59b9db422c14d8bc6898253835937` |
| percolator-lean (EwmaOracle; the module does not exist at the core's commit) | `9a1eedf4285f593803e10bd2cf5faa428c255b71` |
| lean-svm | `8abb4ca1c14082a67390cc28200eed3ff230c3d0` |
| Lean | 4.36.0 (`lean-toolchain` of both repositories) |
| Runtime | sBPF v3, needs Agave ≥ 4.4.1 (tested with 4.4.2) |

## What patch 0002 changes (EwmaOracle)

`patches/0002-ewma-oracle-impact-fee-budget.patch` changes one check in `handleInitEwmaOracle`. Upstream accepts an
oracle only if the market's fees make self-trading unprofitable with a slow mark (`evBudgetOkU64`); the product's
parameters fail that check at every horizon. The patch also accepts a market whose price-impact fee (core patch C5,
stored in `Market.maxInsDrawBps`) is 100% and whose oracle horizon is at least the premium decay. The oracle then
moves the mark exactly as the guardian's follower did. **The patched oracle is safe only with the patched core**: on
an upstream core the field has another meaning and no impact fee exists. Upstream's proofs of the oracle do not cover
this alternative.

## What the patch changes

`patches/0001-ballmark-core-and-limitmatcher.patch` (173 lines of diff, two files). Every changed place in the source
carries a `PATCH` comment.

| Id | Where | Change | Why |
|---|---|---|---|
| C1 | `StartWindDown` | A caller other than the market admin can wind a market down only after `maxStaleness` plus 6,480,000 slots (about 30 days) without an oracle update. Upstream: right after `maxStaleness`. | A one-hour oracle outage must pause the market, not let anyone close every position. |
| C2 | `UpdateMarketAuth` role 2, Reopen | A wound-down market with no open interest, no legs and no unpaid profit returns to `Active`. Deficit mode and the premium are cleared, and the oracle counts as fresh. `maxOi` does not change. | One market per player: a deficit reset must not end the market. The guardian sends `maxOi = 1` and Reopen in one transaction, so the market stays closed until a new opening auction. |
| C4 | `UpdateMarketAuth` role 3, SetMaxOi | `maxOi` can change at any time while the market is `Active` or `WindDown`. The instruction is exactly 10 bytes. | The closed state before an opening and during a fixing, and a nominal open-interest cap that follows the mark. |
| C5 | `updatePremiumEwma`, trade modes 0, 2 and 3 | Price-impact fee: the side that pays the execution-price spread also pays `impactBps` of the mark-to-market its trade will create (open-interest notional × growth of abs(premium)). The rate is stored at `CreateMarket` in the otherwise unused `Market.maxInsDrawBps` and cannot change afterwards. The fee goes where trade fees go. | Makes moving the mark with self-trades cost about as much as it can gain. |
| Roles | `UpdateMarketAuth` | Only role 1 rotates `oracleAuth`. Upstream rotates it for every role other than 0. Every role other than 0, 1, 2 and 3 now fails with 103. | Removed roles must fail, not rotate the oracle authority. |
| LM | LimitMatcher `FillOrders` | The LP portfolio being settled must be a Percolator portfolio owned by the book's owner. Error 111 otherwise. | Upstream lets any portfolio that points its `matcherCtx` at someone else's book consume that book's orders. |

Removed after the independent review of 4 December 2026:

| Id | What it did | Why it is gone |
|---|---|---|
| C3 | Mode 0 liquidation (auto-deleveraging) needed equity below half the maintenance margin. | Nobody runs takeovers, so it only delayed liquidation and halved the keeper's margin before a bankruptcy. Both native modes now use the upstream threshold: equity below the maintenance margin. |
| C4b | `SetParams` changed margins, fees, staleness and the exit window of an empty market. | No client used it. The 74-byte form now fails with `InvalidInstructionData`. |
| C5b | `SetImpact`, role 4, changed the impact-fee rate at any time. | No client used it. Role 4 now fails with 103. |

## Administrative authorities

| Holder | Power | When |
|---|---|---|
| Market admin (the admin key) | Transfer or burn the market admin (role 0). Rotate `oracleAuth` (role 1). Reopen (role 2). Set `maxOi` (role 3). Start a wind-down. | Any time, except Reopen: only in `WindDown`, with no positions and no unpaid profit |
| `oracleAuth` (the EwmaOracle program's address; no key) | Move the mark by at most 3% per update (1.5% in consecutive slots), and to any price on an empty market. The program does so only by its own rule: along the trade premium, or toward the feed's price while the feed is fresh. Anybody can send its crank | While the market is `Active` |
| Feed admin (the admin key) | Set the feed's price (`Open`) | Only while the market is closed (`maxOi = 1`) and holds no position above one raw unit per side |
| Dex admin (the admin key) | Change the market creation fee, rotate the Dex admin, sweep the protocol surplus (trade and impact fees) to the fee vault | Any time |
| Upgrade authority (the admin key) | Replace any of the four programs | Any time |
| Book owner | Place and cancel the orders of the own LimitMatcher book | Any time |

Fixed at `CreateMarket` and never changed by any instruction: margins, fees, the impact rate, the trade band,
`maxStaleness`, `exitWindow`, `minMm`, `fundingCfg` and the reward settings.

Anyone can, without any key: liquidate a position below its maintenance margin in either mode, wind a market down
after the C1 silence, and close a leg whose side has no open interest left (`ClearDeadLeg`, while the market is Active
or in `WindDown`). After the exit window of a `WindDown`, anyone can also close the remaining pairs (`ForceClosePair`).
Then anyone can send `ResolveMarket` on the empty market. That ends the market for good: Reopen
needs `WindDown`, and a resolved market only pays out claims (`ClaimResolved`, also permissionless). The guardian's
deficit reset sends its last steps in separate transactions, so a third party can resolve the market between them.

`maxOi = 1` is not a complete halt: it is one raw unit, so an empty market still accepts a position of
0.000001 units. It blocks every trade that raises open interest above that. It does not block closes, hand-offs of
existing positions (trade modes 2 and 3) or withdrawals of free collateral.

## Proof status

Upstream ships machine-checked proofs for the unpatched source. `bash programs/check-proofs.sh` (after `build.sh`,
about five minutes) builds every proof file, all 85 Lake jobs, against the patched source with
`proofs/c1-proof-repairs.patch` applied:

- `handleStartWindDown_enforces_staleness_or_admin` in `HandlerProofs.lean`: a helper inside the proof restates the
  old wind-down condition. The repair restates it with the C1 condition. The theorem statement is unchanged.
- `handleStartWindDown_stale_progress` in `LivenessProofs.lean`: upstream proves that anyone can wind down a stale
  market whose admin is burned. With C1 that holds only after 6,480,000 more slots, so the repair adds that as a
  hypothesis. This is a weaker guarantee than upstream's.

Without the repair patch those two theorems fail and nothing else does. No other theorem changes. Removing C3 restored
`handleLiquidate_safety_post_fee_and_deadlock_free` without any repair.

What this does not cover: apart from the market-admin signature, no theorem states anything about Reopen, SetMaxOi,
the role rule, the impact fee or the LimitMatcher ownership check. The signature is covered because the upstream
theorem `handleUpdateMarketAuth_requires_mkt_admin_signer` unfolds the whole patched handler and still builds, so every
successful `UpdateMarketAuth`, Reopen and SetMaxOi included, is signed by the market admin. The proofs are about the Lean source. The compiled sBPF also depends on the lean-svm
compiler. `build.sh` does not run the proofs. The patched programs are not formally verified and have not been
audited.

## Tests

Two suites on a local validator test this patch. `pnpm test:programs` covers the roles, the oracle rotation, both
liquidation modes, the impact fee, the LimitMatcher ownership check and `maxOi = 1`. `pnpm test:recovery` covers the
guardian-driven deficit recovery with ForceClosePair, an interrupted fixing, resting orders and restarts. The main
README lists the other suites.
