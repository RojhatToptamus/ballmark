# Ballmark

Ballmark is a market on the transfer value of a football player. You take a long or short position on a player at 1x.
Between transfers, the price comes only from trades in the market. When the player moves for an officially disclosed
fee, the price walks to that fee, and open positions gain or lose with it. The market then stays open for the next
transfer.

- App: <https://ballmark.fun> (Solana devnet, test USDC)
- Documentation: <https://ballmark.fun/docs>
- Demo video: [placeholder, link to follow before the merge]

This is a test deployment. Test USDC has no value, and the live market is for a fictional player. The programs are not
audited and not formally verified. One operator runs the off-chain service and holds the admin key of the market.

<!-- Draft screenshots from the live app on 6 December 2026. Replace them when the USD prices are live. -->
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/market-dark.png">
  <img alt="The market page: the mark, its chart, the order book and the order ticket" src="docs/images/market-light.png">
</picture>

## The problem

Transfer fees are the one hard number in a footballer's value. Clubs, agents, journalists and fans argue about what a
player is worth, but no market tracks that value from one transfer to the next. The usual market designs do not fit:

- A perpetual future follows an external index through funding payments. A player has no spot price, and estimated
  valuations from websites or models are opinions that their publisher can change.
- A prediction market settles one question, such as "Will the player move this summer?", and then ends. It does not
  carry a view on the player's value from one transfer to the next.

Ballmark is for people who follow the transfer market and have a view on what a player will be sold for. It gives them
one market per player for the whole career, priced by its own trades and anchored to official fees.

## How Ballmark prices a player

The price of a market is the mark. It is in millions of the transfer fee: a mark of 5.00 means a fee of 5 million. One
unit of a position is worth the mark in test USDC. A long gains when the mark rises, and a short gains when it falls.
Positions are 1x: a long of 300 units at 5.00 needs 1,500 test USDC of collateral.

<!-- Live deployment: market count, currency and test accounts. Keep them in this paragraph only. -->
The live deployment has one market, for a fictional player. Its mark and its oracle are in euros: the UMA claim states
the fee in euros, and a mark of 5.00 means EUR 5 million. The operator runs a test market maker and two activity bots
on it.

Only two sources move the mark:

1. Trades. Between transfers, the mark follows the average premium at which new positions trade against the mark. It
   moves slowly, and a price-impact fee makes the side that pushes the price pay about as much as the move can earn.
2. Official transfer fees. A disclosed fee is asserted on UMA's Optimistic Oracle, carried to Solana by Wormhole, and
   then the mark walks to it.

The walk to a fee is the fixing. During a fixing:

- The market is closed to new positions. Holders can still close.
- The mark moves toward the fee by at most 3% per oracle update. Each position gains or loses with every step, so a
  position held through the whole walk gains or loses `quantity × (fee − mark)`.
- A position whose equity falls below its maintenance margin (20% of its value) is liquidated at the mark of that
  step. The opposite side then shrinks pro rata (auto-deleveraging, ADL). Those holders keep the profit earned so far
  but not the profit of the later steps on the part that was closed.

When the mark reaches the fee, the market opens again at the new price. Positions with enough collateral stay open.
At all times, profits are paid only from the losers' collateral. There is no insurance fund.

| | Typical perpetual future | Typical prediction market | Ballmark |
|---|---|---|---|
| Reference price | An external index, followed through funding payments | None until the event resolves | Only official transfer fees, which are rare |
| Leverage | Usually available | None: you pay the share price | 1x only |
| Expiry | No fixed expiry | Ends when the event resolves | No fixed expiry. A transfer re-prices positions and trading continues |
| Payout | Profit and loss as the price moves | A fixed amount per share for the winning outcome | Profit and loss as the mark moves, paid from the collateral of the other side |

## Why Solana

