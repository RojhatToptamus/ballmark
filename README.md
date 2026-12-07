# Ballmark

Ballmark is a perpetual trading platform for football players built on Solana. Each player has a separate market where
users can go long or short throughout the player's career. Market prices follow actual trades. When a player is
transferred for an officially disclosed fee, the market price gradually adjusts to the transfer fee, and trading
continues.

- App: <https://ballmark.fun> (Solana devnet, test USDC)
- Documentation: <https://ballmark.fun/docs>

This is a test deployment. Test USDC has no value, and the live markets are for fictional players. The programs are not
audited and not formally verified. One operator runs the off-chain service and holds the admin key of the markets.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/market-dark.png">
  <img alt="The Emil Larkspire market in the web app: the chart shows the fixing from $1.00 million to $1.50 million, next to the order book and the order ticket" src="docs/images/market-light.png">
</picture>

## The Problem

Football player valuations today are largely based on estimates. Platforms like Transfermarkt collect community
opinions, but the final valuations are determined by their own teams. There is no open market where fans and analysts
can trade based on their own assessment of a player's value.

Ballmark allows people to discover football talent and participate in determining player values through trading. All
trades and price updates are recorded on-chain. Football clubs could also use these market prices as an additional
source of information when scouting and valuing players.

Traditional perpetual futures require an external reference price, which football players do not have. Prediction
markets resolve a single question, such as one transfer, and then close.

| | Typical perpetual future | Typical prediction market | Ballmark |
|---|---|---|---|
| External reference price | An index, such as a spot price | None until the event resolves | Officially disclosed transfer fees |
| Price discovery | Trading, kept near the index by funding payments | Trading on the probability of an outcome | Trading between transfers |
| Leverage | Usually available | None: you pay the share price | None: 100% initial margin |
| Expiry | No fixed expiry | Ends when the event resolves | No fixed expiry. A transfer re-prices positions and trading continues |
| Payout | Profit and loss as the price moves | A fixed amount per share for the winning outcome | Profit and loss as the price moves, paid from the collateral of the other side |

## Market Pricing

The market price, called the mark, is the player's implied transfer value in millions of US dollars. A mark of 5.00
means $5 million, and one unit of a position is worth 5 test USDC. A long position gains when the mark rises, and a
short position gains when it falls.

Positions require 100% initial margin: a long position of 300 units at 5.00 needs 1,500 test USDC. Additional
collateral reduces liquidation risk and can be withdrawn subject to margin requirements. Each market has separate
collateral. Profits are paid only from the losing side's collateral, and there is no insurance fund.

<!-- Live deployment: market count, currency and test accounts. Keep them in this paragraph only. -->
The live deployment has four markets, each for a fictional player, priced in US dollars. On each market the operator
runs two test market makers and two activity bots.

The market price has two sources:

- Trading. The mark gradually moves toward the prices at which new positions trade. A price-impact fee increases the
  cost of price manipulation.
- Official transfer fees. Transfer fees are processed in five steps:

1. Claim. Anyone can propose a fee with the official disclosure document. The operator submits the claim to UMA's
   Optimistic Oracle V3 on Ethereum Sepolia: the TransferFeeOracle contract asserts the fee and posts a bond. Anyone
   can also assert a fee directly on the contract.
2. Challenge period. UMA's acceptance is optimistic: a claim that nobody disputes within 300 seconds is accepted
   without independent verification. A dispute requires an equal bond and goes to a vote of UMA token holders. The
   operator cannot accept a claim.
3. Delivery. The contract sends a Wormhole message that contains the accepted fee. The Wormhole Guardians sign the
   message, and on Solana, FixingFeed receives the fee. The transfer fee does not affect the mark until the fixing starts.
4. Fixing. The market closes to new positions. Each price update moves the mark toward the fee by at most 3%, and
   positions gain or lose with every update. A position whose equity falls below its maintenance margin (20% of its
   value) is liquidated, and positions on the opposite side are reduced pro rata (auto-deleveraging, ADL).
