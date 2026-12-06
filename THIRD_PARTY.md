# Third-party code

| Path | Origin | License |
|---|---|---|
| `src/percolator/constants.ts`, `parsers.ts`, `instructions.ts` | Copied unmodified from `src/lean/` of [percolator-cli](https://github.com/aeyakovenko/percolator-cli) at commit `290f0e0538a5c50809d02ab199bc7f38a1d5f2b8` | Apache-2.0 |
| `programs/patches/0001-ballmark-core-and-limitmatcher.patch` | A patch against `Percolator/Program.lean` and `Percolator/LimitMatcher.lean` of [percolator-lean](https://github.com/aeyakovenko/percolator-lean) at commit `9431d6216fa59b9db422c14d8bc6898253835937` | Apache-2.0 (upstream) |
| `programs/patches/0002-ewma-oracle-impact-fee-budget.patch` | A patch against `Percolator/EwmaOracle.lean` of percolator-lean at commit `9a1eedf4285f593803e10bd2cf5faa428c255b71` | Apache-2.0 (upstream) |
| `programs/proofs/c1-proof-repairs.patch` | A patch against `Percolator/HandlerProofs.lean` and `Percolator/LivenessProofs.lean` of percolator-lean at the same commit | Apache-2.0 (upstream) |

`programs/build.sh` downloads percolator-lean and [lean-svm](https://github.com/aeyakovenko/lean-svm)
(commit `8abb4ca1c14082a67390cc28200eed3ff230c3d0`, Apache-2.0) at build time. Neither is redistributed here, and
neither has a NOTICE file. The deployed programs are built from percolator-lean with the program patch applied: they
are a modified version of upstream, and every changed place in the source carries a `PATCH` comment.
`programs/README.md` lists the changes.

`src/percolator/limit-matcher.ts` and the patch-specific builders in `src/percolator/index.ts` were written for
this project from the upstream Lean sources.

`programs/oracle/FixingFeed.lean` and `evm/src/TransferFeeOracle.sol` were written for this project. The contract
calls UMA's Optimistic Oracle V3 and the Wormhole core contract through interfaces declared in the file; no UMA or
Wormhole source is copied. `scripts/install-wormhole.sh` downloads the Wormhole core bridge program from Solana
devnet for the local validator ([wormhole](https://github.com/wormhole-foundation/wormhole), Apache-2.0); it is not
redistributed here. The instruction layouts in `src/oracle/wormhole.ts` follow that program. The Node code uses
[ethers](https://github.com/ethers-io/ethers.js) (MIT) for the EVM side.

## Libraries in the web app

`pnpm web:build` bundles these npm packages into `web/dist`. `pnpm-lock.yaml` pins their versions.

| Package | License | Note |
|---|---|---|
| [lightweight-charts](https://github.com/tradingview/lightweight-charts) | Apache-2.0 | TradingView Lightweight Charts™. The chart shows no logo (`attributionLogo: false`). The license then asks for the attribution notice and a link to <https://www.tradingview.com/> on a page users can open: the Credits dialog in the footer shows the notice from the library's NOTICE file, and every page's footer links to tradingview.com ("Charts by TradingView") |
| [@fontsource-variable/inter](https://fontsource.org/fonts/inter) | OFL-1.1 | Inter font files by The Inter Project Authors, served from the app's own origin. A subset (Latin, weights 400 to 600) is in `docs/diagrams/kit/inter-diagrams.woff2` and embedded in every diagram SVG; the license text is in `docs/diagrams/kit/inter-LICENSE.txt` |
| react, react-dom | MIT | |
| react-router | MIT | |
| @tanstack/react-query | MIT | |
| @radix-ui/react-dialog, @radix-ui/react-dropdown-menu, @radix-ui/react-popover, @radix-ui/react-tabs, @radix-ui/react-tooltip | MIT | |
| @solana/wallet-adapter-base, @solana/wallet-adapter-react | Apache-2.0 | |
| @solana/web3.js | MIT | also used by the service and the tests |
| buffer, bs58 | MIT | |

The service and the tests also use `@solana/spl-token` (Apache-2.0). The web app does not bundle it:
`src/sdk/token.ts` builds the few SPL Token instructions the browser needs.
