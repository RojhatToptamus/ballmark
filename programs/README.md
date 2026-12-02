# On-chain programs

Ballmark deploys two programs, both built from [percolator-lean](https://github.com/aeyakovenko/percolator-lean)
(Lean 4 compiled to sBPF v3 by [lean-svm](https://github.com/aeyakovenko/lean-svm)) with one patch applied.

| Program | Upstream module | Size | SHA-256 |
|---|---|---|---|
| `percolator.so` | `Percolator.Program` | 95,232 B | `9c6722fe…bc56e0` |
| `limit_matcher.so` | `Percolator.LimitMatcher` | 14,752 B | `e28d40c4…2a4229` |

Full checksums are in `SHA256SUMS`. The binaries are not committed.

## Build

```bash
bash programs/build.sh     # or: pnpm build:programs
```

The script installs elan (the Lean toolchain manager) into `programs/.build/` unless `lake` is already on
`PATH`, clones the two pinned repositories, applies the patch, compiles the two modules and verifies the
checksums. A clean build takes about five minutes on an Apple-silicon laptop and needs roughly 4 GB of disk.
The build is deterministic: a clean-room run reproduced both checksums.

| Input | Pin |
|---|---|
| percolator-lean | `9431d6216fa59b9db422c14d8bc6898253835937` |
| lean-svm | `8abb4ca1c14082a67390cc28200eed3ff230c3d0` |
| Lean | 4.36.0 (`lean-toolchain` of both repositories) |
| Runtime | sBPF v3, needs Agave ≥ 4.4.1 (tested with 4.4.2) |

## What the patch changes

`patches/0001-ballmark-core-and-limitmatcher.patch` (199 lines of diff, two files).

| Id | Where | Change | Why |
|---|---|---|---|
| C1 | `StartWindDown` | A non-admin may wind a market down only after `maxStaleness` plus 6,480,000 slots (about 30 days) without an oracle update. Upstream: right after `maxStaleness`. | A one-hour oracle outage must pause the market, not let anyone close it for good. |
| C2 | `UpdateMarketAuth` role 2, "Reopen" | A wound-down market with no open interest, no legs and no unpaid profit returns to `Active`; deficit mode and the premium are cleared. | One market per player for the whole career: a reset must not end the market. |
| C3 | `Liquidate` mode 0 | ADL liquidation needs equity below half the maintenance margin, or bankruptcy. Between the full and the half maintenance margin only a takeover (mode 1) is allowed. | Do not shrink the winning side while someone may still take the position over. |
| C4 | `UpdateMarketAuth` role 3, "SetParams" | `maxOi` can change at any time. Margin, fee and timing parameters can change only while the market is completely empty. | A nominal open-interest cap that follows the mark; `maxOi = 1` is the "no new positions" switch. |
| C5 | `updatePremiumEwma`, `tradeCore`, `UpdateMarketAuth` role 4 | Price-impact fee: the side that pays the execution-price spread also pays `impactBps` of the mark-to-market its trade will create (`OI notional × growth of abs(premium)`). The rate is stored in the otherwise unused `Market.maxInsDrawBps`; role 4 changes it. The fee goes where trade fees go. | Makes moving the mark with self-trades cost about as much as it can gain. |
| LM | `LimitMatcher` `FillOrders` | The LP portfolio being settled must be a Percolator portfolio owned by the book's owner. | Upstream lets any portfolio that points its `matcherCtx` at someone else's book consume that book's orders. |

All admin roles require the market admin's signature.

## Proof status

Upstream ships machine-checked proofs for the unpatched source. With the patch applied, three theorems in
`Percolator/HandlerProofs.lean` no longer compile:

- `handleStartWindDown_enforces_staleness_or_admin`
- `handleLiquidate_safety_post_fee_and_deadlock_free`
- `creditTradeFee_stock_and_split` (timeout)

`LivenessProofs` and `BountyProofs` depend on that file and were not checked. `build.sh` compiles only the
program modules and does not run the proofs. The patched programs are therefore **not** formally verified.