5. Completion. When the mark reaches the fee, the market reopens for new positions, and normal price discovery through trading
   resumes.

[Transfer fees](https://ballmark.fun/docs/transfer-fees) and [`docs/ORACLE.md`](docs/ORACLE.md) describe the complete
lifecycle, including disputes and restarts.

During a fixing, the protocol allows traders to close a position or transfer it to another trader. Closing a position
requires a counterparty. The operator's test market makers and activity bots cancel their orders when a fee is asserted
and resume trading after the fixing. If no other trader has orders in the book, positions cannot be closed until the
fixing ends.

## Technical Architecture

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/diagrams/out/architecture-dark.svg">
  <img alt="Architecture diagram. Off-chain: the Guardian service, the web app, the trader's wallet and the test agents. Ethereum Sepolia: TransferFeeOracle, UMA Optimistic Oracle V3 and Wormhole. Solana devnet: Wormhole, FixingFeed, EwmaOracle, the Percolator core and the LimitMatcher." src="docs/diagrams/out/architecture-light.svg">
</picture>

Ballmark uses four Solana programs:

- Percolator core: collateral, margin, profit and loss, liquidation and ADL.
- LimitMatcher: a personal order book for each trader.
- EwmaOracle: price updates. The oracle authority of each market is the program's own address, so no key signs a
  price update.
- FixingFeed: stores accepted transfer fees on Solana.

An off-chain Guardian service handles price updates, liquidations, cross-chain message delivery, indexing and market
operations. The operator runs it, and administrative actions such as opening a market need the operator's admin key.
Price updates, liquidations and message delivery are permissionless: anyone can send these transactions.

Solana's low transaction costs and fast execution support the frequent price updates and margin checks required by
this market design.

## Try It

Connect a Solana wallet on devnet or create a test account directly in the browser.

1. Open <https://ballmark.fun>, choose a market and select Sign in.
2. Select Get test funds. The faucet sends 10,000 test USDC, and 0.07 SOL once to a wallet with less than 0.01 SOL.
3. Select Create trading account. One transaction creates your portfolio and your order book for that market.
4. Deposit test USDC as collateral.
5. Choose Long or Short and place an order. Before confirming the order, you can review the estimated execution price, fees and required margin.
6. To exit, close the position in the Positions tab, then withdraw the test USDC.

See the [getting started guide](https://ballmark.fun/docs/get-started) for more details. The test market makers and
bots are ordinary clients with test funds and no special rights ([`agents/`](agents/)). The app labels their wallets and excludes their trades from the 24-hour volume.

## On-chain Validation

The four deployed programs match [`programs/SHA256SUMS`](programs/SHA256SUMS), and `pnpm build:programs` reproduces
them from the pinned sources. The app reads the current addresses and risk parameters from
<https://ballmark.fun/api/config>.

<details>
<summary>Deployed programs, markets and contracts</summary>

| Solana devnet | Address |
|---|---|
| Percolator core | [`4wgFUSYLAbGezLQGxkyrrh6gY1EjSxDFSBUsitsLZQfG`](https://explorer.solana.com/address/4wgFUSYLAbGezLQGxkyrrh6gY1EjSxDFSBUsitsLZQfG?cluster=devnet) |
| LimitMatcher | [`BvwH5v1QExiVNc63JiuetggW7Y47qPQTqWSd5RFE66Aw`](https://explorer.solana.com/address/BvwH5v1QExiVNc63JiuetggW7Y47qPQTqWSd5RFE66Aw?cluster=devnet) |
| EwmaOracle | [`8aRF1opBjUcqbYhCYaNtsM45PhpHsTZpCzTfzNgrdqS2`](https://explorer.solana.com/address/8aRF1opBjUcqbYhCYaNtsM45PhpHsTZpCzTfzNgrdqS2?cluster=devnet) |
| FixingFeed | [`5V6cPHvyKvuNVSXLkQkDx1tbzc7zekJVH1PJpzCfQq7T`](https://explorer.solana.com/address/5V6cPHvyKvuNVSXLkQkDx1tbzc7zekJVH1PJpzCfQq7T?cluster=devnet) |
| Market: Emil Larkspire (fictional player) | [`FrcJ6xLD5qoLHNpeNQ6z736uSCdBpCYY5hw1utDY4XPp`](https://explorer.solana.com/address/FrcJ6xLD5qoLHNpeNQ6z736uSCdBpCYY5hw1utDY4XPp?cluster=devnet) |
| Market: Oskar Brindlemoor (fictional player) | [`T5p23D2p2r7SJHSjUcG4QLfhkMiTx1aXRhJPfxfQj3K`](https://explorer.solana.com/address/T5p23D2p2r7SJHSjUcG4QLfhkMiTx1aXRhJPfxfQj3K?cluster=devnet) |
| Market: Dario Sundquill (fictional player) | [`3X6oKSxF6ZncmFA25VUZfVUDviZUwiBhkiS7iwoMtwgz`](https://explorer.solana.com/address/3X6oKSxF6ZncmFA25VUZfVUDviZUwiBhkiS7iwoMtwgz?cluster=devnet) |
| Market: Felix Wrenhallow (fictional player) | [`FUnD3y2i4Zs9wpGa9qwSwMagNHY9KGajQFB97RDVssqf`](https://explorer.solana.com/address/FUnD3y2i4Zs9wpGa9qwSwMagNHY9KGajQFB97RDVssqf?cluster=devnet) |
| Test USDC mint | [`5dtftpUUDaLJPVdtCEYot8o1zfP4HdbyzEKK1BiehtTi`](https://explorer.solana.com/address/5dtftpUUDaLJPVdtCEYot8o1zfP4HdbyzEKK1BiehtTi?cluster=devnet) |
| Wormhole core (Wormhole's deployment) | [`3u8hJUVTA4jH1wYAyUur7FFZVQ8H635K3tSHHF4ssjQ5`](https://explorer.solana.com/address/3u8hJUVTA4jH1wYAyUur7FFZVQ8H635K3tSHHF4ssjQ5?cluster=devnet) |

| Ethereum Sepolia | Address |
|---|---|
| TransferFeeOracle of the markets (challenge period 300 s) | [`0x8b308D3F9d8E5467418E4197aFcDf083AF32893F`](https://sepolia.etherscan.io/address/0x8b308D3F9d8E5467418E4197aFcDf083AF32893F) |
| UMA Optimistic Oracle V3 (UMA's deployment) | [`0xFd9e2642a170aDD10F53Ee14a93FcF2F31924944`](https://sepolia.etherscan.io/address/0xFd9e2642a170aDD10F53Ee14a93FcF2F31924944) |
| Wormhole core (Wormhole's deployment) | [`0x4a8bc80Ed5a4067f1CCf107057b8270E0cC11A78`](https://sepolia.etherscan.io/address/0x4a8bc80Ed5a4067f1CCf107057b8270E0cC11A78) |

</details>

### A transfer fee from UMA to Solana, transaction by transaction

One run of `pnpm test:e2e` on devnet and Sepolia used the deployed programs, its own market and a test contract with a
120-second challenge period. A transfer fee of 10 million moved the mark from 5.00 to 10.00 in 24 price updates. One
short position was liquidated during the fixing, and the long side was reduced by ADL. All 55 checks passed.

| Step | Chain | Transaction |
|---|---|---|
| Fee asserted on UMA with a bond | Sepolia | [`0xa9f979c2…625723e1`](https://sepolia.etherscan.io/tx/0xa9f979c2b5a2c61c31dc29b526614c2aed87298bcd17f867a9cca611625723e1) |
| Claim accepted after the challenge period | Sepolia | [`0xb5647463…05e3fca3`](https://sepolia.etherscan.io/tx/0xb56474630738de390ba497418579e92a8e4a90805b9c4fcc167f5dea05e3fca3) |
| Accepted fee sent as a Wormhole message | Sepolia | [`0xd91b3757…9cee61c2`](https://sepolia.etherscan.io/tx/0xd91b3757121f0b36d6ad647596c562d422702a081faae9d5ecf01bca9cee61c2) |
| Message signed by the Wormhole Guardians | Wormhole | [VAA `10002/…2ad30e8a…/0`](https://wormholescan.io/#/tx/0xd91b3757121f0b36d6ad647596c562d422702a081faae9d5ecf01bca9cee61c2?network=Testnet) |
| Signed message posted to Wormhole on Solana | devnet | [`3R5oZSQo…DomJFQs`](https://explorer.solana.com/tx/3R5oZSQoEaojRGCixZHRRb3NaWqM33SczYc9C5gD72oYseMmxiuVoLMnsZjntytQk72pEjnijhmRwHvVJDomJFQs?cluster=devnet) |
| Fee received by FixingFeed | devnet | [`59hT1B5u…Lt2KdLtDz`](https://explorer.solana.com/tx/59hT1B5uxHqZn5xyob72vQsU8uxvMaP6QfihgFhEod2aBLPVcrhYGNPdZeomEExmL8jeG5Tw8wkUr43NKrKgLtDz?cluster=devnet) |
| Liquidation during the fixing, with ADL | devnet | [`Dq4MMAGy…NuMvCJ3d`](https://explorer.solana.com/tx/Dq4MMAGykJXfEjR4W2aBuktQ5RQMzwgsuHuATAAG8F3amoxyXftfijR5h1XQfGqC6aPK7TSBLfp9x7NnuMvCJ3d?cluster=devnet) |
| Mark reaches the fee: the fixing ends | devnet | [`5or5RLdF…ffXW1wG2`](https://explorer.solana.com/tx/5or5RLdFyz7GCnTgG3R8Sq2LtmT3nCUqZaXMs3zc55usUSn3YhNJNfV6YyQFobC1dhJKYtfJGN56pE1vffXW1wG2?cluster=devnet) |

The test contract is [`0x2ad30E8A…1D9560bB`](https://sepolia.etherscan.io/address/0x2ad30E8Aee5891584467EbC3dA543b8b1D9560bB)
and the test market is [`GgG9ShVd…YdKK9`](https://explorer.solana.com/address/GgG9ShVdDp5BXcUy5iywAqD5SYJyqxL3TMJTeZkYdKK9?cluster=devnet).

### Live Market Validation

Two transfer fee claims were accepted through UMA without a dispute. On each market, the fixing took 14 price updates
and about two minutes.

| Market | Fee | Mark | Claim on UMA | First and last price update |
|---|---|---|---|---|
| [Emil Larkspire](https://ballmark.fun/markets/larkspire) | $1.5m | 1.00 → 1.50 | [`0xfd1dbc9f…b95c40`](https://sepolia.etherscan.io/tx/0xfd1dbc9f33e2b70591c54d65823987abde81c6e6ec48590dbb62ebce43b95c40) | [`3unezuBx…gjLJ4`](https://explorer.solana.com/tx/3unezuBxBEPEnbC7wntxnPE8TogymcqtgB6kCYTbsf3EgWJvfRnbDY19oVZDpVDioyNBchHQBgMZfp7Ur2yjgLJ4?cluster=devnet), [`3tQmVBsD…EZf1ZyV`](https://explorer.solana.com/tx/3tQmVBsDV1gNzcM6JFCBEXHBkBb6wBryTZnrL4MqQpCxAhYr5LvwYkeWhteVWkV4uBW2EGfTJmJ6AkerZEEf1ZyV?cluster=devnet) |
| [Oskar Brindlemoor](https://ballmark.fun/markets/brindlemoor) | $3.0m | 2.00 → 3.00 | [`0xc8284d5e…3ba1`](https://sepolia.etherscan.io/tx/0xc8284d5e662d8d1b0b104fcdf98a311e26f1e93cd2aa19190bb55e68926a3ba1) | [`276VHHgf…jqi5X`](https://explorer.solana.com/tx/276VHHgf8vNiQWBX1aDg8wzxXHQUntia1SQCm2HLYgFC775dzvo1sGGcQwnptKvmzHViQtMZwX7Shdex6jnjqi5X?cluster=devnet), [`5zzQDctL…KuuKNU`](https://explorer.solana.com/tx/5zzQDctLbuccbZLYhFkAJ5HWz3RKbSkuT4NAvBQHtUEFoDpqR5X8kfCc67f4u4Zi3b7zWq8g8HSNMTQkRMKuuKNU?cluster=devnet) |

The players, the clubs and the disclosure documents of these fixings are fictional.

## What I Built

Ballmark builds on these projects:

| Project | What Ballmark uses | What Ballmark changed |
|---|---|---|
| [Percolator](https://github.com/aeyakovenko/percolator-lean) core | Collateral, trading, margin, liquidation, ADL, deficit mode, wind-down | Patch 0001: a longer wind-down period for non-admin accounts, reopening a market after a deficit reset, an adjustable open-interest cap, a price-impact fee and a stricter role check |
| Percolator LimitMatcher | Personal order books | Patch 0001: an ownership check on fills |
| Percolator EwmaOracle | Price updates from trading and from a price feed | Patch 0002: one check also accepts the price-impact fee of the patched core |
| [percolator-cli](https://github.com/aeyakovenko/percolator-cli) | Account layouts, parsers and instruction builders of the core (three files in `src/percolator/`) | Used without modification |
| [lean-svm](https://github.com/aeyakovenko/lean-svm) | Compiles the Lean programs to sBPF | Used without modification |
| [UMA Optimistic Oracle V3](https://docs.uma.xyz/) | Assertions, challenge period, disputes and the vote | Used without modification. Ballmark uses UMA's deployment on Sepolia |
| [Wormhole](https://github.com/wormhole-foundation/wormhole) | Messages from Sepolia to Solana | Used without modification. Ballmark uses Wormhole's deployments |

Original work in this repository:

- The market design: one perpetual market per player, with on-chain fixings to official transfer fees.
- FixingFeed, a Solana program in Lean ([`programs/oracle/`](programs/oracle/)), and TransferFeeOracle, a Solidity
  contract ([`evm/`](evm/)).
- Patches 0001 and 0002 and the pinned build of the four programs ([`programs/`](programs/)).
  [`programs/README.md`](programs/README.md) lists every change, the authorities it gives and the proof status.
- A TypeScript SDK ([`src/sdk/`](src/sdk/)) and the Guardian service ([`src/`](src/)).
- The web app: markets, trading, one portfolio for all markets, transfers, an operator page for each market and the
  documentation ([`web/`](web/)).
- The test market makers and activity bots ([`agents/`](agents/)), integration and end-to-end tests ([`tests/`](tests/)),
  CI and deployment ([`deploy/`](deploy/)).

## Local Development

Requirements: Node.js 22.9 or later, pnpm, git, curl, bash and [Foundry](https://book.getfoundry.sh).

```bash
pnpm install
pnpm build:programs
pnpm build:evm
pnpm install:agave
pnpm install:wormhole
```

Start a local validator with `pnpm localnet` in one terminal. It prints nothing and is ready after a few seconds.

To use the app, start a demo market in a second terminal and the web server in a third:

```bash
export ADMIN_USER=demo-operator
export ADMIN_PASSWORD='<a test password, at least 16 characters>'
pnpm demo:localnet
```

```bash
pnpm web:dev
```

Then open <http://localhost:5173> and sign in with a test account. The demo market opens at 5.00 with resting orders,
and the faucet funds the test account.

To run the end-to-end test, stop the demo market with Ctrl-C first, because both use the same port. Then run:

```bash
pnpm test:e2e
```

The test deploys the programs, creates a market, starts the Guardian service and an Anvil fork of Sepolia, and runs a
transfer fee from the UMA claim to the end of the fixing. Three parts are simulated locally: the test moves the fork's
clock past the challenge period, a mock decides UMA's vote, and one test key signs for the Wormhole Guardians.

No configuration is needed on a local validator: the tests create and fund their own keys. The end-to-end test needs
internet access, because it forks Sepolia from a public RPC endpoint (`EVM_FORK_URL` sets another one). Each test
writes its report to `results/`.

<details>
<summary>Test suites and CI</summary>

| Command | What it tests | Runs against |
|---|---|---|
| `pnpm typecheck` | TypeScript types | No chain |
| `pnpm test:unit`, `pnpm web:test` | Unit tests of the SDK, the Guardian service, the agents and the web app | No chain (a mock RPC node where needed) |
| `pnpm test:e2e` | Opening auction, trading, a transfer fee from UMA through Wormhole, the fixing, liquidation and ADL | Local validator and an Anvil fork of Sepolia |
| `pnpm test:programs` | The patched programs: roles, both liquidation modes, the price-impact fee and the ownership check on fills | LiteSVM |
| `pnpm test:deficit`, `pnpm test:recovery` | Deficit mode, the market reset and Guardian restarts during it | Local validator |
| `pnpm test:oracle-recovery` | Guardian recovery during the transfer fee lifecycle | Local validator and an Anvil fork of Sepolia |
| `pnpm test:wallet` | Trading and account management through the SDK | Local validator |
| `pnpm test:markets` | Several markets in one Guardian service | Local validator |
| `pnpm web:e2e` | The web app in a browser (Playwright). Needs a demo market and Google Chrome, see [`web/README.md`](web/README.md) | Local validator |

The integration and end-to-end tests send real transactions and compare balances, positions, margins and the mark
with the expected values. CI runs every suite except `test:markets` on each pull request that changes the code. When
the program sources change, CI also rebuilds the programs, compares their checksums and checks the upstream proofs. A
merge to `main` deploys only after CI passes, and the deployment
rolls back if a check of the live site fails.

</details>

[`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md) describes a local demo market for the web app, the HTTP API, the SDK, the
operator account and a deployment on devnet.

## Known Limitations

Ballmark is not ready for real-money trading. The following limitations must be addressed:

- Trust in the operator. The admin key can replace the oracle authority and upgrade all four programs. It can also set
  the opening price of an empty market, close a market to new positions and start a wind-down.
- Trust in UMA and Wormhole. An incorrect fee that nobody disputes during the challenge period is accepted and moves
  the mark. The Wormhole Guardians can sign a message that the contract never sent.
- Public challenge period. Traders see a pending fee before the mark moves, and the market closes to new positions only
  when the fixing starts.
- Liquidity during a fixing. Closing is allowed, but the test market makers do not trade during a fixing (see
  [Market Pricing](#market-pricing)).
- Price deadlock. The core rejects trades priced more than 3% from the mark. If expectations move far from the mark,
  trading stops, and the mark cannot follow until the next official transfer.
- Slow price discovery. The mark follows trading slowly, and the price-impact fee makes moving it expensive. Wash
  trading is expensive, but not prevented.
- Withdrawals before a fixing. Traders on the losing side can withdraw their collateral above the initial margin before
  a fixing.
- Missing reference prices. Most transfers have no officially disclosed fee. Without one, a market has no external
  reference price.
- Proof status. No theorem covers the code that the patches add, and two upstream theorems need a repair patch.
  [`programs/README.md`](programs/README.md) explains the proof status.

[`docs/ORACLE.md`](docs/ORACLE.md) and [Protocol and trust](https://ballmark.fun/docs/protocol) list the trust
assumptions and the other known limitations.

## License

Ballmark Code is proprietary, and all rights are reserved. [`LICENSE`](LICENSE) lets you read the code, run it to
evaluate this hackathon submission, and test it on your own computer for non-commercial purposes. Commercial use,
redistribution and derivative products require written permission.

Third-party components retain their original licenses. [`THIRD_PARTY.md`](THIRD_PARTY.md) lists each one, its license
and what Ballmark changed, and the [`licenses/`](licenses/) folder holds the license texts.
