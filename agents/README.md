# Agents

This folder runs the operator's test traders of every market as one process: per market two market makers (one for the
market created before market slugs existed) and two activity bots. On a retired market they stay blocked and cancel their quotes; an
agent that holds a position rests one reduce-only order at the mark that closes it, so that holders on the other side can
close. They make the test markets usable (there is always a price) and show some trading. They are ordinary clients of the market.

Start: `pnpm agents` (or `node --import tsx agents/src/main.ts`). On the server: `deploy/ballmark-agents.service`.

## Separation rules

- The agents use only the public SDK (`src/sdk/`), the guardian's public API (`GET /config`, `GET /state`,
  `GET /book`, `POST /faucet`) and their own wallets. They have no admin key, no operator session and no special
  right. Any user could run this code.
- Nothing in `src/` or `web/` imports from `agents/`. From `src/`, the agents import only `src/sdk/`, `src/files.ts`,
  `src/redact.ts` and `src/oracle/programs.ts` (to read the market's feed account). `agents/test/separation.test.ts`
  checks both rules.
- `BALLMARK_DATA/agents/operator-accounts.json` lists the agents' wallets with a label and a purpose, so the guardian
  can disclose that the operator runs them.

## What the server enforces

`deploy/ballmark-agents.service` gives the agents an allow list, not a deny list:

- Environment: the release's `deploy/production.env` (non-secret tuning), the RPC endpoint, and the optional
  `/opt/ballmark/agents.env`, which wins. `deploy/ballmark-agents-setup.service`, a
  one-shot unit without a sandbox that the agents unit requires, creates `data/agents/` and copies the `SOLANA_RPC_URL`
  line of `guardian.env` into `/run/ballmark-agents-env/rpc.env` (memory only, root only). `guardian.env` itself is not
  loaded and not readable by the agents. The log names the RPC source the agents chose, never its address.
- Files: `guardian.env`, `/opt/ballmark/keys` and the backups are inaccessible. Of `/opt/ballmark/data` the agents see
  only `data/agents/` (read and write: their state, configuration, bot keys and the disclosure file) and the maker's key
  file `data/market-maker.json` (read only). The guardian's stores and claim records are not visible to them.
- The control API binds to 127.0.0.1. Only Caddy reaches it; every request other than GET or HEAD needs a signed-in
  operator session (`forward_auth` to the guardian's `/auth/check`).

## What each agent does

Every agent reads a snapshot each round (every 10 seconds): the market account, its own portfolio, orders and wallet,
the market's feed, and the guardian's `GET /m/<slug>/state`; while a bot of the market is active, also `GET /book`, at
most every 30 seconds (only the bots take resting orders). A pure `decide()` function turns the snapshot into
actions. Each agent signs and pays its transactions with its own key.

**Market makers A and B** (`<slug>-maker-a` and `<slug>-maker-b`, labels "Test maker A" and "Test maker B"). Each
rests 4 bids and 4 asks, interleaved: A at 0.5%, 1.1%, 1.7% and 2.3% from the mark with 500 test USDC per level, B at
0.8%, 1.4%, 2.0% and 2.6% with 1,000. The book shows 8 levels a side, 6,000 test USDC per side. Each caps its position
at 5,000 test USDC; the collateral targets (15,000 and 20,000) cover the cap plus twice the larger side, so every
quoted order can fill. Otherwise they work as the maker below. Their bots are `<slug>-bot-1` and `<slug>-bot-2`.

**Market maker** (`market-maker`, label "Test maker"). It rests 4 bids and 4 asks at 1.0%, 1.5%, 2.0% and 2.5% from
the market's mark, 500 test USDC notional per level, never across the mark and always inside the ±3% trade band. Its
position is capped at 8,000 test USDC notional. Sizes in units are derived again only when the mark has moved more than
5% since the last sizing; otherwise every oracle update would change every size. An order is replaced only when it is
missing, partly filled, or more than 25 basis points away from the wanted price. It keeps the existing maker wallet
(`MM_KEYPAIR`, default `BALLMARK_DATA/market-maker.json`).

**Activity bots** (`activity-1`, `activity-2`, labels "Test bot 1" and "Test bot 2"). A bot is flat or holds one
position. When flat, it opens 8 to 20 minutes (random) after its last position, for 1% to 5% of the open interest's
notional, clamped to 50..500 test USDC. It chooses the side so that its own opening trades net out: it keeps a ledger of
its opening notionals (buys plus, sells minus) and buys with probability 0.5 − ledger / 2,000, kept between 0.1 and
0.9. No price is used as a reference. It closes the position after 30 to 120 minutes (random) with a reduce trade. It
takes only resting orders within 1.5% of the mark, from any maker, best price first. Keys are in
`BALLMARK_DATA/agents/keys/<id>.json`, created with mode 600 on the first start.

## States

| State | When | What the agent does |
|---|---|---|
| running | no guard holds it | acts |
| blocked | the market phase is not OPEN, a transfer claim is active, the feed is active (the mark walks to a fixing), the oracle is older than 600 slots, the guardian API does not answer, SOL is below 0.005, or the daily loss budget is used | cancels its orders, opens nothing; the reason is shown |
| paused | the operator paused it | cancels its orders, keeps the position |
| stopped | the operator stopped it | cancels its orders and closes the position with reduce trades until flat, then stays stopped |

The daily loss budget compares equity + pending profit with the value at 00:00 UTC (or the first round of the day). It
resets on the next UTC day, so a blocked agent resumes by itself. The agent's own deposits raise the reference, so they
do not count as profit. Every state change and every action is kept (last 20 actions with signatures, last 20 errors)
in `BALLMARK_DATA/agents/state.json`.

## Funding from the public faucet

At start, and whenever its wallet has less than 0.01 SOL or its equity + wallet test USDC is below its collateral
target (1,000 test USDC for a bot, 50,000 for the maker), an agent asks `POST /faucet` like any user. It respects the
faucet's cooldown (`retryAfterSeconds`). It creates its portfolio and book if they are missing, and deposits its wallet's
test USDC. The faucet gives SOL once per wallet (0.02 SOL on devnet). Creating the portfolio and the book costs about
0.0148 SOL of rent, so a new bot starts with about 0.005 SOL for fees; once it falls below 0.005 it is blocked, and
someone has to send it SOL (any wallet can).

## Control API

On `127.0.0.1:8789` (`AGENTS_PORT`). It has no login: it must be reachable only through Caddy, which serves it under
`/api/agents/` with the prefix removed and checks the operator session for every request that is not a GET.

| Request | Answer |
|---|---|
| `GET /` | `{ agents, updatedAt }`: per agent its state and reason, SOL (lamports), wallet test USDC, equity, position, P&L today and since start (equity + pending profit, as described above), resting orders, last actions and errors, config. Amounts are E6 strings; `null` before the first read from chain |
| `GET /health` | `{ ok, problems, marketMaker: { quoting, expected, reason }, activity: [{ id, active, expected, reason }] }`. `ok` is false when an agent failed 5 rounds in a row, an agent has less than 0.005 SOL, or the maker is expected to quote but has not quoted for more than 60 s. The first 60 s after start do not count |
| `POST /:id/pause`, `/:id/resume`, `/:id/stop`, `POST /pause-all` | operator commands, applied next round |
| `PATCH /:id/config` | JSON body with the fields to change; 400 with a message when a field is unknown or out of bounds |

## Configuration

Stored in `BALLMARK_DATA/agents/config.json`; the defaults are in `src/config.ts`. Amounts are whole test USDC, rates
whole basis points, times whole minutes. Changes take effect next round.

| Maker field | Default | Bounds |
|---|---|---|
| `spreadBps` | 100 | 50..300 |
| `levels` | 4 | 1..4 |
| `levelStepBps` | 50 | 10..200 |
| `levelNotionalUsdc` | 500 | 50..2,000 |
| `inventoryCapUsdc` | 8,000 | 500..20,000 |
| `dailyLossUsdc` | 5,000 | 100..20,000 |
| `requoteBps` | 25 | 5..200 |
| `resizeBps` | 500 | 100..2,000 |
| `collateralTargetUsdc` | 50,000 | 1,000..200,000 |

| Bot field | Default | Bounds |
|---|---|---|
| `minGapMin`, `maxGapMin` | 8, 20 | 2..60, minGapMin..240 |
| `holdMin`, `holdMax` | 30, 120 | 5..600, holdMin..600 |
| `sizeMinBps`, `sizeMaxBps` | 100, 500 | 10..2,000, sizeMinBps..2,000 |
| `minUsdc`, `maxUsdc` | 50, 500 | 10..1,000, minUsdc..2,000 |
| `takeWithinBps` | 150 | 10..300 |
| `dailyLossUsdc` | 1,000 | 100..20,000 |
| `collateralTargetUsdc` | 1,000 | 100..20,000 |

Environment: `GUARDIAN_URL` (default `http://127.0.0.1:8787`), `AGENTS_RPC_URL` (default `SOLANA_RPC_URL`, else the public endpoint in
`GET /config`), `AGENTS_RPC_MAX_RPS` (default 3, so that the agents leave the guardian most of a shared endpoint's budget), `BALLMARK_DATA`, `MM_KEYPAIR`, `AGENTS_ROUND_MS` (10,000), `AGENTS_PORT` (8789). On
SIGTERM the process finishes its round, cancels every agent's orders (3 attempts each) and exits with code 0.
