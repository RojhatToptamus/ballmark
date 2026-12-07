# The on-chain oracle and verified transfer fees

Hackathon prototype. Nothing here is audited.

## In short

- The mark price is computed on-chain. The market's oracle authority is a program address, so **no key can set the
  mark**. The guardian no longer holds an oracle key.
- Between transfers the mark follows the market's own trades, at the same speed and with the same price-impact fee
  as before.
- An official transfer fee reaches the mark only after **UMA's Optimistic Oracle** has settled it as true and a
  **Wormhole** message has carried it to Solana. The guardian relays; it cannot change what it relays, and anybody
  else can relay in its place.
- The financial mechanism is unchanged: 1x, trade band, impact fee, liquidation with ADL, deficit reset, opening
  auction.

## Components

| Component | Where | Source | Role |
|---|---|---|---|
| Core, LimitMatcher | Solana | percolator-lean + patch 0001 (unchanged by this work) | Collateral, trades, PnL, liquidation |
| **EwmaOracle** | Solana | percolator-lean at a later commit + patch 0002 (one changed check) | Computes every mark update. Its address is the market's `oracleAuth` |
| **FixingFeed** | Solana | `programs/oracle/FixingFeed.lean` (ours, 200 lines) | The price feed EwmaOracle reads. Accepts verified fees and opening prices |
| Wormhole core | Solana, EVM | Wormhole, as deployed | Signs a message on the EVM side, verifies it on Solana |
| Optimistic Oracle V3 | EVM | UMA, as deployed | Challenge period, disputes, vote |
| **TransferFeeOracle** | EVM | `evm/src/TransferFeeOracle.sol` (ours, 130 lines) | Turns a fee into a UMA assertion; publishes a verified fee to Wormhole |
| Guardian | off-chain | `src/guardian/` | Sends cranks, runs the keeper, relays, holds the market admin key |

Networks: Solana **devnet** with Ethereum **Sepolia**. Both UMA (Optimistic Oracle V3
`0xFd9e2642a170aDD10F53Ee14a93FcF2F31924944`) and Wormhole (core `0x4a8bc80Ed5a4067f1CCf107057b8270E0cC11A78`,
Wormhole chain 10002; Solana devnet core `3u8hJUVTA4jH1wYAyUur7FFZVQ8H635K3tSHHF4ssjQ5`) are deployed there.

## How the mark moves

EwmaOracle has one permissionless instruction, `Crank`. Each crank sends one `UpdateOracle` to the core, signed by
the program's own address:

- **Feed stale** (the normal state): the mark moves by `mark × premium × min(dt, D) / D`, with `D = 4,800` slots.
  The premium is the core's own average of how far trades executed from the mark. This is the rule the guardian
  used to compute off-chain; the numbers are identical.
- **Feed fresh** (a price was set within the last 150 slots): the mark steps toward the feed's price, at most 3% per
  update. An empty market jumps in one step. Trades do not move the mark while the feed is fresh.

Upstream EwmaOracle refuses the product's parameters, because it protects against self-trading with a very slow
mark. Patch 0002 adds one alternative to that check: the core's price-impact fee at 100%, which is the product's
existing protection. **Use this oracle only with the patched core**; on an unpatched core the fee does not exist.

The feed's price changes in two ways only:

| Instruction | Who | Condition |
|---|---|---|
| `Publish` | anybody | A message verified by the Wormhole core program, sent by the TransferFeeOracle contract fixed at market creation, for this market, newer than the last fee applied |
| `Open` | the admin fixed at market creation | The market is closed (`maxOi = 1`) and holds no position above one raw unit per side |

`Touch` (anybody) keeps the feed fresh while the mark has not reached the price, and ends the fixing when it has.

## Lifecycle of a transfer fee

| # | Step | Who | Where | Effect on the market |
|---|---|---|---|---|
| 1 | **Proposal.** Fee, source and official document are stored. Status `PROPOSED` | anybody, `POST /fixings` | guardian | None |
| 2 | **Assertion.** The fee is asserted on UMA with a bond. Status `UNDER_REVIEW` | the operator (`POST /fixings/:id/review`), or anybody directly on the contract (`pnpm uma assert`) | Sepolia | None |
| 3 | **Challenge period.** Anybody can dispute on UMA with an equal bond | anybody | Sepolia | None. The market is open; trades move the mark as usual |
| 3a | **Dispute.** The assertion waits for UMA's vote. True: continue at 4. False: status `REJECTED`, the asserter loses the bond | UMA's voters | Sepolia / Ethereum | None |
| 4 | **Settlement.** After the period (or the vote) UMA records the result. Status `APPROVED`. From here the fee is **eligible for publication** | anybody; the guardian does it | Sepolia | None |
| 5 | **Publication.** `publish` sends one Wormhole message with market, fee, assertion time and assertion id | anybody; the guardian does it | Sepolia | None |
| 6 | **Delivery.** The Wormhole guardians sign. The signed message is posted to the Wormhole core on Solana and handed to the feed (`Publish`) | anybody; the guardian does it | Solana | **EwmaOracle starts using the fee**: from the next crank the mark steps toward it. Status `CARRYING` |
| 7 | **Fixing.** The guardian closes the market to new positions (`maxOi = 1`), cranks every two slots, and runs the keeper after every step: losses are settled, positions below their maintenance margin are liquidated | guardian (cranks: anybody) | Solana | Every open position gains or loses `quantity × step` |
| 8 | **End.** The mark equals the fee. `Touch` ends the fixing, the guardian restores the open-interest cap. Status `DONE` | guardian | Solana | The market is open at the new price |
| 9 | **Internal pricing resumes** 150 slots (about one minute) after the end, when the feed is stale again | nobody | Solana | Trades move the mark again |

