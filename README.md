# Ballmark

Perpetual futures on football players' transfer values, on Solana.

Each player has one perpetual market that is meant to stay open for the player's whole career. Between
transfers the price comes only from trades in the market itself. When the player is officially transferred for
a disclosed fee, the mark price is carried to that fee: every open position gains or loses
`quantity × (fee − mark)`, positions with enough collateral stay open, and trading continues from the new
price. Estimated valuations from third parties are never used.

This repository is a **hackathon prototype**. All financial operations (collateral, trades, PnL, liquidation,
withdrawal) are real on-chain instructions of a patched [percolator-lean](https://github.com/aeyakovenko/percolator-lean)
core. The mark price is computed on-chain by an oracle program; no key can set it. An official transfer fee
reaches the mark only after UMA's Optimistic Oracle has settled it and a Wormhole message has carried it to Solana
(`docs/ORACLE.md`). An off-chain TypeScript service, the *guardian*, sends the permissionless oracle updates, runs
the keeper and relays; it also holds the market's admin key, which makes its operator a trusted party. A web app in `web/` lets users trade with their own wallets. Read "Trust assumptions" and "Known limitations" before relying on
anything here.

## Layout

| Path | Contents |
|---|---|
| `programs/` | Patches against percolator-lean, the price feed program, pinned build script, checksums. See `programs/README.md`. |
| `evm/` | `TransferFeeOracle.sol`: transfer-fee assertions on UMA and their publication to Wormhole (Foundry project). |
| `src/oracle/` | Clients of the oracle programs, Wormhole on Solana, the EVM contract; the relay's last step; the local test guardian. |
| `docs/ORACLE.md` | The on-chain oracle and verified transfer fees: lifecycle, deployment, trust assumptions. |
| `src/percolator/` | Instruction builders and account parsers for the core and the LimitMatcher. |
| `src/sdk/` | Browser-safe SDK: account discovery, reads, instruction builders, take planner, simulation preview, transaction lifecycle, errors, events, API client and the API wire types. |
| `src/chain.ts` | Operator RPC helper: send with the admin key, simulate, account reads, program deployment. |
| `src/deployment.ts` | Program deployment and creation of a Dex, a test-USDC mint and one player market. |
| `src/client.ts` | Keypair layer over the SDK for scripts and tests. |
| `src/guardian/` | Guardian service: oracle cranks, keeper, opening auction, transfer fixing, relay of verified fees, deficit reset, HTTP API. |
| `src/config.ts` | Risk parameters and environment configuration. |
| `scripts/` | Local validator, Agave and Wormhole installers, bootstrap, EVM deployment, UMA command line, guardian runner, buffer clean-up. |
| `tests/` | End-to-end runs that send real transactions, and unit tests of the SDK's pure parts (`tests/unit/`). |
| `agents/` | The operator's test market maker and two activity bots, one process; ordinary clients through the SDK and the public API. See `agents/README.md`. |
| `fixtures/` | A fictional disclosure document used by the tests. |
| `web/` | The web app (Vite, React, TypeScript): market page, trading, portfolio, transfers and the operator page. See `web/README.md`. |
| `types/` | Browser globals for the SDK's DOM-only typecheck. |

## Requirements

- Node.js ≥ 22.9 and pnpm
- git, curl, bash
- Agave ≥ 4.4.1 for the local validator (`pnpm install:agave` downloads 4.4.2 into `.tools/`)
- About 4 GB of disk for the Lean toolchain used by the program build
- [Foundry](https://book.getfoundry.sh) (`forge` to build the EVM contract, `anvil` for the end-to-end run)

## Quick start (local validator)

```bash
pnpm install
pnpm build:programs      # builds programs/elf/*.so and verifies checksums (about 5 minutes the first time)
pnpm build:evm           # builds evm/out (TransferFeeOracle)
pnpm install:agave       # once; or set AGAVE_BIN to an existing Agave ≥ 4.4.1 bin directory
pnpm install:wormhole    # once: copies the Wormhole core program from devnet into .tools/ for the local validator

pnpm localnet            # terminal 1: clean local validator on 127.0.0.1:8899 (runs until stopped, prints nothing)

pnpm typecheck           # terminal 2: Node code, and src/sdk as browser code (DOM types, no Node types)
pnpm test:unit           # SDK unit tests, no validator needed
pnpm test:e2e            # full flow incl. UMA, Wormhole, fixing    → results/e2e-localnet.md      (about 8 minutes;
                         # starts anvil as a fork of Sepolia: EVM_FORK_URL, a public endpoint by default)
pnpm test:deficit        # deficit-mode exit                    → results/e2e-deficit-localnet.md (about 2 minutes)
pnpm test:wallet         # two wallets through the SDK only     → results/e2e-wallet-localnet.md  (about 2 minutes)
pnpm test:programs       # program regression (roles, liquidation modes, impact fee, LimitMatcher ownership)
                         #                                      → results/programs-localnet.md    (about 2 minutes)
pnpm test:recovery       # guardian-driven deficit recovery     → results/deficit-recovery-localnet.md (about 4 minutes)
bash programs/check-proofs.sh   # optional: build the upstream proof files against the patched source (about 5 minutes)
```

The validator is ready when `getHealth` on `http://127.0.0.1:8899` returns `ok`. Stop it when you are done: its
ledger under `data/ledger` grows quickly.

`pnpm localnet` keeps 1,000,000 shreds of ledger. With the former 10,000, the validator cleaned its ledger about
every 500 slots (4 minutes) and then kept only 60 to 80 slots, about 30 seconds (measured on 2026-12-03 under test
load, at about 150 shreds per slot). An indexer that was more than about 30 seconds behind at a cleanup, or a
guardian that was stopped for longer, lost history: the indexer records that as a gap. 1,000,000 shreds keep roughly
45 to 55 minutes at that rate. The ledger directory measured 3.9 to 5.3 GB over 15 minutes with the former limit,
most of it purged data that RocksDB had not compacted yet. With the new limit, the ledger directory of a fresh
validator grew from 17 MB to 2.65 GB in 15 minutes: idle, one `pnpm test:e2e`, then idle again (measured on
2026-12-03 on a private validator). The peak and the end size are the same, because in those 15 minutes (1,826 slots)
the limit was not reached and nothing was cleaned up. The directory grew by about 175 MB per minute on average. At
that rate it would reach about 8 to 10 GB at the first cleanup after 45 to 55 minutes; that figure is an
extrapolation, not a measurement. The new limit applies after the next `pnpm localnet`, which resets the chain.

Both test scripts deploy the programs if needed, create a fresh market, start the guardian in-process and
check every balance against on-chain accounts. On a local validator the admin keypair is created
automatically in `.keys/` and funded by airdrop.

### Demo market (local validator only)

`pnpm demo:localnet` is a demo tool for a local validator. It is not a test. It stops with an error if
`SOLANA_RPC_URL` is not a local address or if the node serves devnet, testnet or mainnet.

```bash
export ADMIN_USER=demo-operator ADMIN_PASSWORD='<a test password of at least 16 characters>'   # terminal 2
pnpm demo:localnet --price 5000000
```

In one step, with real transactions, the script does these things:

1. It deploys the programs if necessary and creates a fresh closed market. Its player is made up, "Tomas
   Quillfeather" of "Saltmarsh Albion FC" unless you pass a name, `--club` and `--position`, and the record marks the
   player as fictional (`player.fictional` in `GET /config`).
2. It starts the guardian and its HTTP API in the same process.
3. Three test wallets (alice, bob, carol) get SOL and 5000 test USDC from the admin key, and each deposits 2000.
4. Alice rests a bid and bob rests an ask at the `--price` (default 5000000 USD, that is 5.00). These orders cross in
   the opening auction.
5. The script signs in with the localnet test account (`ADMIN_USER`, `ADMIN_PASSWORD`) and opens the market through
   the API (`POST /admin/open`).
6. Carol rests two bids and two asks inside the trade band, 1% and 2% from the mark.

The opening price is demo input from the person who runs the script. It is not a valuation. After the setup, the
guardian keeps running on `GUARDIAN_HOST:GUARDIAN_PORT`. Stop it with Ctrl-C, and start it again later with
`pnpm guardian` and the same two variables. The three wallet keypairs are in `data/demo-wallets/`. Each run replaces
`data/deployment.localnet.json` and the wallet files.

## Running the service

```bash
pnpm bootstrap "Player name" 5000000 --club "Club" --position "Forward"   # deploys programs if needed, creates a closed market
pnpm guardian                            # oracle, keeper, fixing; HTTP API on GUARDIAN_HOST:GUARDIAN_PORT (127.0.0.1:8787)
```

`pnpm bootstrap --fictional` marks a made-up player of a test market (`player.fictional` in `GET /config`; records
written before this flag existed read as `false`). `pnpm bootstrap` writes `data/deployment.<cluster>.json`. That file must
stay private: it is written with mode 600, and a record that other users can read is set to mode 600 when it is
loaded. Off localnet the scripts refuse an admin keypair file that other users can read (`chmod 600` fixes it).
Claims and faucet records are written atomically (a temporary file, then a rename). State and claims files of the
older per-cluster format are taken over by a market only if they were last written after the market was created.
Whether the market is open is then read from chain, and an active claim is kept only for an open market in a fixing. Club and position are optional facts shown in the app; the placeholder price only matters until the
opening auction. Users do not go through the service to trade: they sign their own transactions.

### Operator account

The operator endpoints need a signed-in operator. There is one account, configured on the server:

- `ADMIN_USER` is a custom username. The guardian refuses `admin` and `root`.
- `ADMIN_PASSWORD_HASH` is the argon2id hash of a password of at least 16 characters. `pnpm admin:hash` reads the
  password from the terminal without echo and prints the line to put into the environment. The plain password is
  never stored.

Off localnet the guardian refuses to start if either variable is missing or the hash is not a valid argon2id hash, and
it refuses a plain `ADMIN_PASSWORD`. On localnet a test account may give `ADMIN_PASSWORD` instead of the hash. Without
`ADMIN_USER` on localnet, every operator action is refused.

`POST /auth/login` with `{username, password}` sets a session cookie: a random 32-byte id, `HttpOnly`, `Secure` (not
on localnet), `SameSite=Strict`, `Path=/`, valid for one hour. Sessions are kept in memory, so a restart signs the
operator out. A wrong username and a wrong password get the same answer. After 5 failed attempts from one client
address (behind Caddy, the forwarded address, `GUARDIAN_TRUST_PROXY=1`), sign-in is refused for 15 minutes with HTTP
429 and `retry-after`. The sign-in and operator routes send no CORS headers and refuse a request whose `Origin` is not
the site's own origin (HTTP 403). The guardian writes every sign-in and every operator action, with the username, the
client address and the time, to its log and to the `audit` table of its store. No API route serves the audit.

`GUARDIAN_CHECK_CONFIG=1 pnpm guardian` loads and checks the configuration, including the operator account, and exits
with 0 or 1 without starting anything. It prints the name of each check and its outcome, never a value.

This authenticates the operator to the guardian only. The guardian still holds the hot keys.

### HTTP API

The wire format of every endpoint is defined in `src/sdk/api-types.ts`. Amounts are decimal strings in E6 fixed
point; public keys are base58. Errors answer with a non-2xx status and `{ "error": "..." }`.

| Request | Auth | Purpose |
|---|---|---|
| `GET /health` | — | Whether the guardian loop made progress recently; current slot; last error |
| `GET /health/ops` | — | What the operator must act on, by category: low guardian SOL, low relay ETH, a stale oracle, a stuck transfer claim. HTTP 200 when nothing needs attention, 503 with `problems` (code and message, no amounts or identifiers) otherwise. Cached for 60 seconds |
| `GET /config` | — | Public deployment data for browsers: cluster, RPC URL, program ids, Dex, mint, vault, market, player, risk parameters, faucet settings, and `operatorAccounts`: the accounts the operator runs on the market (a test market maker, activity bots) with their purpose, read from `BALLMARK_DATA/agents/operator-accounts.json`. No secrets |
| `GET /markets` | — | The markets index (`MarketSummary[]`, one entry per market): slug, player, phase, mark, long open interest, cap, the indexed opening, the mark 24 h ago, volume and number of trades in the last 24 h, `simulated24h` (the part of that volume and those trades in which both sides are disclosed operator accounts; users' activity is the rest), a sparkline series `mark24h` (at most 48 points: the opening or the mark at the window's start, then the last mark per 30 minutes), `indexedSince`. The 24-hour figures are null unless the indexed history is complete for the whole window and the indexer is within 150 slots of the chain read; never partial sums. Cached for 1 second |
| `GET /state` | — | Market state read from chain: phase, mark, trade band, premium, oracle age, open interest, cap, ADL indices, deficit flag, active claim |
| `GET /book` | — | All live resting orders of the market, aggregated from the personal books (refreshed at most once per second) |
| `GET /accounts/:owner` | — | A wallet's portfolio and order-book accounts at their derived addresses (null when not created) and its test-USDC token account address. Accounts at other addresses: SDK `findTradingAccounts` with `scan` |
| `GET /accounts/:owner/activity` | — | The wallet's indexed history: account creation, faucet grants, deposits, withdrawals, orders, fills, liquidations, ADL reductions, forced closes |
| `GET /portfolio/:address` | — | One portfolio (`PortfolioSummary`): capital, locked margin, equity, margins, withdrawable, side, size after ADL, pending profit |
| `GET /history/mark?since&limit` | — | Confirmed oracle updates, oldest first, each with its kind (opening, follow, heartbeat, carry; unknown if the guardian did not send it) |
| `GET /history/trades?limit&before` | — | Indexed fills, newest first |
| `GET /events?limit&before` | — | Market events with a plain sentence each: opening, open-interest cap changes, fixing steps, liquidations, ADL, deficit reset, guardian warnings |
| `GET /auction` | — | Opening auction: indicative clearing price and matched quantity before the opening, the opening price after |
| `GET /fixings?limit`, `GET /fixings/:id` | — | Transfer claims with status history and document metadata: the latest `limit` (default 100, at most 500), oldest first |
| `GET /fixings/:id/document` | — | The stored source document (SHA-256 in the `x-sha256` header). PDF and common images are shown inline; every other type is a download. Never sniffed, and sandboxed unless PDF |
| `POST /fixings` | — | Propose a transfer: `{player, feeUsd, source, proposer}` with either `documentUrl` (the guardian downloads it) or `documentBase64` (an upload, stored without an address), not both. Text fields at most 100 characters; at most 20 proposals wait for a decision; 5 per client address and hour (`FIXINGS_PER_IP_PER_HOUR`, no limit on localnet). With self-service on (a fictional player and the operator's switch, see "How the market works") the guardian submits the proposal to UMA at once with its own bond, and refuses it with 409 when a limit applies |
| `POST /fixings/:id/review` | operator session | Submit a proposal to UMA: the guardian asserts the fee and posts the bond. Nothing changes on Solana. Refused (HTTP 409) before the opening, and (HTTP 503) without an EVM connection |
| `POST /fixings/:id/approve` | operator session | Always refused (HTTP 409): nobody approves a fee, UMA decides |
| `POST /fixings/:id/reject` | operator session | Drop a proposal that was not submitted |
| `GET /admin/demo-transfers`, `POST /admin/demo-transfers` | operator session | The self-service switch (`{"enabled": true}` or `false`, fictional player only, audited), its limits and the usage of the last 24 hours |
| `POST /admin/retire` | operator session | Retire a test market (fictional player only): closed to new positions for good (`maxOi = 1`), phase `RETIRED`, and off the markets list in the app. No position is closed: holders close and withdraw as usual, and the guardian keeps cranking and running the keeper. The operator's agents that hold a position rest reduce-only orders at the mark, so that holders can close against them |
| `POST /admin/open` | operator session | Run the opening auction and open the market. With `{"atMark": true}`: open at the current mark, only without crossing orders and only for a closed market of a fictional player or to reopen after a deficit reset; refused (409) otherwise. `GET /auction` says whether it is allowed now (`atMarkAllowed`) |
| `POST /auth/login` | — | Operator sign-in: `{username, password}`; sets the session cookie. HTTP 401 for wrong credentials, 429 after 5 failures |
| `POST /auth/logout` | — | Ends the session and clears the cookie |
| `GET /auth/session` | — | `{signedIn, username?, expiresAt?}` for the caller's cookie |
| `GET /auth/check` | operator session | For the reverse proxy in front of the agents' control API: 204 for a same-origin request with a valid session, 403 from another site, 401 otherwise. No body |
| `POST /faucet` | — | Test facility: `{owner}` receives test USDC in its associated token account, and SOL for fees (see below). HTTP 429 with `retryAfterSeconds` when a limit applies |

API reads use their own RPC connection with its own `RPC_MAX_RPS` budget, so keeper and oracle transactions never
wait behind them. With `READ_RPC_URL` set, the API reads and the indexer use that endpoint, and the guardian's own
`SOLANA_RPC_URL` carries only the loop, the keeper, the faucet and the transactions. The indexer and the API reads then
share one request limit on that endpoint (`READ_RPC_MAX_RPS`, default 5), and a cached read starts no second load
while one runs. `GET /state` and `GET /health` are cached for 1 second, `GET /book` for 1 second, `GET /auction`
for 2 seconds and `GET /config` for 10 seconds.

A transfer fee is the price the mark is carried to, so a proposal and an approval are refused when the fee is above
the core's highest price or when the open-interest cap at that price (25,000 test USDC / price) would be below one
unit, that is above USD 25 billion.

Lists take `limit` and `before`; pass the answer's `nextBefore` as `before` for the next page. The history comes
from the guardian's indexer, which polls the market account, the Dex account and the LimitMatcher program for new
transactions and keeps what it derives in `data/store.<cluster>.<market>.sqlite`. A local validator keeps only
limited transaction history (see the quick start), so history is complete only for periods in which the guardian ran.
If a listing of signatures reaches slots that the node purged, the node answers "slot cleaned up". The indexer then
lists the newer signatures in smaller pages and records a gap only when it needed the purged slots. A gap is
reported as a guardian warning in `GET /events`. A node of a load-balanced endpoint can list a transaction before it
can return it. The indexer then stops at that transaction and asks again in its next polls. It counts the
transaction as a gap only when the transaction is older than the node's history, or after 5 polls. Each poll also
lists the last 150 slots below where it stopped again, for signatures that a node listed late.

The faucet gives SOL by airdrop on a local validator. Elsewhere it sends 0.02 SOL from the admin key, at most once per
wallet and only to a wallet with less than 0.01 SOL. It stops the SOL part, but not the test USDC, after 25 SOL grants
in an hour or when the admin balance would fall below 3 SOL, which the guardian needs for its own transactions. The
reserve check counts the whole cost of a grant: the SOL part, the rent of a new token account (about 0.002 SOL) and
the fee. If even a grant without SOL would go below the reserve, the faucet answers HTTP 503. Grants run one at a
time, so every check sees the grants before it. Every wallet may receive one grant per hour; every client address 5
per hour (no per-address limit on a local validator, where every client is 127.0.0.1); all clients together 200 per
hour. An IPv6 client is counted by its /64 network, because a client can usually pick any address in it. The client
address is the socket's peer. Only with `GUARDIAN_TRUST_PROXY=1` is it the last `X-Forwarded-For` entry, which a
reverse proxy in front of the API adds. `GET /config` shows in `faucet.solLamports` what a grant includes now.

A proposal can name a document URL that the guardian then downloads. Off a local validator the URL must be https, the
host must resolve only to public addresses (checked again on every redirect, at most 3), and the document is limited
to 10 MB and 15 seconds. On a local validator http and private addresses are allowed for the test document server
(`DOCUMENTS_ALLOW_PRIVATE_HOSTS`, on by default on localnet only).

The cluster is decided at start from the node's genesis hash, not from the RPC URL: an SSH tunnel to devnet on
127.0.0.1 is devnet. Mainnet-beta is refused. Another hash counts as a local validator only when the RPC host name is
exactly a loopback name. Off localnet the guardian refuses to start without `PUBLIC_RPC_URL`, because `GET /config`
would otherwise publish its own RPC endpoint, which can carry a private API key.

`GET /config` is cached for 10 seconds. An unexpected error answers HTTP 500 with `{ "error": "internal error" }`;
the details go to the guardian's log. The public routes send `access-control-allow-origin: *`; the sign-in and operator
routes send no CORS headers. The API has no TLS of its own; keep it on 127.0.0.1 behind a TLS proxy (deploy/).

### Browser SDK

`src/sdk/` is the code a wallet needs, and it runs in a browser: it uses no Node module and no `process`.
`pnpm typecheck` checks it with the DOM library and without Node types (`tsconfig.sdk.json`). The web app installs the
`buffer` package as `globalThis.Buffer` before it loads the SDK. All amounts are E6 `bigint`s. The script client,
the guardian and the tests use the same builders, so every instruction has one implementation.

| Area | Exports |
|---|---|
| Configuration | `chainConfig(GET /config)`, `rpcFetch` for `new Connection(url, { fetch })` with time limits and retries |
| Accounts | `findTradingAccounts`, `derivedAccounts`, `createTradingAccountIxs`. A wallet's portfolio and order book live at addresses derived from the wallet, so the wallet is the only signer and finds them again on any device |
| Reads | `readUserSnapshot` (market, portfolio, orders, test USDC and SOL from one call), `marketView`, `portfolioView`, `freeOrderSlot` |
| Builders | `depositIxs`, `withdrawIxs`, `placeOrderIxs`, `cancelOrderIxs`, `fillIxs` |
| Limits | The planner models LIMIT orders only. Stop-loss, take-profit, trailing and TWAP orders, and one-cancels-other links, placed by other clients are not in `GET /book` and are not planned, so the shown depth can differ from what fills; the simulation in `previewTake` shows what the chain does |
| Configuration | `verifyChainConfig(conn, cfg)`: one RPC call that checks the data from `GET /config` against the chain (programs executable, Dex and market owned by the core, market of this Dex and id, mint, decimals and vault of the Dex). Run it once after loading the configuration |
| Trading | `planTake` (with `slippageBps`, default 10: a fill at the mark may follow the mark by that much against the taker; the plan and the preview report `worstAcceptablePrice`), `planClose` (pass the position with its `rawBasis`, the `MarketView` and `makers`, each maker's raw basis on the other side: each fill is replayed as the core executes it, so a close ends at exactly zero), `previewClose` (closes the whole position from a fresh read; `previewTake` with `reduce: true` for a part, both read the makers themselves), `previewTake` (simulation: fills, trade fee, spread, price-impact fee, account after), `takeIxs` |
| Transactions | `simulate`, `sendAndConfirm` (confirmation by polling, no websocket), `TxFailure` with `describeFailure` |
| Other | `parseCoreEvents`, `liquidationMarks`, `createApiClient` for every endpoint above |

`sendAndConfirm` simulates, asks the wallet to sign once, sends with preflight, and polls the signature status while
it sends the same signed bytes again. A failure has one of six kinds: `rejected` (the wallet did not sign),
`simulation` (it would fail, no fee), `program` (it failed on-chain, the fee was paid), `expired` (it can no longer
execute, so a retry is safe), `rpc` (the endpoint failed) and `timeout` (the outcome is unknown: look at the account
before trying again). `tests/e2e-wallet.ts` uses the SDK exactly as the web app does.

## Web app

The web app in `web/` uses the browser SDK and the guardian API. Users sign their own transactions with a Wallet
Standard wallet, or on localnet and devnet with a test wallet whose key stays in the browser.

```bash
pnpm demo:localnet --price 5000000        # terminal 2, with ADMIN_USER and ADMIN_PASSWORD set: a fresh market, opened, with resting orders
pnpm web:dev                               # terminal 3: http://localhost:5173, forwards /api to GUARDIAN_URL (default 127.0.0.1:8787)
```

`web/README.md` describes the configuration, the build, the unit tests (`pnpm web:test`) and the browser tests
(`pnpm web:e2e`) with their prerequisites.

## How the market works

Price unit: `1.000000` = USD 1 million, so a price in E6 units equals a fee in whole US dollars. Collateral and PnL
are in a USDC-like token (the prototype mints its own test token). A fee disclosed in another currency is converted
with the ECB reference rates of the disclosure date, or of the latest earlier date with published rates (the claim
text of `evm/src/TransferFeeOracle.sol`, rules version 2).

Several markets run side by side, one per player. Each has its own Dex (an isolated account and margin per market) on
the same programs and the same test-USDC mint, and its own feed bound to the TransferFeeOracle contract. The API serves
every market's routes under `/m/<slug>/`, and the default market's also without the prefix. `deploy/markets.json` lists
the markets that the guardian creates before it starts (`pnpm markets:create`).

- **Leverage** is 1x: initial margin is 100% of notional, maintenance margin 20%. Funding is zero.
- **Opening.** The market is created closed (`maxOi = 1`). Users rest limit orders; the guardian clears them
  at one price, sets the empty market's mark to it and opens the market. Only volume that could trade between
  different wallets counts: a wallet's own crossing bids and asks net out (the core rejects a trade of a wallet with
  itself), of two orders linked one-cancels-other only the larger counts, and each wallet's free collateral pays for
  its net side once. The guardian refuses to open at a price outside the core's range or without a valid cap.
  "Closed" is not fully closed: `maxOi = 1` is one raw unit, so positions of 0.000001 units can exist before the
  opening. When they do, the mark may move only one band step (3%) per update, so the guardian carries it to the
  auction price step by step, as in a fixing, and opens the market when it arrives (measured on localnet: 1.00 to
  5.00 in 55 steps, about 2 minutes, `pnpm test:opening-dust`). A true closed state would need a change of the core.
- **Trading.** Each user has a personal LimitMatcher order book. A taker fills a maker's resting order with
  one signature. Trades must be within ±3% of the mark. Opening costs 0.2% per side.
- **Internal oracle.** The core keeps an average of how far opening trades executed from the mark
  (`premiumEwma`, capped at ±3%). The market's oracle authority is the EwmaOracle program. Its permissionless
  crank moves the mark by `mark × premium × min(dt, D) / D` with `D = 4,800` slots, and the core consumes the same
  share of the premium. Resting orders do not move the mark. A trade that pushes the premium pays a price-impact fee.
  The guardian sends the crank every 150 slots (about a minute, `GUARDIAN_CRANK_SLOTS`); anybody else can send it
  too. A slower crank takes larger steps along almost the same path, because each step uses `min(dt, D) / D`.
- **Transfer fixing.** Anyone proposes `{player, fee, source, document}`; the document is downloaded and
  stored with its hash. A proposal changes nothing. The operator submits it to UMA's Optimistic Oracle as an
  assertion with a bond (anybody can also assert on the contract directly). During UMA's challenge period the market
  trades as usual. If nobody disputes, or UMA's vote confirms a disputed assertion, the fee is published as a
  Wormhole message and brought to the market's price feed on Solana. From then the oracle steps the mark toward the
  fee by at most 3% per update. For this walk the guardian disables new positions, and its keeper liquidates
  positions that fall below their maintenance margin; afterwards it restores the cap. `docs/ORACLE.md` has the full
  lifecycle. A proposal can be submitted only after the opening.
- **Self-service transfer fees (test markets only).** On a market of a fictional player the operator can turn on, on
  the operator page, that the guardian submits every proposal to UMA itself, with the operator's bond and gas. Then a
  visitor can try the whole path alone. A fee that nobody disputes moves the mark for every position in the market.
  The switch is stored in the guardian's store, so it survives restarts and deployments, and every change is in the
  audit log with the operator's name and the time. A real player's market refuses it. The guardian enforces these
  limits and the operator page shows the usage against each:
  - one fee on its way at a time, and 30 minutes after each fixing (`DEMO_FEE_COOLDOWN_SECONDS`)
  - a fee between 0.5 and 2 times the market's own mark (`DEMO_FEE_MIN_BPS`, `DEMO_FEE_MAX_BPS`)
  - at most 6 submissions in any 24 hours (`DEMO_FEE_MAX_PER_DAY`)
  - at most 0.02 ETH of network fees in any 24 hours, measured from the transaction receipts of the assertion, the
    settlement and the publication (`DEMO_FEE_MAX_WEI_PER_DAY`)
  - at most 2 bonds posted at a time; a disputed claim keeps its bond until UMA's vote (`DEMO_FEE_MAX_OPEN_BONDS`)

  The counts come from the stored claims, so a restart neither resets nor doubles them (`pnpm test:oracle-recovery`,
  section 5).
- **Direct assertions on the contract.** The TransferFeeOracle contract has no owner and no allow list. Anybody with
  Sepolia ETH and the bond token (which anybody can mint on Sepolia) can assert a fee for any market, at any value
  from USD 10,000 to USD 1 trillion, without our app. None of the limits above applies to that: not the fictional-player
  rule, not the fee band, not the daily limits, not the switch. The guardian discovers such an assertion, shows it as a
  claim, and settles, publishes and delivers it like its own, so it pays the gas for them; anybody else can do these
  steps too. The only protection is UMA: anybody can dispute within the challenge period (300 seconds on the public
  test market) with an equal bond, and a disputed assertion waits for UMA's vote. A true-looking fee for a fictional
  player cannot be disproved, so on a test market a direct assertion that nobody disputes will move the mark.
  The fixing does not clear the trade premium: premium left from earlier trades keeps moving the mark after the
  carry (measured on devnet with the earlier oracle: 10.000000 to 10.000403 within a minute). This is the implemented behavior.
- **Liquidation and ADL.** Below its maintenance margin a position can be liquidated in either of the core's two
  modes. A takeover (mode 1) moves it to the liquidator's portfolio at the mark. A close at the mark (mode 0) reduces
  the opposite side pro rata (ADL), and those positions keep the profit earned so far. After each mark move the
  keeper settles the positions with a loss, liquidates, and then settles the positions with a gain. The guardian's keeper sends
  mode 0 only. Anyone can send either mode, but nobody runs takeovers. After ADL a close needs care: a netted fill of the core's close cap against
  a maker who can close only part of it ends one raw unit (0.000001 units) beyond zero, because the core first closes
  that part with the raw reduction rounded up. The SDK plans one raw unit less in that case, which ends at exactly
  zero (measured on localnet, `pnpm test:close-exact`).
- **Deficit reset.** If a loss outgrows the loser's collateral, the market enters deficit mode. The guardian winds it
  down, closes the remaining positions at the mark (`ForceClosePair`), pays winners from what the losers paid in and
  reopens the same market closed: `maxOi = 1` and Reopen go in one transaction. Ordinary trading resumes only when the operator opens it
  again (`POST /admin/open`): by auction, or at the current mark when no orders cross. A fixing that the deficit interrupted finishes on the closed market first, and the opening is
  refused until it is finished. Orders from before the reset keep resting, but they cannot fill at prices outside the
  band. `pnpm test:recovery` runs this with two guardian restarts. After the exit window, anyone can close
  the remaining positions and send `ResolveMarket`, which ends the market for good. The guardian then stops working on
  it. Winners' claims are paid by the permissionless `ClaimResolved`, which neither the guardian nor the web app sends
  today. The operator or anyone else has to send it. Only a core change can prevent the resolve.

A close in which both sides reduce (core trade mode 1) can execute outside the ±3% band when the taker gives a limit
price. `pnpm test:close-band` measured on a local validator: a close at 6 times the mark executed and only moved money
between the two parties; the payer must keep its capital and its initial margin (otherwise errors 108 and 107); the
mark and the premium did not change. It lets two holders of opposite positions exit each other at any agreed price.
It does not solve the price deadlock below, because it needs such a holder on the other side and moves no mark.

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
export TRANSFER_FEE_ORACLE=0x... EVM_FROM_BLOCK=...     # from `pnpm deploy:evm` (docs/ORACLE.md)
pnpm bootstrap "Player name" 5000000
```

An interrupted deployment resumes from `data/deploy-*.devnet.json`. `pnpm tsx scripts/close-buffers.ts`
reclaims SOL from abandoned loader buffers.

### How the code behaves on an unreliable endpoint

- Every RPC request has a 30-second limit. For reads, network errors, time-outs and HTTP 502, 503 and 504 are retried
  up to four times with growing waits. A `sendTransaction` request is never repeated by this layer. web3.js retries HTTP 429 itself. `RPC_DEBUG=1` prints every answer that is not HTTP 200.
- Transactions are confirmed by polling their signature status, not over a websocket. While a transaction is not
  seen, the same signed bytes are sent again.
- A transaction is signed again only after its blockhash expired without it, or when it was never sent. If its
  outcome is unknown, the code reports `timeout` and the guardian decides again in its next step from chain state.
- The guardian and the indexer retry a failed step in their next round. `GET /health` shows the last error of each.
- The public devnet endpoint limits `getTransaction` more strictly than other calls. On 2026-12-03 it refused batches
  of 8 or more of these calls, and a second batch of 5 within about 3 seconds. A refused request also uses the budget,
  so automatic retries can keep it used up. Off a local validator, the indexer reads at most 5 transactions per
  batch and waits about 1 second per transaction before the next batch. Its connection does not retry HTTP 429. After
  a rate-limit answer, the indexer makes no request for 15 seconds and then continues where it stopped.
- The public devnet endpoint can answer a JSON-RPC batch in a different order than the requests (seen on 2026-12-03;
  JSON-RPC allows it). The indexer matches each transaction in a batch answer by its own signature.

### Status on 5 December 2026

- A deployment with the on-chain oracle runs on devnet and Sepolia: core `4wgFUSYLAbGezLQGxkyrrh6gY1EjSxDFSBUsitsLZQfG`,
  LimitMatcher `BvwH5v1QExiVNc63JiuetggW7Y47qPQTqWSd5RFE66Aw`, EwmaOracle `8aRF1opBjUcqbYhCYaNtsM45PhpHsTZpCzTfzNgrdqS2`,
  FixingFeed `5V6cPHvyKvuNVSXLkQkDx1tbzc7zekJVH1PJpzCfQq7T`. The market of the public app is
  `2hEE1wYHcPwUBmuQuhVkfyUtfj8xGmu7cddqfHVKEz5A` (a fictional player), bound to TransferFeeOracle
  `0xBF73a0EDd7495ad1dF3D16909417a17039623233` on Sepolia (challenge period 300 s, chosen for the demo). It waits for
  its opening auction. A first market with a 7,200-second contract (`8sNgwZzPqYr4EN4iLgpwUJudB7j2ah3XTnMTHCws9FQh`,
  `0x4F3e1545B15f4E48ecCe53435D42F546eF159c6A`) is superseded; it never opened.
- `pnpm test:e2e` on devnet and Sepolia, 5 December 2026: 55 of 55 checks, with a private devnet endpoint and a test
  contract with a 120-second challenge period. The fee went from its assertion on UMA through the real Wormhole
  guardian's signature to the market's feed and walked the mark from 5 to 10 in 24 steps, with a liquidation and ADL.
  The two dispute checks run only on the local fork, because nobody can decide UMA's test vote on Sepolia.
- The deployment of `main` before the on-chain oracle (core `Ab4UMHF7KPQzMUBohN7LzNYAADgcGCVFdvtgJFjeeizN`,
  LimitMatcher `CbDikqAgJQtiWE1epmemXPiUXCYjnJNoXMwZwAwEjVoa`) is unchanged and runs the previous core. This version
  of the code does not run its market.
- Not run on devnet: the deficit, recovery, close-band, opening-dust and close-exact tests (they run on a local
  validator).
- Free plans of EVM endpoints can allow log queries over 10 blocks only; the relay then uses 10 (`EVM_LOG_RANGE`).

### Run plan

1. Deploy the contract (`pnpm deploy:evm`, docs/ORACLE.md) and create a market (`pnpm bootstrap`) with a separate
   `BALLMARK_DATA` for each deployment. Programs are reused from `programs.devnet.json` in that folder.
2. Set `SOLANA_RPC_URL` to a private devnet endpoint, `PUBLIC_RPC_URL` to the endpoint browsers use, and the relay's
   variables (`EVM_RPC_URL`, `EVM_PRIVATE_KEY`, `TRANSFER_FEE_ORACLE`, `EVM_FROM_BLOCK`).
3. For a lasting service, follow `deploy/README.md` (one server, systemd, Caddy).
4. Each test creates its own market and starts its own guardian; give it a `GUARDIAN_PORT` that a running guardian
   does not use. The full e2e run costs about 0.4 SOL; its six users get 0.05 SOL each for rent.
5. Keep the reports in `results/`. Record the cluster, the endpoint, the duration and every check that did not
   match.

## Trust assumptions

- No key can set the mark: the market's oracle authority is the EwmaOracle program. But the guardian holds the
  market admin key, and the core lets the market admin replace the oracle authority (`UpdateMarketAuth`, role 1).
  The admin can also change the open-interest cap, start a wind-down at any time, reopen a wound-down market, and
  set the price of a closed market without positions (the opening). Margins, fees and the impact-fee rate are
  fixed at market creation. `programs/README.md` lists every authority. Users must still trust the operator.
- A transfer fee becomes effective when UMA's Optimistic Oracle settles its assertion as true: nobody disputed it
  in the challenge period, or UMA's vote confirmed it. A false assertion that nobody disputes moves the mark.
- The Wormhole guardians can sign a message that was never sent, and so set any fee. A bug in the Wormhole core
  program on Solana would allow the same.
- The admin key is also the upgrade authority of all four programs and the mint authority of the test token.
- `docs/ORACLE.md` has the full table.

## Known limitations

Open problems that block any use with real money:

1. **Permanent price deadlock.** The core rejects trades outside ±3% of the mark. If expectations move far
   from the mark, nobody trades, so the mark cannot follow; the market can stay stuck until the next official
   transfer, or forever.
2. **Slow, expensive price discovery.** The mark moves at most 3% per 32 minutes, and with the impact fee at
   100% the side pushing the price pays more than the PnL it creates.
3. **Wash trading is only made expensive, not prevented.** The fee setting was measured on a 2x market, not
   re-measured at 1x, and several attack patterns are untested.
4. **Centralized admin key, and transfer fees that depend on UMA and Wormhole** (see above).
5. **Information advantage around a transfer.** Whoever sees the disclosure first can trade against resting
   orders at the old mark. UMA's challenge period makes the coming fixing public for hours before the mark moves.
6. **Collateral withdrawal before a fixing.** The losing side can withdraw everything above its initial margin
   before the mark moves, so winners can only rely on the losers' initial margin.
7. **Proofs.** Two upstream theorems build against the patched source only with `programs/proofs/c1-proof-repairs.patch`,
   and one of them is weaker afterwards: a stranger can wind down a stale market only after about 30 more days. Apart
   from the market-admin signature, which an upstream theorem still requires for every `UpdateMarketAuth` role, no
   theorem covers the code that the patch adds. The patched programs are not formally verified and have not been
   audited.
8. **No takeover bot.** Takeovers (mode 1) are open to anyone, but nobody runs them. A capital-funded takeover client
   was evaluated and not built for the hackathon. During an approved fixing a takeover is a known loss or a known gain
   for the taker. A client funded by the operator then trades on the operator's own decisions.
9. **Weak anchor.** Most transfers never publish an official fee; a market whose player is never transferred
   for a disclosed fee has no external anchor at all.
10. **Haircut order in a deficit.** If deficit mode has not started and the pool covers the claims settled so far, the
    core pays a winner in full. The keeper therefore settles in a fixed order. First it refreshes every unsettled
    position whose loss is larger than its unpaid profit, because only such a refresh adds money to the pool. The sign
    comes from the core's K indices, so a position that stayed unsettled over several mark moves is sorted by its net
    result. Then the keeper liquidates every position below its maintenance margin, so that a bankruptcy starts
    deficit mode. Only then does it refresh the positions with a gain, and it checks the margins once more. In deficit
    mode the core holds profit back until every position is closed. Then it pays pro rata. `pnpm test:recovery` checks
    the order, the split, and a position that stayed unsettled over two moves in opposite directions. RefreshLeg is
    permissionless, though. A winner whose position someone else settles before the keeper liquidates a bankrupt loser
    is still paid in full.

Operational limits of this prototype:

- The lock that stops a second guardian works only for guardians that share one data directory. A guardian started
  elsewhere with a copy of the deployment record is not detected. The lock file holds the process id and start time,
  so a later process that got the same id (after a container restart) is not taken for the guardian; without `ps`
  the start time cannot be checked and an alive id counts as running. The lock is released on exit, SIGINT and SIGTERM.
- Indexed history is complete only while the guardian runs, or was stopped for less than the node's history: about
  45 minutes with `pnpm localnet`, longer on devnet.
- The indexed history cannot show the price-impact fee of a side that paid a spread (no event carries it), and shows
  ADL reductions only for liquidations that this guardian sent and that executed as their simulation before sending
  showed (same raw close, fee and shortfall). For any other liquidation `qty` is the raw basis closed, before the ADL
  index: the event and the activity entry then have `qtyKind: "raw"` (else `"units"`), and the sentence says that the
  size in units is not known.
- Two browser tabs of one wallet can place limit orders into the same slot of its book within about a second: the
  LimitMatcher replaces an occupied slot without an error. The web app reserves slots within one tab; only a program
  change can close the gap between tabs.
- The keeper refreshes up to 15 positions per transaction (`GUARDIAN_REFRESH_BATCH`). If a group fails, it is sent
  again one position at a time, so one position under its margin does not hold back the others.
- State is kept in files and SQLite on one host. One operator account signs in with a password only (no second
  factor); its sessions are in memory. The API has no TLS of its own.

Third-party code and licenses: `THIRD_PARTY.md`.
