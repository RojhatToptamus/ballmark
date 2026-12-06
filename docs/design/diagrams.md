# Diagram style guide

This guide sets one visual language and one vocabulary for every Ballmark diagram: in the README, in the in-app
documentation and in slides. Diagrams use the product's own design tokens (`web/src/styles/tokens.css`), so a figure
looks like a part of the app, not a separate brand.

The sources are in `docs/diagrams/`. One TypeScript file in `docs/diagrams/sources/` describes each figure, and
`docs/diagrams/kit/` holds the shared parts. The build writes a light and a dark SVG for each figure to
`docs/diagrams/out/`:

```bash
pnpm diagrams
```

Do not edit the SVG files by hand. Change the source, build again, and commit the source and the SVG files together.
CI runs `pnpm diagrams:check`, which fails when a committed SVG differs from its source.

## Principles

1. A figure answers one question, for example "What runs where?" or "How does a fee reach the mark?". The caption
   states the question's answer in one or two sentences.
2. Fill and space make the groups. The product uses no lines around groups, and diagrams follow it. The only outline
   is a trust boundary.
3. Color carries meaning, never decoration. A figure uses neutral grays and one accent: the blue of the product's
   links and selection. The accent marks the path that the figure is about and its step numbers.
4. Every component is a card with the same anatomy. The reader learns it once.
5. Diagrams show the system as built. They never show estimated valuations, sample trades or invented data.

## Canvas and grid

| Item | Value |
|---|---|
| Unit | 1 SVG unit = 1 CSS pixel at 1x |
| Grid | 8 px. Every position and size is a multiple of 4, most are multiples of 8 |
| Shape | Landscape, from 16:9 to about 2.3:1. Never portrait or square, so one file fits the README, the docs and a slide |
| Width | 960 to 1160. Use the narrowest width that fits: the docs show a 960-wide figure at almost full size. The component sheet is 1440 × 808 (16:9) |
| Canvas | `--surface-page`, radius 16, padding 24 |
| Region | `--surface-panel`, radius 12, padding 20, title baseline 30 below its top edge, first card 48 below it |
| Gap between regions | 24 to 48, or wider when an edge label must sit in the gap |

A region is a network or a group: Off-chain, Ethereum Sepolia, Solana devnet, or a role (Trader, Anyone). Regions do
not nest.

## Cards

A card is one component. Fill `--fill`, radius 8, no outline, no shadow.

- Height 56 with a title and a meta line, 40 with a title only. Text is centered. Cards that hold a short sentence
  (a step, a capability) are left-aligned with a 16 px inset.
- Title: the component's name, Inter 14, weight 500, `--text`.
- Meta line: the origin of the code, Inter 12, weight 400, `--text-3`. It is one of these:

| Origin | Meta line |
|---|---|
| Ballmark's own code | The Ballmark mark, then "Ballmark" |
| Upstream code with a Ballmark patch | "Percolator · patch 0001" or "Percolator · patch 0002" |
| Third-party code, as deployed | "UMA" or "Wormhole" |
| Not code | What it is, for example "Any Solana wallet" |

- Focus card: the one component the figure is about. Fill `--accent-tint`, title and meta in `--accent`. At most one
  per figure. In the architecture figure it is the Percolator core.

The Ballmark mark appears only as the owner sign in a meta line and in the legend. It is never a state, an arrow or a
background.

## Connectors

Connectors run horizontally and vertically only. A bend is an 8 px arc. Stroke 1.5 px with round caps and joins, the
same as the product's icons. The arrowhead is an open chevron, 5 px long and 8 px wide, 3 px from its target.

| Kind | Look | Meaning |
|---|---|---|
| Flow | Solid, `--icon` | A trade, a signed transaction or a call from one program to another |
| Service | Dashed 4 4, `--gray-8` | An off-chain step that anyone can send. The guardian service sends it today |
| Path | Solid, `--accent` | The path the figure is about, usually the fee path |
| Path, carried off-chain | Dashed 4 4, `--accent` | A part of that path outside any chain, for example the Wormhole Guardians' signature |

An arrow points in the direction of the action, from the caller to the callee. A connector can end at a region's edge
when it acts on several components of that region.

## Labels and step numbers

- An edge label is lowercase, two or three words, without articles or a final period: "publish fee", "signed trades".
  A list of actions uses a middle dot: "crank · keeper · relay".
- Inter 12, weight 400, `--text-3`. A label sits 12 to 16 px from its line: above a horizontal line, to the right of a
  vertical line.
- A step number is a 16 px accent disc with a white (light theme) or near-black (dark theme) numeral, Inter 11,
  weight 600, tabular figures. It sits on its connector, with a 3 px ring of the background, so the reader sees which
  line it belongs to. Its label sits next to it.
- Step numbers in a figure match the numbered list in the text next to it.

## Regions, boundaries, roles and notes

- Region title: Inter 14, weight 500, `--text-2`. A phase region can carry a short note at the right of its title row.
- Trust boundary: a dashed 1 px outline in `--text-3`, radius 12, with a label on its top edge. Use it for a group
  that the programs do not limit, for example the operator's admin key.
- Role chip: a pill, 20 px high, `--fill-active`, Inter 12 weight 500, `--text-2`. The roles are Trader, Anyone and
  Operator, and "Operator or anyone" where either can act.
