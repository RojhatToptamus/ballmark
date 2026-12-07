# Development and operations

This guide explains how to run Ballmark locally, test it, deploy it on devnet, and how the service and the market
behave. The [README](../README.md) gives the overview, and <https://ballmark.fun/docs> explains the product to users.

More detail: [`docs/ORACLE.md`](ORACLE.md) (transfer fee lifecycle and trust),
[`programs/README.md`](../programs/README.md) (patches, admin authorities, proof status),
[`deploy/README.md`](../deploy/README.md) (hosting, deployment, rollback), [`agents/README.md`](../agents/README.md)
(test market makers and bots) and [`web/README.md`](../web/README.md) (web app and browser tests).

## Local development

### Prerequisites

- Node.js 22.9 or later, pnpm 9, git, curl, bash
- [Foundry](https://book.getfoundry.sh): `forge` builds the contract, and `anvil` runs the Sepolia fork in tests
- Google Chrome, only for the browser tests
- About 4 GB of disk for the Lean toolchain, several more for the local validator's ledger, and internet access

### Step by step

No configuration file is needed locally. On a local validator the admin key is created in `.keys/` and funded by
airdrop.

1. Install the dependencies, build the programs and the contract, and install the validator. You need this once per
   checkout.

   ```bash
   pnpm install
   pnpm build:programs
   pnpm build:evm
   pnpm install:agave
   pnpm install:wormhole
   ```

   Expected result: four checksum lines ending in `OK`, then `Compiler run successful!`.

2. Terminal 1: start the local validator. It keeps running, prints nothing and is ready after a few seconds.

   ```bash
   pnpm localnet
   ```

   Each start resets the local chain and deletes the local program and market records.

3. Terminal 2: create a demo market. The command keeps running, because it also runs the Guardian service.

   ```bash
   export ADMIN_USER=demo-operator
   export ADMIN_PASSWORD='<a test password, at least 16 characters>'
   pnpm demo:localnet
   ```

   It deploys the programs, creates a market for a fictional player, funds three test wallets, opens the market at
   5.00 (`--price` changes it) and rests orders around the mark. Expected result:
   `opened through the API: phase OPEN, mark 5.00`. Do not start a second Guardian service. If you stop the demo and
   want the same market back, run `pnpm guardian` with the same two variables.

4. Terminal 3: start the web app at <http://localhost:5173>.

   ```bash
   pnpm web:dev
   ```

5. In the browser, select Sign in, then Continue with a test account. Select Get test funds (10,000 test USDC and
   2 SOL on localnet), Create trading account and Deposit test USDC. Then place a Long or Short order. Expected
   result: the order fills, and the Positions tab shows the position.

6. Stop each process with Ctrl-C when you are done. Stop the validator too: its ledger in `data/ledger` keeps about
   45 to 55 minutes of history and can grow to several gigabytes. To start from nothing, delete `data/` and `.keys/`.
   Do not do this in a checkout that holds devnet records.

### Local ports

| Port | Process | Change with |
|---|---|---|
| 8899 | Local validator | `LOCALNET_RPC_PORT`, and the same address in `SOLANA_RPC_URL` |
| 8787, 8788 | Guardian API, and the e2e test's document server | `GUARDIAN_PORT` |
| 18545 | Anvil fork of Sepolia in tests | `ANVIL_PORT` |
| 5173 | Web app | `WEB_PORT` |

## Tests

Stop `pnpm demo:localnet` before the chain tests, because they start their own Guardian service on the same port.
Each chain test creates its own market and writes a report to `results/`.

| Command | What it tests | Needs |
|---|---|---|
| `pnpm typecheck`, `pnpm web:typecheck` | TypeScript types | Nothing |
| `pnpm test:unit`, `pnpm web:test` | Unit tests of the SDK, the Guardian service, the agents and the web app | Nothing |
| `pnpm test:e2e` | Opening auction, trading, a transfer fee from UMA through Wormhole, the fixing, liquidation and ADL | Validator, internet |
| `pnpm test:programs` | The patched programs: roles, liquidation modes, the price-impact fee, the ownership check on fills | LiteSVM |
| `pnpm test:deficit`, `pnpm test:recovery` | Deficit mode and the market reset, with Guardian restarts | Validator |
| `pnpm test:oracle-recovery` | Guardian restarts at each step of the transfer fee lifecycle | Validator, internet |
| `pnpm test:wallet` | Trading and account management through the SDK only | Validator |
| `pnpm test:markets` | Several markets in one Guardian service | Validator |
| `pnpm test:opening-dust`, `test:close-exact`, `test:close-band`, `test:guardian-shutdown` | Regression cases: opening with tiny positions, closes after ADL, closes outside the band, graceful stop | Validator or LiteSVM |
| `pnpm web:e2e` | The web app in a browser | Validator, a demo market, Chrome ([`web/README.md`](../web/README.md)) |

The chain tests send real transactions and compare balances, positions, margins and the mark with expected values. On
a local validator, three parts are simulated: the test moves the Sepolia fork's clock past the challenge period, a
mock decides UMA's vote, and one test key signs for the Wormhole Guardians. The end-to-end test forks Sepolia from a
public endpoint (`EVM_FORK_URL` sets another one).

CI ([`.github/workflows/ci.yml`](../.github/workflows/ci.yml)) runs the type checks, unit tests, every chain suite
except `test:markets`, and the browser tests on each pull request that changes the code. When the program sources
change, it also rebuilds the programs, compares the checksums and checks the upstream proofs.

## Devnet deployment

Programs and markets are created and upgraded by hand. The automatic deployment never changes them.

### Configuration

Keep secrets in `.env`, or in the server's `guardian.env` ([`deploy/guardian.env.example`](../deploy/guardian.env.example)).
Never commit them.

| Variable | Purpose |
|---|---|
| `SOLANA_RPC_URL` | Main endpoint: the Guardian loop, its transactions and the indexer |
| `READ_RPC_URL`, `READ_RPC_MAX_RPS` | Optional endpoint used first by the API reads, and its request rate (default 5 per second) |
| `PUBLIC_RPC_URL` | The endpoint that browsers get from `GET /config`. Required off localnet |
| `RPC_MAX_RPS` | Request rate on `SOLANA_RPC_URL`. Use 3 on the public devnet endpoint |
| `ADMIN_KEYPAIR` | The admin keypair file, readable only by its owner (`chmod 600`) |
| `ADMIN_USER`, `ADMIN_PASSWORD_HASH` | The operator account ([Operator account](#operator-account)) |
| `EVM_RPC_URL`, `EVM_PRIVATE_KEY`, `EVM_FROM_BLOCK` | The relay's Sepolia endpoint, key and first block |
| `TRANSFER_FEE_ORACLE` | The contract that `pnpm bootstrap` binds a new market to |
| `GUARDIAN_PORT`, `GUARDIAN_TRUST_PROXY` | API port, and whether to trust `X-Forwarded-For` behind a reverse proxy |

[`src/config.ts`](../src/config.ts) lists the other limits (`FAUCET_*`, `FIXINGS_*`, `DEMO_FEE_*`, `OPS_*`) and
their defaults. If an endpoint fails, the Guardian service tries the other one, then `LAST_RESORT_RPC_URL` (on
devnet, the public endpoint by default). It reads the cluster from the node's genesis hash and refuses mainnet-beta.

### Steps

1. Deploy the contract on Sepolia and copy the printed lines into `.env`. The contract has no owner, so its challenge
   period and bond cannot change later.

   ```bash
   export EVM_RPC_URL=... EVM_PRIVATE_KEY=...
   ORACLE_LIVENESS_SECONDS=300 pnpm deploy:evm
   ```

2. Deploy the programs and create the markets. The command reuses deployed programs from
   `data/programs.devnet.json`, and an interrupted deployment resumes.

   ```bash
   pnpm markets:create
   ```

   This creates every fictional-player market of `deploy/markets.json` that has no record yet. For one market, use
   `pnpm bootstrap "Player name" 5000000 --fictional` instead. Market records in `data/markets/` must stay private.

3. Create the operator account: `pnpm admin:hash` reads the password and prints the `ADMIN_PASSWORD_HASH` line.

4. Check the configuration, then start the Guardian service. It serves every market with a record.

   ```bash
   GUARDIAN_CHECK_CONFIG=1 pnpm guardian
   pnpm guardian
   ```

5. Sign in on the operator page and open each market with the opening auction.

6. Optional: start the test market makers and bots with `pnpm agents`.

7. For a lasting service, follow [`deploy/README.md`](../deploy/README.md).

On the public devnet endpoint, use these settings:

```bash
export SOLANA_RPC_URL=https://api.devnet.solana.com
export RPC_MAX_RPS=3 DEPLOY_PARALLEL=1
export GUARDIAN_TICK_MS=4000 INDEXER_POLL_MS=5000
export E2E_POLL_MS=3000 E2E_TIMEOUT_MS=1800000
```

### Test market makers and bots

`pnpm agents` runs two market makers and two activity bots per market. They are ordinary clients with their own keys
and test funds. They cancel all their orders while a transfer claim is active, from its assertion to the end of its
fixing, and trade again afterwards. The operator pauses, resumes or stops them on the operator page. See
[`agents/README.md`](../agents/README.md).

### Operations

- Health: `GET /api/health` (Guardian progress and last error) and `GET /api/health/ops` (HTTP 503 when the operator
  must act: low SOL or ETH, a stale oracle, a stuck claim).
- Logs on the server: `journalctl -u ballmark-guardian -f` and `journalctl -u ballmark-agents -f`.
- Deployment: a merge into `main` deploys after CI passes. The server waits while a market is in a fixing or a
  deficit reset, switches, checks the live site and rolls back on failure. Manual rollback:
  `sudo ballmark-deploy rollback`. See [`deploy/README.md`](../deploy/README.md).

### Troubleshooting

| Problem | Fix |
|---|---|
| `solana-test-validator not found` or `Wormhole core program not found` | Run `pnpm install:agave` and `pnpm install:wormhole` |
| A port is in use | Stop the other validator or Guardian service, or change the port (see [Local ports](#local-ports)) |
| `could not read the genesis hash` | The node does not answer. Start `pnpm localnet`, or check `SOLANA_RPC_URL` |
| A test fails at once while the demo runs | Stop `pnpm demo:localnet` |
| The Sepolia fork does not start | The test needs internet access. Set `EVM_FORK_URL` to another endpoint |
| The Guardian service refuses to start off localnet | Set `PUBLIC_RPC_URL`, `ADMIN_USER` and `ADMIN_PASSWORD_HASH`, and `chmod 600` the admin keypair |
| HTTP 429 from the public devnet endpoint | Use `RPC_MAX_RPS=3`, or a private endpoint |
| The relay finds no assertions on a free EVM endpoint | Set `EVM_LOG_RANGE=10` |

## Operator account

- One account: `ADMIN_USER` (not `admin` or `root`) and `ADMIN_PASSWORD_HASH`, the argon2id hash of a password of at
  least 16 characters. On localnet a test account can use `ADMIN_PASSWORD` instead.
- The session cookie is `HttpOnly`, `Secure` (except on localnet) and `SameSite=Strict`, and lasts one hour. Sessions
  are kept in memory, so a restart signs the operator out.
- After 5 failed sign-ins from one address, sign-in is refused for 15 minutes. Operator routes refuse requests from
  other sites.
- Every sign-in and operator action is written to the log and the `audit` table.

The account authenticates the operator to the Guardian service only. The Guardian service holds the admin key. The
API has no TLS of its own, so keep it behind a TLS proxy.

## HTTP API

The wire format is in [`src/sdk/api-types.ts`](../src/sdk/api-types.ts). Amounts are decimal strings in E6 fixed
point, and public keys are base58. A failed request returns a non-2xx status and `{ "error": "..." }`.

Each market's routes are under `/m/<slug>/`, and the first market's routes also work without the prefix. `/health`,
`/health/ops`, `/markets`, `/faucet` and `/auth/*` are shared.

| Request | Auth | Purpose |
|---|---|---|
| `GET /health`, `GET /health/ops` | none | Guardian progress, and the problems the operator must act on |
| `GET /markets` | none | A summary of every market: player, phase, mark, open interest, 24-hour change and volume |
| `GET /config` | none | Public deployment data: cluster, public RPC URL, program ids, market, player, risk parameters, faucet |
| `GET /state` | none | Market state from chain: phase, mark, band, premium, oracle age, open interest, cap, active claim |
| `GET /book` | none | All resting orders of the market |
| `GET /accounts/:owner`, `GET /accounts/:owner/activity` | none | A wallet's trading accounts, and its indexed history |
| `GET /portfolio/:address` | none | One portfolio: capital, margins, equity, withdrawable amount, position |
| `GET /history/mark`, `GET /history/trades`, `GET /events` | none | Price updates, fills, and market events |
| `GET /auction` | none | The opening auction's indicative price and quantity |
| `GET /fixings`, `GET /fixings/:id`, `GET /fixings/:id/document` | none | Transfer claims, their history and the stored document |
| `POST /fixings` | none | Propose a transfer fee with a document URL or upload |
| `POST /fixings/:id/review` | operator | Submit a proposal to UMA (the Guardian service posts the bond) |
| `POST /fixings/:id/reject` | operator | Drop a proposal that was not submitted |
| `POST /fixings/:id/approve` | operator | Always refused (HTTP 409): UMA decides |
| `GET`, `POST /admin/demo-transfers` | operator | The self-service switch for fictional players |
| `POST /admin/open` | operator | Open the market with the opening auction, or at the current mark |
| `POST /auth/login`, `/auth/logout`, `GET /auth/session`, `/auth/check` | none | Operator sign-in |
| `POST /faucet` | none | Test USDC and SOL for a wallet |

Lists take `limit` and `before`. Pass `nextBefore` from the answer as `before` for the next page. Proposals are limited
to 20 open at a time and 5 per client address per hour. A document URL must be https and public.

Faucet: 10,000 test USDC per wallet per hour, and SOL for fees once to a wallet with less than 0.01 SOL. The SOL amount
is 2 SOL on localnet and 0.02 SOL elsewhere by default (`FAUCET_SOL_LAMPORTS`). The public deployment sends 0.07 SOL.
Each client address can ask 5 times per hour, and the admin key keeps a reserve of 3 SOL.

The indexer keeps history in `data/store.<cluster>.<market>.sqlite`. History is complete only while the Guardian
service runs, or was stopped for less time than the node keeps history. A gap appears as a warning in `GET /events`.

## Browser SDK

`src/sdk/` runs in a browser, without Node modules. All amounts are E6 `bigint`s. The web app, the scripts, the
Guardian service and the tests use the same builders.

| Area | Exports |
|---|---|
| Configuration | `chainConfig`, `verifyChainConfig`, `rpcFetch` |
| Accounts | `findTradingAccounts`, `derivedAccounts`, `createTradingAccountIxs` |
| Reads | `readUserSnapshot`, `marketView`, `portfolioView`, `freeOrderSlot` |
| Builders | `depositIxs`, `withdrawIxs`, `placeOrderIxs`, `cancelOrderIxs`, `fillIxs` |
| Trading | `planTake`, `planClose`, `previewTake`, `previewClose`, `takeIxs` |
| Transactions | `simulate`, `sendAndConfirm`, `TxFailure`, `describeFailure` |
| Other | `parseCoreEvents`, `liquidationMarks`, `createApiClient` |

`sendAndConfirm` simulates, asks the wallet to sign once, and confirms by polling. A failure has one of six kinds:
`rejected`, `simulation`, `program`, `expired`, `rpc` or `timeout`. After a `timeout` the outcome is unknown, so read
the account before you retry.

## Market rules

Protocol rules come from the programs and apply to everybody. The Guardian service and the app add their own limits.

### Prices and margin (protocol)

- The price unit is $1 million: a price of 5.000000 means $5 million. Collateral is test USDC.
- Positions require 100% initial margin. The maintenance margin is 20% of the position's value. There is no funding.
- Trades must be within ±3% of the mark. Opening a position costs a 0.2% trade fee per side.
- Each market has its own collateral and accounts, on the same programs.

| 1x position | Liquidated (equity below 20% of value) | Bankrupt (equity at zero) |
|---|---|---|
| Short with initial margin only | Mark about 67% above entry | Mark 100% above entry |
| Short with extra collateral c | Mark (80% + c) / 1.2 above entry | Mark (100% + c) above entry |
| Long | Never | Never |

These figures exclude fees (`liquidationMarks` in [`src/sdk/math.ts`](../src/sdk/math.ts)). Profits are paid only from
the losing side's collateral, and there is no insurance fund.

### Price updates (protocol)

The EwmaOracle program is each market's oracle authority, and anybody can send its update. Between transfers, each
update moves the mark toward the average premium of recent trades (capped at ±3%), so the mark moves at most about
3% in 32 minutes. Resting orders do not move the mark. The Guardian service sends an update about once a minute, and
more often during a fixing.

A trade that moves the premium pays a price-impact fee (100% of the value its move creates on the live markets). The
fee makes moving the mark expensive, but it does not make every manipulation unprofitable.

### Opening (Guardian service)

A new market is closed to new positions (`maxOi = 1`). Users rest limit orders, and the operator opens the market:
the Guardian service clears the crossing orders at one price, sets the mark to it and raises the open-interest cap.

### Transfer fees and fixings

[`docs/ORACLE.md`](ORACLE.md) describes the full lifecycle. Anybody can propose a fee, the operator submits it to UMA
with a bond, and anybody can also assert directly on the contract. UMA accepts an undisputed claim after 300 seconds
on the live contract. A dispute waits for UMA's vote. The accepted fee goes through Wormhole to FixingFeed. During the
fixing the Guardian service closes the market to new positions, and each update moves the mark toward the fee by at
most 3%. At the fee, the cap is restored and trading continues.

During a fixing, the protocol allows closes and transfers of positions, but a close needs a counterparty, and the
operator's agents do not quote from the assertion to the end of the fixing.

| Layer | Fee limit | Applies to |
|---|---|---|
| TransferFeeOracle contract | $10,000 to $1 trillion | Every assertion |
| FixingFeed and the core | Up to $1 trillion | Every delivered fee |
| Guardian API | About $25 billion (above it, the open-interest cap would be below one unit) | Proposals through the API only |
| Self-service | 0.5 to 2 times the mark | Proposals that the Guardian service submits by itself |

The Guardian service also relays direct assertions on the contract, which pass only the contract's limit. An
undisputed direct assertion moves the mark.

Self-service (fictional players only): the operator can let the Guardian service submit every proposal itself, with the
operator's bond (`POST /admin/demo-transfers`). It allows one fee in progress at a time, 30 minutes between fixings,
6 submissions and 0.02 ETH of fees per day, and 2 open bonds. None of these limits applies to direct assertions.

### Liquidation, ADL and deficit (protocol and Guardian service)

- Anybody can liquidate a position below its maintenance margin. The Guardian service's keeper closes it at the mark
  and reduces the opposite side pro rata (auto-deleveraging, ADL). After each mark change, the keeper settles losses
  first, then liquidates, then settles gains.
- If a loss is larger than the loser's collateral, the market enters deficit mode. The Guardian service winds it down,
  closes the remaining positions at the mark, pays the winners pro rata from the losers' collateral, and reopens the
  market closed. Trading starts again when the operator opens it.
- After the wind-down's exit window, anybody can resolve a wound-down market for good. Winners are then paid by the
  permissionless `ClaimResolved`, which the Guardian service and the web app do not send.

## Deployment status

| Item | Status |
|---|---|
| Programs on devnet | Core `4wgFUSYLAbGezLQGxkyrrh6gY1EjSxDFSBUsitsLZQfG`, LimitMatcher `BvwH5v1QExiVNc63JiuetggW7Y47qPQTqWSd5RFE66Aw`, EwmaOracle `8aRF1opBjUcqbYhCYaNtsM45PhpHsTZpCzTfzNgrdqS2`, FixingFeed `5V6cPHvyKvuNVSXLkQkDx1tbzc7zekJVH1PJpzCfQq7T`. They match `programs/SHA256SUMS` |
| Markets | Four fictional-player markets in US dollars (`deploy/markets.json`), bound to TransferFeeOracle `0x8b308D3F9d8E5467418E4197aFcDf083AF32893F` on Sepolia (challenge period 300 seconds) |
| Live fixings | Emil Larkspire to $1.5 million and Oskar Brindlemoor to $3 million, without a dispute |
| `pnpm test:e2e` on devnet and Sepolia | 55 of 55 checks, with a test contract. Transactions in the [README](../README.md#on-chain-validation) |
| `pnpm test:e2e` on a local validator | 57 of 57 checks |

## Trust assumptions

- No key signs a routine price update, but the admin key can replace the oracle authority and sets the opening price.
- The admin key can also change the open-interest cap, close a market to new positions, start a wind-down, reopen a
  wound-down market, upgrade all four programs and mint test USDC. Margins and fees are fixed at market creation.
- Anybody can send price updates, liquidations and fee relays without a key.
- A false fee that nobody disputes on UMA moves the mark. The Wormhole Guardians can sign a message that the contract
  never sent.

[`programs/README.md`](../programs/README.md) and [`docs/ORACLE.md`](ORACLE.md) list every authority and assumption.

## Known limitations

These block any use with real money:

1. Price deadlock: the core rejects trades more than 3% from the mark, so the mark cannot follow expectations that
   move far away until the next official transfer.
2. Slow price discovery, and wash trading that is expensive but not prevented.
3. Trust in the operator, UMA and Wormhole.
4. Information advantage: the challenge period makes a coming fixing public before the mark moves.
5. The losing side can withdraw collateral above its initial margin before a fixing.
6. Liquidity during a fixing: closing is allowed, but often nobody is on the other side.
7. Proofs: no theorem covers the code that the patches add, and two upstream theorems need a repair patch. The
   programs are not formally verified and not audited.
8. Most transfers never publish an official fee, so many markets would have no external reference price.

Operational limits: state is kept in files and SQLite on one host, the operator account has no second factor, and a
second Guardian service is detected only when it shares the data directory.

Third-party code and licenses: [`THIRD_PARTY.md`](../THIRD_PARTY.md).
