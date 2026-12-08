# Ballmark web app

The web app for Ballmark, a test-network prototype of a perpetual futures market on one football player's transfer
value. It runs on a local validator or on devnet. Test USDC has no value, and the programs are unaudited.

The app shows only numbers that it reads from the chain or from the guardian. The guardian is the operator's
service: it runs the oracle, indexes the market's history and serves its HTTP API. The app keeps no balances of its
own and uses no estimated player valuations.

## What you need

- Node.js 22.9 or later and pnpm. Install the workspace from the repository root with `pnpm install`.
- A local validator with a Ballmark deployment, and a running guardian. The root README describes `pnpm localnet`,
  `pnpm bootstrap` and `pnpm guardian`. `pnpm localnet` resets the chain and deletes the local deployment records.
- Google Chrome, for the browser tests only. Playwright uses the installed Chrome and downloads no browser.

## Configuration

The dev server forwards `/api` to the guardian. Two settings control it. Put them in `web/.env.local`, which git
ignores, or in the environment.

| Setting | Default | Meaning |
|---|---|---|
| `GUARDIAN_URL` | `http://127.0.0.1:8787` | The guardian's HTTP API. It must match the guardian's `GUARDIAN_PORT`. |
| `WEB_PORT` | `5173` | The port of the dev server and of `vite preview`. |

Example `web/.env.local` for a guardian on port 8797:

```
GUARDIAN_URL=http://127.0.0.1:8797
WEB_PORT=5174
```

A build that is served without the dev server's proxy calls the guardian directly. If you need that, set
`VITE_API_URL` to the guardian's public address when you build. The guardian answers cross-origin requests.

A production build refuses a `VITE_API_URL` that is not https, except for localhost. For a build that serves a
public network, you can also pin the programs it accepts: set `VITE_PROGRAM_PERCOLATOR` and
`VITE_PROGRAM_LIMIT_MATCHER` to the deployed program IDs. The app then refuses a configuration that names other
programs and signs nothing.

On every network, the app checks the configuration from `GET /config` against the chain once, after it identifies
the network (SDK `verifyChainConfig`). The programs, the Dex, the vault and the market must exist as the
configuration describes them. If the check finds a problem, the app shows "This deployment's configuration does not
match the chain" with the problems, shows no market data and signs nothing. Until the check answers, nothing renders.

## Run the app

From the repository root:

```bash
pnpm web:dev
```

Open `http://localhost:5173`, or the port in `WEB_PORT`. Only one dev server can run per project folder.

The app has these pages:

| Path | Page |
|---|---|
| `/` | Markets: every market of the deployment, from `GET /markets`. The 24-hour change and volume come from the guardian's indexed history and show "—" with the reason when that history does not cover the period. |
| `/markets/:id` | One market: chart, order book, ticket, positions, orders and history. `:id` is the market id from `GET /config`. |
| `/portfolio` | The connected wallet: balances, position, open orders and activity. |
| `/transfers`, `/markets/:slug/transfers/:id` | Official transfer proposals, and one proposal with its documents. The address of a proposal names its market. |
| `/admin` | The operator page (see below). |

The navbar always shows the test network's name. It turns into a warning when market data is delayed or a service does
not answer, and it opens a panel with the connection details. The theme follows the operating system on the first
visit. The toggle in the navbar stores the choice in this browser.

## Build

```bash
pnpm web:build
```

The output goes to `web/dist`. To serve the build locally with the same proxy, run `pnpm --filter @ballmark/web preview`.

## Checks

| Command | What it does |
|---|---|
| `pnpm web:typecheck` | Type-checks the app, the shared SDK in `src/sdk`, and the test code. |
| `pnpm web:test` | Runs the unit tests (Vitest, `web/src/**/*.test.ts`). They need no validator. `src/styles/tokens.test.ts` checks the color contrast of the design tokens in both themes and rejects literal colors, lengths and durations in CSS modules. |
| `pnpm web:e2e` | Runs the browser tests (Playwright, `web/e2e`) with real transactions. |

### Browser tests

The browser tests use the running validator and guardian. Playwright starts the dev server when nothing runs on
`WEB_PORT`, and it reuses a server that already runs there. Playwright reads `WEB_PORT` from the environment only, so
set it in the shell when it is not 5173.

Before you run them:

1. Start the guardian with a higher faucet limit for one client address. One run takes 11 faucet grants from
   127.0.0.1, and 13 with the opening test. The default limit is 5 per hour. Use
   `FAUCET_PER_IP_PER_HOUR=40` or more to run the suite several times an hour.
2. A market in the pre-opening phase (`pnpm demo:localnet --no-open`) is opened by `opening.spec.ts`, which runs first.
   On a market that is already open, that test skips and the others run.
3. If you want the transfer and operator tests to run, set `ADMIN_USER` and `ADMIN_PASSWORD` to the localnet test
   account that the guardian uses (`pnpm demo:localnet` reads the same variables). Without them, those tests skip.
   No password goes into the code.

Some tests need a particular state and skip without it:

| Test | Needs | Effect on the deployment |
|---|---|---|
| `transfers.spec.ts` | `ADMIN_USER` and `ADMIN_PASSWORD`, an open market without a transfer in progress | Proposes a claim, reviews it and rejects it. The mark does not move. |
| `claims.spec.ts` | A second market (`pnpm markets:create`) | Proposes a claim in that market. With `ADMIN_USER` and `ADMIN_PASSWORD`, it rejects the claim at the end. |
| `opening.spec.ts` | `ADMIN_USER` and `ADMIN_PASSWORD`, a market in the pre-opening phase (a fresh `pnpm bootstrap`) | Rests auction orders and opens the market. |

Example run, with the same test account as the guardian:

```bash
ADMIN_USER=demo-operator ADMIN_PASSWORD='<the test password>' pnpm web:e2e
```

`pages.spec.ts` opens every page at 375 px and checks that nothing scrolls sideways. The other tests use a 1440 px
window.

The other tests work on any deployment state: an empty book, orders only inside the band, and positions left over
from earlier runs. They create fresh test wallets and fund them from the faucet.

## The test wallet

On a local validator and on devnet, the connect dialog offers a test wallet for this browser. Browser wallets that
support Wallet Standard work too.

- The test wallet's key is in this browser's localStorage, one key per network
  (`ballmark.testWallet.localnet`, `ballmark.testWallet.devnet`). Anyone with access to this browser profile can read
  it. This is acceptable only because test funds have no value.
- The wallet menu has "Delete test wallet key". A new key replaces it, and the funds of the old key stay with it.
- "Ask before signing" in the wallet menu is off by default and kept per browser. When it is on, every signature opens
  an approval dialog with a summary of the transaction, and Decline sends nothing.
- The app refuses mainnet. It identifies the network by the RPC endpoint's genesis hash.

These checks in the app are conveniences, not security controls. The programs and the guardian enforce the rules.

## Prices a take accepts

A market order or a close shows the highest price it accepts (a buy) or the lowest (a sell). Orders that fill at the
mark follow the mark, and an oracle update before the transaction runs can move it. The SDK sends each such fill with
a limit of the mark moved by its slippage tolerance (0.1% by default) against you. The LimitMatcher program enforces
that limit, so the transaction fails rather than fill at a worse price.

## The operator page

`/admin` reviews transfer proposals and opens the market. It shows only a sign-in form until the guardian confirms a
session (`GET /auth/session`). The session cookie is HttpOnly: the app never reads or stores it. The guardian checks
the session on every decision. The app has no link to `/admin`.