- The trading engine, [Percolator](https://github.com/aeyakovenko/percolator-lean), is a Solana program. It holds the
  collateral and does the accounting on-chain: margin, profit and loss, liquidation, auto-deleveraging and deficit mode.
- Every trader has a personal order book on-chain. A taker fills resting orders in one transaction with one signature.
- The design depends on many small transactions that anyone can send. The oracle update (the crank) runs about once a
  minute, and every two slots while the mark walks to a fee. The keeper settles and liquidates positions after each mark
  move. On Solana a slot is about 400 ms, and the base fee is 5,000 lamports (0.000005 SOL) per signature.
- Wormhole has a core program on Solana that verifies the signatures of the Wormhole guardians. A fee that UMA
  settles on Ethereum reaches the Solana program unchanged, whoever relays it.

## How it works

```mermaid
flowchart LR
  subgraph eth["Ethereum Sepolia"]
    tfo["TransferFeeOracle<br/>(Ballmark)"]
    uma["UMA Optimistic Oracle V3"]
    whe["Wormhole core"]
  end
  subgraph sol["Solana devnet"]
    whs["Wormhole core"]
    feed["FixingFeed<br/>(Ballmark)"]
    ewma["EwmaOracle<br/>(Percolator, patch 0002)"]
    core["Percolator core<br/>(patch 0001)"]
    lm["LimitMatcher<br/>(patch 0001)"]
  end
  subgraph off["Off-chain"]
    web["Web app"]
    guard["Guardian service"]
    agents["Test market maker<br/>and activity bots"]
  end
  wallet["Trader's wallet"]

  tfo -- "1 assert fee with bond" --> uma
  uma -- "2 settled as true" --> tfo
  tfo -- "3 publish fee" --> whe
  whe -. "4 signed message" .-> whs
  whs -- "5 verified fee" --> feed
  feed -- "target price" --> ewma
  ewma -- "mark update" --> core
  lm -- "fills" --> core
  wallet -- "signed trades" --> lm
  web --> wallet
  web -- "reads" --> guard
  guard -- "cranks, keeper, relay" --> sol
  guard -- "assert, settle, publish" --> eth
  agents -- "ordinary orders" --> lm
```

On Solana, four programs run the market:

- The Percolator core holds the collateral and keeps the accounts of the market.
- The LimitMatcher holds the personal order books.
- The EwmaOracle computes every mark update. The oracle authority of the market is the program's own address, so no
  key signs a mark update. Anybody can send its crank. The admin key can still replace the oracle authority (see
  [Known limitations](#known-limitations)).
- FixingFeed holds the price that the EwmaOracle walks toward. It accepts a fee only from a Wormhole message that the
  TransferFeeOracle contract of the market sent.

A transfer fee takes this path:

1. Anybody proposes a fee with the official disclosure document. A proposal changes nothing.
2. The TransferFeeOracle contract asserts the fee on UMA with a bond and a fixed claim text. Anybody can also assert
   directly on the contract.
3. UMA does not check the fee itself. During the challenge period (300 seconds on the live market), anybody can
   dispute the assertion with an equal bond. A disputed assertion waits for the vote of UMA's token holders.
4. If nobody disputes, or the vote confirms the fee, UMA settles the assertion as true. The contract then publishes
   the fee as a Wormhole message.
5. The Wormhole guardians sign the message. It is posted on Solana, and FixingFeed takes the fee.
6. The fixing runs as described in [How Ballmark prices a player](#how-ballmark-prices-a-player). The guardian
   cranks every two slots, and its keeper liquidates positions below their maintenance margin.

The guardian is the off-chain service of the operator. It sends the cranks and runs the keeper, the relay and the
opening auction. It also indexes the history and serves the HTTP API and a test faucet. The relay cannot change the
fee, because the Wormhole message carries it. Anybody can do each relay step, each crank and each liquidation in its
place.

The documentation explains each part in detail: [Trading](https://ballmark.fun/docs/trading),
[Liquidation and losses](https://ballmark.fun/docs/liquidation), [Transfer fees](https://ballmark.fun/docs/transfer-fees)
and [Protocol and trust](https://ballmark.fun/docs/protocol). [`docs/ORACLE.md`](docs/ORACLE.md) describes the oracle,
the fee lifecycle and the trust assumptions for developers.

## Try it

You need a Solana wallet set to devnet, or none: the app can create a test wallet that stays in your browser.

1. Open <https://ballmark.fun> and select Connect.
2. Select Get test funds. The faucet sends 10,000 test USDC, and 0.02 SOL once to a wallet with less than 0.01 SOL.
3. Select Create trading account. One transaction creates your portfolio and your order book.
4. Deposit test USDC as collateral.
5. Choose Long or Short and place an order. Before you sign, the ticket shows the fill price, the fees and the margin.
6. To exit, close the position in the Positions tab, then withdraw the test USDC.

[Get started](https://ballmark.fun/docs/get-started) has the same steps with the common errors.

The operator's test market maker and activity bots are ordinary clients with test funds and no special rights. Any
user can run the same code ([`agents/`](agents/)). The app labels their wallets and leaves their trades out of the 24-hour volume.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/phone-dark.png">
  <img alt="The market page on a phone" src="docs/images/phone-light.png" width="300">
</picture>

## Deployment

Solana devnet. Each address was read on-chain on 6 December 2026.

| Component | Address |
|---|---|
| Percolator core | [`4wgFUSYLAbGezLQGxkyrrh6gY1EjSxDFSBUsitsLZQfG`](https://explorer.solana.com/address/4wgFUSYLAbGezLQGxkyrrh6gY1EjSxDFSBUsitsLZQfG?cluster=devnet) |
| LimitMatcher | [`BvwH5v1QExiVNc63JiuetggW7Y47qPQTqWSd5RFE66Aw`](https://explorer.solana.com/address/BvwH5v1QExiVNc63JiuetggW7Y47qPQTqWSd5RFE66Aw?cluster=devnet) |
| EwmaOracle | [`8aRF1opBjUcqbYhCYaNtsM45PhpHsTZpCzTfzNgrdqS2`](https://explorer.solana.com/address/8aRF1opBjUcqbYhCYaNtsM45PhpHsTZpCzTfzNgrdqS2?cluster=devnet) |
| FixingFeed | [`5V6cPHvyKvuNVSXLkQkDx1tbzc7zekJVH1PJpzCfQq7T`](https://explorer.solana.com/address/5V6cPHvyKvuNVSXLkQkDx1tbzc7zekJVH1PJpzCfQq7T?cluster=devnet) |
| Market (fictional player) | [`2hEE1wYHcPwUBmuQuhVkfyUtfj8xGmu7cddqfHVKEz5A`](https://explorer.solana.com/address/2hEE1wYHcPwUBmuQuhVkfyUtfj8xGmu7cddqfHVKEz5A?cluster=devnet) |
| Price feed of the market | [`4VSDP9DS2JXhG9k6fTbbnfhhW3hyE4RgZ3SsrsW1Nhe1`](https://explorer.solana.com/address/4VSDP9DS2JXhG9k6fTbbnfhhW3hyE4RgZ3SsrsW1Nhe1?cluster=devnet) |
| Test USDC mint | [`5dtftpUUDaLJPVdtCEYot8o1zfP4HdbyzEKK1BiehtTi`](https://explorer.solana.com/address/5dtftpUUDaLJPVdtCEYot8o1zfP4HdbyzEKK1BiehtTi?cluster=devnet) |
| Wormhole core (Wormhole's deployment) | [`3u8hJUVTA4jH1wYAyUur7FFZVQ8H635K3tSHHF4ssjQ5`](https://explorer.solana.com/address/3u8hJUVTA4jH1wYAyUur7FFZVQ8H635K3tSHHF4ssjQ5?cluster=devnet) |

Ethereum Sepolia:

| Component | Address |
|---|---|
| TransferFeeOracle of the market (challenge period 300 s) | [`0xBF73a0EDd7495ad1dF3D16909417a17039623233`](https://sepolia.etherscan.io/address/0xBF73a0EDd7495ad1dF3D16909417a17039623233) |
| UMA Optimistic Oracle V3 (UMA's deployment) | [`0xFd9e2642a170aDD10F53Ee14a93FcF2F31924944`](https://sepolia.etherscan.io/address/0xFd9e2642a170aDD10F53Ee14a93FcF2F31924944) |
| Wormhole core (Wormhole's deployment) | [`0x4a8bc80Ed5a4067f1CCf107057b8270E0cC11A78`](https://sepolia.etherscan.io/address/0x4a8bc80Ed5a4067f1CCf107057b8270E0cC11A78) |

The bytes of the four deployed programs match [`programs/SHA256SUMS`](programs/SHA256SUMS), and
`pnpm build:programs` reproduces them from the pinned sources. The app reads the current addresses and risk parameters
from <https://ballmark.fun/api/config>.

## A transfer fee from UMA to Solana, transaction by transaction

The end-to-end test ran on devnet and Sepolia on 5 December 2026, with its own market and a test contract with a
120-second challenge period. A fee of EUR 10 million moved the mark from 5 to 10 in 24 oracle updates. One short
position was liquidated on the way, and the long side was reduced by auto-deleveraging. All 55 checks of the test
matched.

| Step | Chain | Transaction |
|---|---|---|
| Fee asserted on UMA with a bond | Sepolia | [`0xa9f979c2…625723e1`](https://sepolia.etherscan.io/tx/0xa9f979c2b5a2c61c31dc29b526614c2aed87298bcd17f867a9cca611625723e1) |
| Assertion settled as true after the challenge period | Sepolia | [`0xb5647463…05e3fca3`](https://sepolia.etherscan.io/tx/0xb56474630738de390ba497418579e92a8e4a90805b9c4fcc167f5dea05e3fca3) |
| Fee published as a Wormhole message | Sepolia | [`0xd91b3757…9cee61c2`](https://sepolia.etherscan.io/tx/0xd91b3757121f0b36d6ad647596c562d422702a081faae9d5ecf01bca9cee61c2) |
| Message signed by the Wormhole guardians | Wormhole | [VAA `10002/…2ad30e8a…/0`](https://wormholescan.io/#/tx/0xd91b3757121f0b36d6ad647596c562d422702a081faae9d5ecf01bca9cee61c2?network=Testnet) |
| Signed message posted to the Wormhole core on Solana | devnet | [`3R5oZSQo…DomJFQs`](https://explorer.solana.com/tx/3R5oZSQoEaojRGCixZHRRb3NaWqM33SczYc9C5gD72oYseMmxiuVoLMnsZjntytQk72pEjnijhmRwHvVJDomJFQs?cluster=devnet) |
| Fee taken by FixingFeed | devnet | [`59hT1B5u…Lt2KdLtDz`](https://explorer.solana.com/tx/59hT1B5uxHqZn5xyob72vQsU8uxvMaP6QfihgFhEod2aBLPVcrhYGNPdZeomEExmL8jeG5Tw8wkUr43NKrKgLtDz?cluster=devnet) |
| Liquidation during the walk, with auto-deleveraging | devnet | [`Dq4MMAGy…NuMvCJ3d`](https://explorer.solana.com/tx/Dq4MMAGykJXfEjR4W2aBuktQ5RQMzwgsuHuATAAG8F3amoxyXftfijR5h1XQfGqC6aPK7TSBLfp9x7NnuMvCJ3d?cluster=devnet) |
| Mark at the fee: the walk ends | devnet | [`5or5RLdF…ffXW1wG2`](https://explorer.solana.com/tx/5or5RLdFyz7GCnTgG3R8Sq2LtmT3nCUqZaXMs3zc55usUSn3YhNJNfV6YyQFobC1dhJKYtfJGN56pE1vffXW1wG2?cluster=devnet) |

The test contract is [`0x2ad30E8A…1D9560bB`](https://sepolia.etherscan.io/address/0x2ad30E8Aee5891584467EbC3dA543b8b1D9560bB)
and the test market is [`GgG9ShVd…YdKK9`](https://explorer.solana.com/address/GgG9ShVdDp5BXcUy5iywAqD5SYJyqxL3TMJTeZkYdKK9?cluster=devnet).
The player and the disclosure document of the test are fictional. The live market had no transfer fee when this README
was written.

## What Ballmark built and what it reuses

Ballmark builds on these existing projects:

| Project | What Ballmark uses | What Ballmark changed |
|---|---|---|
| [Percolator](https://github.com/aeyakovenko/percolator-lean) core | Collateral, trades, margin, liquidation, auto-deleveraging, deficit mode, wind-down | Patch 0001: a slower wind-down by strangers, reopen of an empty market, an adjustable open-interest cap, a price-impact fee, and a stricter role check |
| Percolator LimitMatcher | Personal order books | Patch 0001: an ownership check on fills |
| Percolator EwmaOracle | Mark updates from the trade premium and from a price feed | Patch 0002: one check also accepts the price-impact fee of the patched core |
| [percolator-cli](https://github.com/aeyakovenko/percolator-cli) | Account layouts, parsers and instruction builders of the core (three files in `src/percolator/`) | Nothing. The files are copied unmodified |
| [lean-svm](https://github.com/aeyakovenko/lean-svm) | Compiles the Lean programs to sBPF | Nothing |
| [UMA Optimistic Oracle V3](https://docs.uma.xyz/) | Assertions, challenge period, disputes and the vote | Nothing. Ballmark uses UMA's deployment on Sepolia |
| [Wormhole](https://github.com/wormhole-foundation/wormhole) | Messages from Sepolia to Solana | Nothing. Ballmark uses Wormhole's deployments |

[`programs/README.md`](programs/README.md) lists every change of the patches, the authorities they give, and the proof
status.

Ballmark wrote these parts during the hackathon (1 to 8 December 2026). [Placeholder: the owner confirms before the
merge whether any part existed earlier.]

- The market design: one perpetual market per player, priced by its own trades and re-priced to official transfer fees
  by a fixing on-chain.
- FixingFeed, a Solana program in Lean ([`programs/oracle/FixingFeed.lean`](programs/oracle/FixingFeed.lean)).
- TransferFeeOracle, a Solidity contract that asserts fees on UMA and publishes them to Wormhole
  ([`evm/src/TransferFeeOracle.sol`](evm/src/TransferFeeOracle.sol)).
- Patches 0001 and 0002, and a pinned, reproducible build of the four programs with checksums ([`programs/`](programs/)).
- A browser SDK for accounts, orders, fills, simulation and transactions ([`src/sdk/`](src/sdk/)).
- The guardian service: cranks, keeper, opening auction, relay, indexer, HTTP API and test faucet
  ([`src/guardian/`](src/guardian/)).
- The web app with trading, portfolio, transfers, an operator page and the documentation ([`web/`](web/)).
- The test market maker and activity bots ([`agents/`](agents/)).
- End-to-end tests that send real transactions, and the deployment with CI ([`tests/`](tests/), [`deploy/`](deploy/),
  [`.github/workflows/`](.github/workflows/)).

## Repository layout

| Path | Contents |
|---|---|
| [`programs/`](programs/) | Patches against Percolator, FixingFeed, the pinned build script and checksums |
| [`evm/`](evm/) | TransferFeeOracle (Foundry project) |
| [`src/sdk/`](src/sdk/) | Browser SDK, used by the web app, the agents, the scripts and the tests |
| [`src/guardian/`](src/guardian/) | The guardian service |
| [`src/oracle/`](src/oracle/), [`src/percolator/`](src/percolator/) | Clients of the oracle programs, Wormhole, the EVM contract, the core and the LimitMatcher |
| [`web/`](web/) | The web app (Vite, React, TypeScript) |
| [`agents/`](agents/) | Test market maker and activity bots |
| [`tests/`](tests/) | End-to-end tests and unit tests |
| [`deploy/`](deploy/) | Hosting on one server with systemd and Caddy |
| [`scripts/`](scripts/) | Local validator, installers, market creation, guardian runner |

## Run it locally

Requirements: Node.js 22.9 or later, pnpm, git, curl, bash, [Foundry](https://book.getfoundry.sh), and about 4 GB of
disk for the Lean toolchain.

Install the dependencies and build the programs and the contract:

```bash
pnpm install
pnpm build:programs
pnpm build:evm
pnpm install:agave
pnpm install:wormhole
```

`pnpm build:programs` downloads the pinned Percolator and lean-svm sources, applies the patches, builds the four
programs and compares their checksums. The first build takes about 5 minutes. `pnpm install:agave` downloads the Agave
validator into `.tools/`. `pnpm install:wormhole` copies the Wormhole core program from devnet into `.tools/`.

Run the checks that need no validator:

```bash
pnpm typecheck
pnpm test:unit
pnpm web:test
```

Start a local validator in a separate terminal. It runs until you stop it:

```bash
pnpm localnet
```

The validator listens on `127.0.0.1:8899`. If that port is in use, set `LOCALNET_RPC_PORT` for `pnpm localnet` and
the same address in `SOLANA_RPC_URL` for the commands that follow.

Then run the full end-to-end test in a second terminal:

```bash
pnpm test:e2e
```

The test deploys the programs, creates a market and starts the guardian. It also starts an Anvil fork of Sepolia
and takes a fee from the UMA assertion to the end of the walk. On an Apple-silicon laptop it took about 4 minutes. It
writes its report to `results/e2e-localnet.md`. The local run simulates three parts. The test moves the clock
of the fork past the challenge period, a mock decides UMA's vote, and one test key signs for the Wormhole guardians.

To use the web app on the local validator, start a demo market and the development server:

```bash
export ADMIN_USER=demo-operator ADMIN_PASSWORD='<a test password of at least 16 characters>'
pnpm demo:localnet --price 5000000
```

```bash
pnpm web:dev
```

[`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md) describes the HTTP API, the SDK, the operator account and a deployment
on devnet. [`deploy/README.md`](deploy/README.md) describes hosting on one server.

### Tests

Every test sends real transactions and reads every number from chain.

| Command | What it covers |
|---|---|
| `pnpm test:unit`, `pnpm web:test` | The SDK, the guardian, the agents and the web app, without a validator |
| `pnpm test:e2e` | Opening auction, trading, a fee from UMA through Wormhole, the walk, liquidation and ADL |
| `pnpm test:programs` | The patched programs: roles, both liquidation modes, the price-impact fee and the ownership check on fills |
| `pnpm test:deficit`, `pnpm test:recovery` | Deficit mode, the reset of the market and guardian restarts during it |
| `pnpm test:oracle-recovery` | A guardian restart at each step of a fee's path |
| `pnpm test:wallet` | Two wallets that use only the SDK, as the web app does |
| `pnpm web:e2e` | The web app in a browser (Playwright) against a local market |

CI runs these suites on each pull request that changes the code. It also rebuilds the programs, compares their
checksums and checks the upstream proofs when their inputs change. A merge to `main` deploys only after CI passes. The
deployment then checks the live site from outside and rolls back if a check fails.

`pnpm test:e2e` also ran once on devnet and Sepolia (55 of 55 checks), as shown in
[the transaction table above](#a-transfer-fee-from-uma-to-solana-transaction-by-transaction).

## Known limitations

These problems are open. Each one blocks use with real money.

- Price deadlock. The core refuses trades more than 3% from the mark. If expectations move far from the mark, nobody
  trades, and the mark cannot follow until the next official transfer.
- Slow price discovery. The mark follows trades slowly, and the price-impact fee makes the side that moves the price
  pay about the profit that the move creates.
- Wash trading is made expensive, not prevented.
- Trust in the operator. The admin key can replace the oracle authority and upgrade all four programs. It also sets
  the opening price of an empty market, closes the market to new positions and can start a wind-down.
- Trust in UMA and Wormhole. A false fee that nobody disputes in the challenge period moves the mark. The Wormhole
  guardians can sign a message that the contract never sent.
- The challenge period is public. Traders see the coming fee before the mark moves.
- The losing side can withdraw its collateral above the initial margin before a fixing. There is no insurance fund.
- Most transfers never publish an official fee. A market whose player is never transferred for a disclosed fee has
  no external price.
- No theorem covers the code that the patches add, and two upstream theorems need a repair patch.
  [`programs/README.md`](programs/README.md) explains the proof status.

[`docs/ORACLE.md`](docs/ORACLE.md) and [Protocol and trust](https://ballmark.fun/docs/protocol) list the trust
assumptions and the other known limitations.

## Third-party code and licenses

[`THIRD_PARTY.md`](THIRD_PARTY.md) lists every third-party component and its license. In short, Percolator, lean-svm
and Wormhole are Apache-2.0. Three files in `src/percolator/` are copied from
[percolator-cli](https://github.com/aeyakovenko/percolator-cli) (Apache-2.0). The build downloads the upstream sources
and does not redistribute them.

## License

Ballmark Code is proprietary, and all rights are reserved. [`LICENSE`](LICENSE) lets you read the code, run it to
evaluate this hackathon submission, and test it on your own computer for non-commercial purposes. Commercial use,
redistribution and derivative products need written permission. Third-party components stay under their own licenses,
which [`THIRD_PARTY.md`](THIRD_PARTY.md) lists.