Rules that follow from the programs:

- An unverified fee never touches the mark. Steps 1 to 5 change nothing on Solana.
- Several assertions can be open at once. The feed applies verified fees in the order of their assertion times;
  an older one that arrives late is refused. A fee that arrives during a fixing replaces the target.
- A wrong fee that nobody disputed can only be corrected by a later true assertion.
- If the guardian is down, anybody can do steps 4 to 6 and crank. The fixing then runs with the market open and
  without the guardian's keeper. Liquidations are permissionless too.
- A fixing that arrives while the market is closed (before its opening, or after a deficit reset) runs on the
  closed market. The opening auction comes afterwards.

## What the guardian still does, and with which authority

| Duty | Authority needed |
|---|---|
| Crank the oracle (follower update while there is premium, a heartbeat otherwise) | none |
| Keeper: refresh, liquidate | none |
| Relay: assert for the operator, settle, publish, deliver | none on the result; an EVM account that pays gas and posts bonds |
| Open-interest cap: follow the mark; close for a fixing; restore | market admin |
| Opening auction: clear the resting orders, set the price in the feed (`Open`) | feed admin (the same key) |
| Deficit reset: wind-down, Reopen | market admin |
| Indexer and HTTP API | none |

Removed from the guardian: the oracle key, the follower formula, the carry steps, the decision whether a fee is true.

## Parameters