- Note: one idea in two or three short lines, with a 2 px rule at the left. Neutral (`--fill-active` rule) for an
  explanation, accent for a guarantee, `--warning` for a known limitation.
- Legend: one row at the bottom of the canvas when a figure uses more than one connector kind.

## Color

All colors are product role tokens. The build converts their oklch values to hex, because slide tools and some SVG
renderers do not read oklch.

| Diagram role | Product token |
|---|---|
| canvas | `--surface-page` |
| region | `--surface-panel` |
| card | `--fill` |
| focus | `--accent-tint` |
| chip | `--fill-active` |
| text, text2, text3 | `--text`, `--text-2`, `--text-3` |
| flow | `--icon` |
| service | `--gray-8` |
| accent | `--accent` |
| warning | `--warning` |
| brand | `--brand` |

Green and red are not diagram colors. In the product they mean long and short, rise and fall. Charts in the
documentation keep them for that meaning only.

## Type

Inter, the product's typeface, in two sizes (14 and 12) and three weights (400, 500, 600). Feature `cv11` as in the
app. Each SVG embeds a 17 KB subset of Inter (Latin, weights 400 to 600, SIL Open Font License 1.1), so GitHub and
slide tools show the same letters as the app.

## Light and dark

Every source builds to `<name>-light.svg` and `<name>-dark.svg`. The README uses both with `<picture>`:

```html
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/diagrams/out/architecture-dark.svg">
  <img alt="..." src="docs/diagrams/out/architecture-light.svg">
</picture>
```

Each SVG has a `<title>` and a `<desc>` that describe the whole figure in words.

## Copy standard

Diagrams, captions, the README and the documentation use the same names, written the same way.

| Use | Do not use |
|---|---|
| Percolator core | Core, the core program, Percolator program |
| LimitMatcher | Limit matcher, matcher |
| EwmaOracle | EWMA oracle, the oracle program |
| FixingFeed | Fixing feed, the feed program |
| TransferFeeOracle | Transfer fee oracle, the EVM contract |
| Optimistic Oracle V3 (meta: UMA). In prose: UMA's Optimistic Oracle | UMA OO, OOv3 |
| Wormhole core | Wormhole contract, core bridge |
| Wormhole Guardians | guardians (alone) |
| Guardian service. In prose: the guardian service of the operator | Guardian (alone), keeper bot, backend |
| Web app | Frontend, UI, dApp |
| Trader's wallet | User wallet, your wallet (in a figure) |
| Test agents: the test market maker and the activity bots | Bots, market maker (alone) |
| Off-chain, on-chain | Off chain, offchain |
| Solana devnet, Ethereum Sepolia | Devnet, Sepolia (alone, in a region title) |
| Operator, Anyone, Trader | Admin, permissionless user, user |
| mark, transfer fee, fixing | price (for the mark), valuation |

Prices are in US dollars: "$10 million", "a mark of 10.00". Name euros only for the one older market that uses them.

Captions follow the plain-English rules of the documentation: one or two sentences, active voice, simple tenses,
at most 25 words per sentence. A caption says what the reader learns from the figure, not what it shows ("Trades,
collateral and the mark live on Solana", not "This diagram shows the architecture").

## Patterns

| Pattern | Use it for | Example source |
|---|---|---|
| Architecture | What runs where. Regions are networks, cards are components, the accent shows one path | `architecture.ts` |
| Step flow | A lifecycle in order. One region per phase, one accent line per phase, numbered stops with a title and who acts. No card per step | `fee-lifecycle.ts` |
| Protocol interaction | Calls between components in time. Use the architecture grid with numbered path connectors | `architecture.ts`, steps 1 to 7 |
| Trust and roles | Who can do what. A region per role, a boundary for trusted roles, notes for guarantees and limits | `trust.ts` |
| On-chain and off-chain | Always the left region "Off-chain", chain regions to the right, one region per network | `architecture.ts` |
| Components | The reference sheet of every primitive | `components.ts` |

## In the web app

The docs show a generated figure with `Generated` (`web/src/docs/diagrams/Generated.tsx`) inside `<Figure wide>`. The
web app imports the SVG files from `docs/diagrams/out/`, so the app, the README and the slides use the same files.

- The page shows the light or the dark file for the current theme.
- A wide figure grows into the free space right of the text column, up to its drawn width (`--w-figure`). On a
  1440 px screen it is about 920 px wide.
- Below 800 px of figure width the text of the drawing gets too small. The page then shows the same content as HTML:
  lists or numbered steps. Keep that fallback in step with the figure.

## Slides

A slide uses the same SVG. Scale the whole figure, never the text alone. On a 1920 × 1080 slide a 1160-wide figure at
150% gives 21 px card titles. Use the dark version on dark slides and the light version on light slides. For tools
that need bitmaps, build with `--png` for 2x PNG files.

## README, docs and deck stay consistent

1. One source per figure, in `docs/diagrams/sources/`. The README, the docs and the deck use the SVG files that the
   build makes from it. Nobody redraws a figure in a slide tool.
2. One vocabulary: the copy standard above. Captions in the README and the docs use the same names and step numbers as
   the figure.
3. One check: `pnpm diagrams:check` in CI. A changed source without new SVG files fails the build.
4. A figure for the deck is a new source file in the same folder, with the same kit and the same landscape shape.
   Slide backgrounds use the canvas color of the matching theme, so a figure sits on the slide without a visible frame.
