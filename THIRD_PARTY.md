# Third-party code and licenses

This repository holds two kinds of material:

- Ballmark Code: everything that the copyright holder of Ballmark wrote. [`LICENSE`](LICENSE) applies to it.
- Third-party material: the components below. Each one stays under its own license. The [`licenses/`](licenses/)
  folder holds the license texts.

The tables below name every third-party file in the repository and every third-party component that the build
downloads or bundles. A file that is not named here is Ballmark Code.

## Third-party files in this repository

| Path | Origin | License | Changed by Ballmark |
|---|---|---|---|
| `src/percolator/constants.ts`, `src/percolator/parsers.ts`, `src/percolator/instructions.ts` | Copied from `src/lean/` of [percolator-cli](https://github.com/aeyakovenko/percolator-cli) at commit `290f0e0538a5c50809d02ab199bc7f38a1d5f2b8` | Apache-2.0, text in [`licenses/percolator-cli.LICENSE.txt`](licenses/percolator-cli.LICENSE.txt) | No. The three files are byte-identical to the upstream files at that commit |
| `programs/patches/0001-ballmark-core-and-limitmatcher.patch` | A patch against `Percolator/Program.lean` and `Percolator/LimitMatcher.lean` of [percolator-lean](https://github.com/aeyakovenko/percolator-lean) at commit `9431d6216fa59b9db422c14d8bc6898253835937` | Context lines from upstream: Apache-2.0, text in [`licenses/percolator-lean.LICENSE.txt`](licenses/percolator-lean.LICENSE.txt). Ballmark's changes: Ballmark Code | Yes, see below |
| `programs/patches/0002-ewma-oracle-impact-fee-budget.patch` | A patch against `Percolator/EwmaOracle.lean` of percolator-lean at commit `9a1eedf4285f593803e10bd2cf5faa428c255b71` | As patch 0001 | Yes, see below |
| `programs/proofs/c1-proof-repairs.patch` | A patch against `Percolator/HandlerProofs.lean` and `Percolator/LivenessProofs.lean` of percolator-lean at commit `9431d6216fa59b9db422c14d8bc6898253835937` | As patch 0001 | Yes, see below |
| `docs/diagrams/kit/inter-diagrams.woff2`, and the same font embedded in every SVG file in `docs/diagrams/out/` | The Inter font by The Inter Project Authors, from `@fontsource-variable/inter` | OFL-1.1, text in [`docs/diagrams/kit/inter-LICENSE.txt`](docs/diagrams/kit/inter-LICENSE.txt) | Yes, a subset: Latin characters, weights 400 to 600 |

## Modified Apache-2.0 code

The patch files contain modified Apache-2.0 code from percolator-lean. `programs/build.sh` applies them to the
upstream sources, and its output (`programs/elf/*.so`, not committed) contains the modified code. The programs that
Ballmark deploys are built this way.

What Ballmark changed:

- Patch 0001, core: a market admin can wind a market down at any time, and anybody else only after about 30 days without
  an oracle update. A wound-down empty market can reopen. The open-interest cap can change while the market is active.
  A price-impact fee is added. Roles other than 0 to 3 of `UpdateMarketAuth` fail.
- Patch 0001, LimitMatcher: an ownership check on fills.
- Patch 0002, EwmaOracle: one check also accepts a market with the price-impact fee of the patched core.
- `c1-proof-repairs.patch`: two upstream proofs restated for the changed wind-down rule.

Every changed place in the patched source carries a `PATCH` comment. [`programs/README.md`](programs/README.md)
describes each change and the proof status.

## Copyright notices

| Component | Notice |
|---|---|
| percolator-lean (core, LimitMatcher, EwmaOracle, proofs) | Copyright 2026 percolator-lean contributors |
| lean-svm | Copyright 2026 lean-svm contributors |
| percolator-cli | Its LICENSE file has no copyright line |
| Wormhole | Copyright 2022 Wormhole Project Contributors |

percolator-lean, lean-svm and percolator-cli have no NOTICE file at the commits named here. The Wormhole repository
has no NOTICE file at its root.

## Components that the build downloads

These are not redistributed in this repository.

| Component | Use | License |
|---|---|---|
| [percolator-lean](https://github.com/aeyakovenko/percolator-lean), commits `9431d6216fa59b9db422c14d8bc6898253835937` and `9a1eedf4285f593803e10bd2cf5faa428c255b71` | Source of the core, the LimitMatcher and the EwmaOracle. `programs/build.sh` downloads it and applies the patches | Apache-2.0 |
| [lean-svm](https://github.com/aeyakovenko/lean-svm), commit `8abb4ca1c14082a67390cc28200eed3ff230c3d0` | Compiles the Lean programs to sBPF. `programs/build.sh` downloads it | Apache-2.0, text in [`licenses/lean-svm.LICENSE.txt`](licenses/lean-svm.LICENSE.txt) |
| [Wormhole](https://github.com/wormhole-foundation/wormhole) core program | `scripts/install-wormhole.sh` copies the deployed program from Solana devnet for the local validator only | Apache-2.0 |
| [Agave](https://github.com/anza-xyz/agave) | `scripts/install-agave.sh` downloads the local validator | Apache-2.0 |

The license texts of percolator-lean, lean-svm and percolator-cli are not identical to the standard Apache License 2.0
text. Each one is kept word for word in `licenses/`. The standard text is in
[`licenses/Apache-2.0.txt`](licenses/Apache-2.0.txt).

## UMA and Wormhole

Ballmark uses UMA's Optimistic Oracle V3 and Wormhole's core contracts and programs as they are deployed on Sepolia and
Solana devnet. It copies no UMA or Wormhole source. `evm/src/TransferFeeOracle.sol` declares the few functions it calls
in its own interfaces. The instruction layouts in `src/oracle/wormhole.ts` follow the Wormhole core program.

## Libraries that the service and the tests use

Installed from npm, not redistributed. `pnpm-lock.yaml` pins the versions.

| Package | License |
|---|---|
| @solana/web3.js, ethers, @node-rs/argon2, litesvm, @solana/kit, tsx | MIT |
| @solana/spl-token, typescript | Apache-2.0 |

## Libraries in the web app bundle

`pnpm web:build` bundles these packages into `web/dist`, which the site serves. The list comes from the source maps
of a production build on 6 December 2026.

| License | Packages |
|---|---|
| 0BSD | tslib 2.9.1 |
| Apache-2.0 | @solana-mobile/mobile-wallet-adapter-protocol 2.3.0, @solana-mobile/wallet-adapter-mobile 2.3.0, @solana-mobile/wallet-standard-mobile 0.6.0, @solana/wallet-adapter-base 0.9.28, @solana/wallet-adapter-react 0.15.40, @solana/wallet-standard-chains 1.1.2, @solana/wallet-standard-features 1.5.0, @solana/wallet-standard-util 1.2.0, @solana/wallet-standard-wallet-adapter-base 1.1.7, @solana/wallet-standard-wallet-adapter-react 1.1.8, @wallet-standard/app 1.1.1, @wallet-standard/features 1.1.1, @wallet-standard/wallet 1.1.1, borsh 0.7.0, lightweight-charts 5.3.0 |
| BSD-3-Clause | ieee754 1.2.1 |
| LGPL-3.0-only | rpc-websockets 9.3.9 |
| MIT | @floating-ui/core 1.8.0, @floating-ui/dom 1.8.0, @floating-ui/react-dom 2.1.9, @floating-ui/utils 0.2.12, @noble/curves 1.9.7, @noble/curves 2.4.0, @noble/hashes 1.8.0, @noble/hashes 2.4.0, @radix-ui/primitive 1.2.0, @radix-ui/react-collection 1.2.0, @radix-ui/react-compose-refs 1.1.5, @radix-ui/react-context 1.3.0, @radix-ui/react-dialog 1.3.1, @radix-ui/react-direction 1.2.0, @radix-ui/react-dismissable-layer 1.2.1, @radix-ui/react-dropdown-menu 2.2.1, @radix-ui/react-focus-guards 1.2.0, @radix-ui/react-focus-scope 1.3.1, @radix-ui/react-id 1.1.4, @radix-ui/react-menu 2.2.1, @radix-ui/react-popover 1.3.1, @radix-ui/react-popper 1.4.0, @radix-ui/react-portal 1.2.0, @radix-ui/react-presence 1.1.11, @radix-ui/react-primitive 2.2.0, @radix-ui/react-roving-focus 1.2.1, @radix-ui/react-slot 1.5.0, @radix-ui/react-tabs 1.2.1, @radix-ui/react-tooltip 1.4.1, @radix-ui/react-use-callback-ref 1.1.5, @radix-ui/react-use-controllable-state 1.3.0, @radix-ui/react-use-effect-event 0.0.5, @radix-ui/react-use-is-hydrated 0.1.3, @radix-ui/react-use-layout-effect 1.1.4, @radix-ui/react-use-size 1.1.5, @radix-ui/react-visually-hidden 1.2.13, @solana/buffer-layout 4.0.1, @solana/codecs-core 5.5.1, @solana/codecs-core 7.1.1, @solana/codecs-numbers 5.5.1, @solana/codecs-strings 7.1.1, @solana/errors 5.5.1, @solana/errors 7.1.1, @solana/web3.js 1.99.0, @tanstack/query-core 5.108.4, @tanstack/react-query 5.108.4, aria-hidden 1.2.6, base-x 3.0.11, base-x 5.0.1, base64-js 1.5.1, bn.js 5.2.5, bs58 4.0.1, bs58 6.0.0, buffer 6.0.3, dijkstrajs 1.0.3, eventemitter3 5.0.4, fancy-canvas 2.1.0, get-nonce 1.0.1, jayson 4.3.0, qrcode 1.5.4, react 19.3.1, react-dom 19.3.1, react-remove-scroll 2.7.2, react-remove-scroll-bar 2.3.8, react-router 8.5.3, react-style-singleton 2.2.3, safe-buffer 5.2.1, scheduler 0.28.0, superstruct 2.0.2, use-callback-ref 1.3.3, use-sidecar 1.1.3, uuid 8.3.2 |
| Public domain (Unlicense text in its LICENSE.md) | text-encoding-utf-8 1.0.2 |
| OFL-1.1 | @fontsource-variable/inter 5.3.0 (Inter font files by The Inter Project Authors) |

TradingView Lightweight Charts asks for its attribution notice and a link to <https://www.tradingview.com/> on a page
that users can open. The Credits dialog in the footer of the app shows the notice, and every page links to
tradingview.com. The chart shows no logo (`attributionLogo: false`).

The web app does not bundle `@solana/spl-token`. `src/sdk/token.ts` builds the few SPL Token instructions that the
browser needs.