| Parameter | Value | Why |
|---|---|---|
| Oracle horizon | 4,800 slots, equal to the premium decay | The mark follows trades as before |
| Feed freshness (`maxFeedAge`) | 150 slots | The guardian touches the feed with every step of a fixing; one minute of tail afterwards |
| Challenge period | 7,200 s (UMA's default). The live contract uses 300 s, the end-to-end test contract 120 s | Long enough to dispute in a demo. Use days, not hours, if real value depends on it |
| Bond | 1,000 test tokens | The asserter loses it if a dispute succeeds; the disputer gains half |
| Bond token on Sepolia | `0x96d738c9Fd8Ab12d92ef215FE4cbd6A07F254799` | On UMA's whitelist; anybody can mint it |
| Escalation manager | none | Standard UMA: its vote decides a dispute |
| Wormhole consistency level | 200 (sign at once) on Sepolia | Fast tests. Use "finalized" where reorganisations matter |

All of them are fixed when the contract is deployed or the market is created. None can be changed later.

## Deployment

Requirements beyond the README's: [Foundry](https://book.getfoundry.sh) (`forge`, and `anvil` for the local run).

### Local

```bash
pnpm build:programs && pnpm build:evm     # four Solana programs, one EVM contract
pnpm install:wormhole                     # once: the Wormhole core program, copied from devnet into .tools/
pnpm localnet                             # terminal 1: validator with the Wormhole core loaded
pnpm test:e2e                             # terminal 2: starts anvil as a fork of Sepolia by itself
```

The local run uses the deployed UMA and Wormhole contracts through the fork. Three things are simulated: the
challenge period (the fork's clock is moved), UMA's vote (a mock decides the one dispute), and the Wormhole
guardians (one test key signs; the real Wormhole core program verifies it).

### Devnet and Sepolia

1. **Accounts.** A Solana keypair with about 6 devnet SOL (`ADMIN_KEYPAIR`) and an EVM account with about 0.1 Sepolia
   ETH (`EVM_PRIVATE_KEY`).
2. **EVM contract.** `EVM_RPC_URL=... EVM_PRIVATE_KEY=... pnpm deploy:evm`. It mints test tokens for bonds, deploys
   the contract and prints `TRANSFER_FEE_ORACLE` and `EVM_FROM_BLOCK`. Put both into `.env`.
3. **Programs and market.** `pnpm bootstrap "Player name"`. It deploys the four programs and creates the market with
   its oracle and feed. The feed is bound to `TRANSFER_FEE_ORACLE` for good.
4. **Guardian.** `pnpm guardian`, with `SOLANA_RPC_URL`, `PUBLIC_RPC_URL`, `EVM_RPC_URL`, `EVM_PRIVATE_KEY`,
   `TRANSFER_FEE_ORACLE` and `EVM_FROM_BLOCK` set.
5. **Open the market** with the opening auction (`POST /admin/open`), as before.
6. **A transfer.** Propose it (`POST /fixings`) and submit it (`POST /fixings/:id/review`), or assert it directly:
   `pnpm uma assert <market> <fee USD> "<player>" "<disclosure URL>"`.

A market created by an earlier version has a key as oracle authority. This version does not run it; create a new
market. Existing program deployments are not touched: the four programs get new addresses.

## Restarts and operations

The guardian keeps its state in `BALLMARK_DATA`: the SQLite store (opening, fixing, deficit reset, indexed history),
the claims file and the EVM event cursor. A restart reads them and the chain and continues; no manual step is needed.
`pnpm test:oracle-recovery` kills the guardian process (SIGKILL) and starts it again at each point of a fee's way:

| Restart during | What the new process does |
|---|---|
| The challenge period | Keeps the claim `UNDER_REVIEW`, sends no second assertion, settles after the period |
| Settlement and publication by somebody else | Finds the Wormhole sequence from the contract's event; publishes nothing again |
| Delivery, between the Wormhole post and `Publish` | Reuses the posted message and sends only `Publish` |
| The fixing, longer than the feed's freshness | Touches the feed and continues from the current mark; the keeper liquidates on the way |

Restarts around a deficit reset are covered by `pnpm test:recovery`. A crash right after the guardian sent its own
assertion, before it recorded it, is resolved on the next start: the event scan gives the assertion to its proposal
(the guardian's address, fee and evidence match), so the proposal cannot be bonded twice (`tests/unit/relay.test.ts`).
A delivered fee whose fixing the guardian did not see (finished by others, superseded before the next tick, or replaced
by an opening price) is closed as `DONE` or `REJECTED` from the feed.

`deploy/README.md` describes a deployment on one server with systemd and Caddy. `agents/` runs two test market makers
and two activity bots per market. They cancel their orders while a transfer claim is active, from its assertion to the
end of its fixing.

## Trust assumptions

| Who | Can do |
|---|---|
| Nobody disputing a false assertion in time | The false fee becomes a fixing. Positions gain and lose as if it were true |
| UMA's voters (and UMA's governance) | Decide a dispute either way |
| The Wormhole guardians (testnet: one key run by Wormhole; mainnet: 13 of 19) | Sign a message that the contract never sent, and so set any fee |
| A bug in the Wormhole core program on Solana | The same |
| The admin key | Market admin: close the market, start a wind-down, reopen, and **replace the oracle authority** through the core's `UpdateMarketAuth` (role 1). Feed admin: set the price of a closed market without positions. Upgrade authority of all four programs. Mint authority of the test token |
| Nobody cranking for 9,000 slots | Trading stops until the next crank. The market does not end (core patch C1) |
| Nobody relaying | The fixing does not happen |

Compared with before: the operator can no longer move the mark of a market with positions by signing a price, and
no longer decides whether a fee is true. The operator's admin key is still a full trust assumption, because it can
replace the oracle and upgrade the programs.

## Known limitations

1. **The challenge period is public.** Everybody sees the asserted fee before the mark moves. Resting orders near
   the old mark can be taken by traders who expect the fixing. The market closes to new positions only when the
   fixing starts.
2. **A fixing arrives late**: after the challenge period, against minutes with an administrator.
3. **A dispute on Sepolia needs UMA's test vote**, which this project cannot decide. Disputes are tested on the local
   fork only.
4. **One guardian relays.** Nothing replaces it automatically, although anybody can.
5. **The claim text is a first version.** UMA disputes are often about wording. Read
   `TransferFeeOracle.claimText` before using it for a real disclosure.
6. **The feed must be touched during a fixing.** If nobody touches it for 150 slots, the fixing pauses until
   somebody does.
7. **Leftover premium.** Premium from trades before a fixing is not cleared and moves the mark slightly after the
   fixing, as before.
8. **Two upstream commits.** The core stays on its pinned commit; the oracle is built from a later one. Upstream's
   proofs do not cover patch 0002 or FixingFeed.
9. **A fixing that others finish without `Touch` stays active in the feed.** `active` is cleared only by a `Touch` sent
   while the mark equals the fee. If cranks alone bring the mark there (for example while the guardian is down), the
   feed goes stale with `active` still set, internal pricing moves the mark away, and a later `Touch` (by anybody, or by
   the guardian after a restart) starts a new fixing to the same fee. The fee is still the latest verified one, so the
   positions are re-priced to it again. A program change would be needed to end the fixing at the first crossing.
10. **`Open` does not check that no fixing is active.** A fee delivered between the guardian's check of the feed and
    its `Open` transaction is overwritten by the opening price and can never apply. The guardian's own relay delivers
    only while no opening runs (`Guardian.serialized`); a fee that somebody else delivers in that moment is lost. A
    one-line program check would close this.
11. **Two true assertions in the same Sepolia block.** Both carry the same assertion time; the feed applies only the
    first that arrives, and the relay marks the other as superseded.
12. **Reorganizations on the EVM side.** The relay takes up an assertion only `EVM_CONFIRMATIONS` blocks (default 5)
    behind the newest block. A deeper reorganization can move an assertion that it already recorded; that claim then
    stays `UNDER_REVIEW`.
