# Third-party code

| Path | Origin | License |
|---|---|---|
| `src/percolator/constants.ts`, `parsers.ts`, `instructions.ts` | Copied unmodified from `src/lean/` of [percolator-cli](https://github.com/aeyakovenko/percolator-cli) at commit `290f0e0538a5c50809d02ab199bc7f38a1d5f2b8` | Apache-2.0 |
| `programs/patches/0001-ballmark-core-and-limitmatcher.patch` | A patch against [percolator-lean](https://github.com/aeyakovenko/percolator-lean) at commit `9431d6216fa59b9db422c14d8bc6898253835937` | Apache-2.0 (upstream) |

`programs/build.sh` downloads percolator-lean and [lean-svm](https://github.com/aeyakovenko/lean-svm)
(commit `8abb4ca1c14082a67390cc28200eed3ff230c3d0`, Apache-2.0) at build time; neither is redistributed here.

`src/percolator/limit-matcher.ts` and the patch-specific builders in `src/percolator/index.ts` were written for
this project from the upstream Lean sources.
