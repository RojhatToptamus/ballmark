# Third-party code

| Path | Origin | License |
|---|---|---|
| `src/percolator/constants.ts`, `parsers.ts`, `instructions.ts` | Copied unmodified from `src/lean/` of [percolator-cli](https://github.com/aeyakovenko/percolator-cli) at commit `290f0e0538a5c50809d02ab199bc7f38a1d5f2b8` | Apache-2.0 |
| `programs/patches/0001-ballmark-core-and-limitmatcher.patch` | A patch against [percolator-lean](https://github.com/aeyakovenko/percolator-lean) at commit `9431d6216fa59b9db422c14d8bc6898253835937` | Apache-2.0 (upstream) |

`programs/build.sh` downloads percolator-lean and [lean-svm](https://github.com/aeyakovenko/lean-svm)
(commit `8abb4ca1c14082a67390cc28200eed3ff230c3d0`, Apache-2.0) at build time; neither is redistributed here.

`src/percolator/limit-matcher.ts` and the patch-specific builders in `src/percolator/index.ts` were written for
this project from the upstream Lean sources.

## Libraries in the web app

`pnpm web:build` bundles these npm packages into `web/dist`. `pnpm-lock.yaml` pins their versions.

| Package | License | Note |
|---|---|---|
| [lightweight-charts](https://github.com/tradingview/lightweight-charts) | Apache-2.0 | TradingView Lightweight Charts™. The app shows the library's attribution notice and keeps the default TradingView attribution logo on the chart, which links to <https://www.tradingview.com/> as the license asks |
| [@fontsource-variable/schibsted-grotesk](https://fontsource.org/fonts/schibsted-grotesk) | OFL-1.1 | Schibsted Grotesk font files, served from the app's own origin |
| react, react-dom | MIT | |
| react-router | MIT | |
| @tanstack/react-query | MIT | |
| @radix-ui/react-dialog, @radix-ui/react-dropdown-menu, @radix-ui/react-tabs, @radix-ui/react-tooltip | MIT | |
| @solana/wallet-adapter-base, @solana/wallet-adapter-react | Apache-2.0 | |
| @solana/web3.js | MIT | also used by the service and the tests |
| @solana/spl-token | Apache-2.0 | also used by the service and the tests |
| buffer, bs58 | MIT | |
