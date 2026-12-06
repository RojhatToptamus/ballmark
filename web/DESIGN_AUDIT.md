# Design audit of the web app (before the redesign)

Audit of `web/` at commit 5e44b47, 3 December 2026. The screenshots cover every page at 1440, 1024, 768 and 375 px
in both themes, without a wallet and with a funded test wallet (one position, one resting order, five activity
entries). Layout shift was measured in Chrome (largest session window of `layout-shift` entries, as web-vitals
computes CLS) for the first 5 seconds after load. The screenshots are local and are not committed.

Each row names the problem, where it is, and the fix. Rows 1 to 11 are the owner's list. The rows after them are
additional findings.

## The owner's list

| # | Problem | Where | Fix |
|---|---|---|---|
| 1 | Decoration without meaning: a green dot in the logo, a dot in every state badge ("● Open"), a dot in the status bar ("● Live"), a dot legend in the chart header, a dot next to own orders in the book, dotted underlines on 29 terms and 11 info icons. The eye has no place to rest. | `ui/Wordmark`, `ui/Badge`, `app/AppShell` status bar, `market/ChartPanel`, `market/OrderBook`, `ui/Tip` | Remove the dots. A state is a word, colored only when it is not normal. Definitions stay in tooltips on labels, but a label gets a dotted underline only where the term is product-specific (mark, trade band, withdrawable, ADL). The own-order marker becomes a "You" column cell. |
| 2 | The logo is a plain circle. It has no relation to a market and disappears at 16 px. | `ui/Wordmark`, `public/favicon.svg` | A new mark from two candles: a hollow rising candle and a filled falling candle (the chart convention for up and down). Drawn on a 16 px grid so that it stays sharp in the browser tab. Monochrome, color and wordmark lockup versions. |
| 3 | The navbar has no hierarchy. A bright yellow "LOCALNET" pill is the loudest element on every page. The connection state lives in a fixed status bar at the bottom, which covers the last 32 px of every page (the faucet in the account panel is partly hidden). The wallet button shows an empty ring icon. There is no account summary. | `app/AppShell`, `ui/Badge` (`ClusterBadge`), `wallet/WalletButton` | A new navbar: logo, then navigation, then on the right a quiet network control ("Localnet" in secondary text, with a warning only when data is delayed or down), the theme toggle, the account equity when a trading account exists, and the wallet button. The network control opens a panel with the network, the slot, the market service and indexer state, and the configuration check. The fixed status bar goes away. A normal footer holds the test-network notice and the links. |
| 4 | The theme menu has three options (System, Light, Dark) behind a dropdown. | `app/ThemeMenu`, `app/theme`, `index.html` | One toggle button between light and dark. The first visit follows the OS. A click stores the choice. |
| 5 | Layout shift. Measured CLS: portfolio with a wallet 0.52 at 375 px, 0.35 at 768 px, 0.13 at 1024 px, 0.09 at 1440 px. Market page 0.12 to 0.14 at 375 px. Causes: the navbar tools render after the wallet connects, the account rows appear after the snapshot, the activity table replaces a 40 px skeleton, the chart's time axis appears after the first data, and the price headline changes width as digits change (proportional "1"). | `app/AppShell`, `pages/PortfolioPage`, `market/AccountPanel`, `market/ActivityList`, `market/ChartPanel` | Reserve every region's final height: fixed navbar slots, skeletons with the final row count and row height, fixed table column widths (`table-layout: fixed`), tabular numerals on every number, and no size change on hover, focus or loading. CLS is measured again for every page after the redesign. |
| 6 | The primary button is a very dark green (`--brand-strong`, oklch 0.30 0.06 160, near #123a26) in light mode. It is used for "Connect wallet", "Propose a transfer", "Create trading account" and the skip link. Next to the Long button it reads as a second, heavier "buy" button. The book depth bars in dark mode are saturated and compete with the prices. | `ui/Button`, `app/AppShell`, `market/OrderBook` | Green and red only mean up and down (long and short). The primary button becomes ink: near-black in light mode, near-white in dark mode. Links, focus and selection use a blue accent. Depth bars use the low-chroma tints. Every color is a role token with measured contrast. |
| 7 | `DESIGN.md` is a list of values more than a system. It has no neutral ramp (each gray is picked per use), no elevation scale, no z-index scale in the document, no motion tokens beyond three durations, and no component specs for states (hover, pressed, disabled, loading). The code has 290 raw pixel values in CSS modules. | `DESIGN.md`, all `*.module.css` | Rewrite `DESIGN.md` as a system: type scale, 4 px spacing scale, sizes, radius, elevation, a 12-step neutral ramp per theme, semantic roles, z-index layers, motion tokens, component specs and a glossary. Components use tokens only. A unit test fails on raw hex, `oklch()` or pixel values in CSS modules, and checks the contrast of the role pairs in both themes. |
| 8 | Portfolio: the summary row repeats equity, withdrawable and P&L, and the account panel on the right repeats them again. The activity table has four loosely aligned columns, with slots and relative times mixed in one column, wide gaps, hashes as the only link, and no grouping by day. At 768 px the page scrolls 90 px sideways. | `pages/PortfolioPage`, `market/ActivityList`, `market/AccountPanel` | Redesign: one account overview (equity, withdrawable, P&L since deposit, wallet balances) with deposit and withdraw, then position, open orders and activity. Activity is grouped by day, each row has an icon-free type label, a one-line description, the signed amount in a right-aligned column, and the time. The transaction links to the explorer from its own column. Empty states say what will appear and what to do. |
| 9 | There is no markets index. | `app/router` | A Markets page at `/` with a table on desktop and cards on mobile, with sort and search. It reads `GET /markets` (agreed with the lead during this work), which carries the indexer's 24-hour figures with known coverage. The 24 h change and the 24 h volume are shown only when indexed history covers the period. Otherwise the page shows "—" and the reason. |
| 10 | A market has no visual identity. | everywhere the player is named | A deterministic avatar: a football-kit pattern (plain, stripes, hoops, halves, sash or quarters) in two tones derived from the club name, with the player's initials. The market id breaks ties. No club logos and no photos. |
| 11 | Labels, colors, spacing, radii and feedback are chosen per screen. Examples: three button heights, two input styles, section titles at 20 px on Portfolio and 14 px on the market page, captions at 12 and 13 px, gaps of 6, 10, 14 and 18 px that are not on the 4 px scale. | all CSS modules | One system in `DESIGN.md` and `styles/tokens.css`, and components built only from it. |

## Additional findings

| # | Problem | Where | Fix |
|---|---|---|---|
| 12 | The chart draws a large gray circle for the opening marker, and the area fill is a flat gray block. The TradingView attribution logo overlaps the bottom of the plot. | `market/MarkChart`, `market/ChartPanel` | Small markers on the time axis with a label. A fading area fill in the accent color. Keep the attribution logo, placed clear of the plot (the license requires it). |
| 13 | The ticket's amount input shows a large "0" placeholder that reads as a value. The selected Long segment is a green outline box that looks like a focus ring. | `market/Ticket`, `ui/AmountInput`, `ui/Segmented` | Placeholder "0.00" in tertiary text. Selected side: solid side color in the segment. |
| 14 | Copy repeats itself. Example: "Test-network prototype. Test USDC has no value." in the status bar, the faucet text "Test funds have no value", the risk disclosure and the README text on one screen. Helper lines repeat labels ("Amount" / "Enter an amount"). | many | Rewrite all copy against the rules in `DESIGN.md` section 12. One test-network notice per screen. |
| 15 | Units are named inconsistently: "units", "Size (units)" and "Units". "Value (USDC)", "Value at mark (USDC)" and "Total (USDC)". "P&L since deposit (derived)" and "P&L (USDC, derived)". | tables, account panel | One glossary term per concept and one column header pattern: name, then unit in the header only when the cells do not carry it. |
| 16 | Every page title has a different size and position. Transfers has an h1 at 28 px, Portfolio hides its h1, the market page uses the player name. | pages | One page header pattern: title (24 px), one line of context, actions on the right. |
| 17 | Disabled buttons use 45% opacity, so the label contrast is unknown. | `ui/Button` | Disabled uses fixed fill and text tokens. The reason stays next to the button. |
| 18 | Transitions use one curve for everything (`cubic-bezier(0.2, 0.8, 0.2, 1)`) and the tab indicator animates `width`. There is no press feedback on buttons and no motion on toasts, dialogs or the mobile sheet. | `styles/tokens.css`, `ui/Tabs`, `ui/Button`, `tx/Toasts`, `ui/Dialog` | Motion tokens (`--ease-out`, `--ease-in-out`, `--ease-drawer`, durations 120 to 240 ms). Transform and opacity only. Press scale 0.97. Dialogs, sheets, menus and toasts enter and exit with transitions. Reduced motion keeps opacity only. |
| 19 | The not-found page and the error page are bare text without navigation back. | `pages/NotFoundPage` | Page header pattern with a link to Markets. |

## Measured layout shift before the redesign

CLS per page and width, light theme (dark matches within 0.001). "Wallet" is the funded test wallet.

| Page | 1440 | 1024 | 768 | 375 |
|---|---|---|---|---|
| Market (no wallet) | 0.000 | 0.000 | 0.000 | 0.118 |
| Market (wallet) | 0.013 | 0.024 | 0.001 | 0.135 |
| Portfolio (no wallet) | 0.000 | 0.001 | 0.001 | 0.000 |
| Portfolio (wallet) | 0.094 | 0.132 | 0.354 | 0.518 |
| Transfers | 0.000 | 0.000 | 0.000 | 0.000 |
| Operator | 0.000 | 0.001 | 0.000 | 0.000 |
| Not found | 0.000 | 0.000 | 0.001 | 0.000 |

Horizontal overflow: with a wallet, the market page and the portfolio scroll 90 px sideways at 768 px, in both themes. No other page or width overflows.

A CLS under 0.1 counts as good in Core Web Vitals. The phone portfolio at 0.52 is five times over that limit.

## After the redesign

Measured on the same deployment and wallet, at commit 0bbb3fb, with the same method. Each cell is the higher value of
the light and dark theme.

| Page | 1440 | 1024 | 768 | 375 |
|---|---|---|---|---|
| Markets (new) | 0.0000 | 0.0000 | 0.0000 | 0.0000 |
| Market (no wallet) | 0.0000 | 0.0000 | 0.0000 | 0.0000 |
| Market (wallet) | 0.0008 | 0.0015 | 0.0000 | 0.0002 |
| Portfolio (no wallet) | 0.0000 | 0.0000 | 0.0000 | 0.0000 |
| Portfolio (wallet) | 0.0000 | 0.0001 | 0.0000 | 0.0000 |
| Transfers | 0.0000 | 0.0000 | 0.0000 | 0.0000 |
| Operator | 0.0000 | 0.0000 | 0.0000 | 0.0000 |
| Not found | 0.0000 | 0.0000 | 0.0000 | 0.0000 |

No page scrolls sideways at any width. The remaining 0.0015 is the right-aligned account values changing width as
their digits change. `web/e2e/layout.spec.ts` now fails above 0.02 on every page at 1440 and 375 px.

Status of the findings:

| # | Status |
|---|---|
| 1 to 11 | Fixed as described. |
| 12 | Fixed, except that the TradingView attribution logo stays in the lower left of the plot. The license asks for it. It covers no data. |
| 13 to 19 | Fixed as described. |

## Second round

The owner's follow-up asked for no sideways jump from the scrollbar, a stronger Markets page (sparklines, search,
watchlist, one column grid), a new mark and a finer finish. The measurements below use classic 15 px scrollbars, as a
mouse user sees them (headless Chrome draws overlay scrollbars that take no space). Each cell shows light / dark.

| Page | 1440 | 1024 | 768 | 375 |
|---|---|---|---|---|
| Markets | 0.0000 / 0.0000 | 0.0000 / 0.0000 | 0.0000 / 0.0000 | 0.0000 / 0.0000 |
| Market (no wallet) | 0.0000 / 0.0000 | 0.0000 / 0.0000 | 0.0000 / 0.0000 | 0.0000 / 0.0000 |
| Market (wallet) | 0.0000 / 0.0000 | 0.0001 / 0.0001 | 0.0000 / 0.0000 | 0.0000 / 0.0000 |
| Portfolio (no wallet) | 0.0000 / 0.0000 | 0.0000 / 0.0000 | 0.0000 / 0.0000 | 0.0000 / 0.0000 |
| Portfolio (wallet) | 0.0000 / 0.0000 | 0.0001 / 0.0001 | 0.0000 / 0.0000 | 0.0000 / 0.0000 |
| Transfers | 0.0000 / 0.0000 | 0.0000 / 0.0000 | 0.0000 / 0.0000 | 0.0000 / 0.0000 |
| Operator | 0.0000 / 0.0000 | 0.0000 / 0.0000 | 0.0000 / 0.0000 | 0.0000 / 0.0000 |
| Not found | 0.0000 / 0.0000 | 0.0000 / 0.0000 | 0.0000 / 0.0000 | 0.0000 / 0.0000 |

No page scrolls sideways. Opening a dialog, a sheet or the menu drawer no longer moves the page: the scroll lock's
body margin, added on top of the reserved scrollbar gutter, is removed, and `layout.spec.ts` checks the header and
the page title before, during and after a dialog. In the pre-opening phase the market page and the operator page
render once the phase is known (CLS before that fix: up to 0.08 on the market page and 0.20 on the phone operator
page).

## Round five: one system, less on screen

The owner asked for one coherent system with the order book and the shared dropdown as the reference, fewer values
and fewer lines on every page, and nothing hidden that a safe decision needs. The rules are in DESIGN.md 8.3 (a local
file). Per page, what was removed, what was moved and why:

### Markets

- Removed: the line under every table row, the line above the card stats, and "State: Open" on cards.
- Moved: a state other than Open is a tag beside the card's star.
- Data: every sparkline is drawn from `mark24h` in the `/markets` answer. The page no longer fetches `/history/mark`.
- Why: rows read by their height and the hover background, the normal state needs no words, and one request replaces
  one request per row.

### Market

- Removed: the header's price block. The price was on screen four times (header, chart readout, axis label, book);
  the chart readout is now the one live price and rolls. Also removed: the six-decimal mark line (the exact value is
  in the readout's title and in the mark's definition), the lines between header, chart, book and tabs, the row lines
  in the account panel and the tables, the lines in the ticket, "(derived)" in three column headers (it is in their
  definitions, DESIGN.md 11.2), and "Initial margin after" in the trade preview (at 1x it equals the position value).
- Moved: Cap, Premium and Last update into a Details popover. Initial margin, maintenance margin, locked margin and
  the address into a "Margin and address" disclosure. The quick-amount chips directly under the amount field.
- Changed: a wallet without a trading account sees one line ("No trading account yet. The ticket creates it.")
  instead of six dashes. The chips are filled, like the dropdown trigger. "New positions: Off" appears when the cap
  stops new positions.
- Kept visible: the trade band, open interest, every fee in the preview, the 1x note with the risk disclosure link,
  the risk levels of each position, the reason a button is disabled, and the test faucet.

### Portfolio

- Removed: the wallet line under the title (the navbar shows it), the divider in the overview, the underline on
  Equity, "(derived)" in labels and headers, the lines under the activity day labels, and half of the activity
  footnote.
- Changed: section titles one step smaller. On phones, activity reads as two lines per record instead of five
  labelled rows, and position and order records have a line only between them.

### Transfers

- Removed: the two sentences of mechanics under the title (one short line remains) and the row lines.
- Changed: on phones each proposal is two lines (player and fee, then source, time and state).

### Transfer detail

- Changed: section titles one step smaller, a shorter label and value for the document's source address, the
  history without row lines, and shorter status lines under the title.

### Operator

- Moved: the explanation of the admin token from the page description to a one-line note under the token field.
- Changed: "Your name, recorded with each decision" became "Your name", and the fields are 16 px apart.

### Not found

- No change beyond the shared navbar and footer.

### Navbar, menus and dialogs

- Navbar on phones: the mark without the wordmark. Measured before: the page scrolled sideways by 4 px at 360 px,
  by 44 px at 320 px, and by 6 px at 375 px while the network control showed "Delayed". After: no sideways scroll at
  320, 360 and 375 px, with and without the alert.
- Network control on phones: the alert's word is in the panel and the accessible name; the icon and the tint stay.
- Wallet menu: Equity and Withdrawable removed (the navbar and the account panel show them); the wallet balance and
  SOL stay.
- Network panel, signing prompt and the phone drawer: no row lines.
- Propose a transfer: a shorter introduction and shorter helper texts.
- Popovers: focus moves to the panel, so a definition's tooltip does not open by itself.

### Still different, on purpose

- Risk disclosure: long legal text, with a line above its sticky actions.
- Document view: a framed box, because it shows a stored document.
- Ticket: the one raised card on the market page.
- Tabs: the bar line and the underline are the selected mark.

## Round six: review before the rebuild (4 December)

The owner asked to stop fixing one thing at a time and to rethink the whole design. This review comes first. The
foundations it leads to are in `DESIGN.md` (version 3, a proposal until the owner approves the system canvas).

What I looked at:

- Every Ballmark page in both themes at 1440 and 375 px (captures of 3 December), the control state grids, and the
  amount field after commit 1efe18c.
- Polymarket Perps: the perps index and an asset page at 1440 and 375 px, signed out, dark theme only.
- Wise: the currency converter at 1440 px, signed out.
- Aave: the markets page at 1440 and 375 px, signed out, dark theme.

These are public, signed-out pages only. No logged-in view of any reference was reviewed.

### What makes the references calm

- One value leads each region. On Polymarket's asset page the price sits next to the logo and the ticket's amount is
  the largest text on the screen. Aave's header shows five figures, each a small grey label above a large number,
  with nothing between them.
- Few text sizes. A small grey label and a body-size value carry most of each page. One large size marks the lead
  value.
- Panels group content, not lines. Polymarket's ticket is a lighter panel on the page with no border. Aave puts the
  whole markets table in one panel. Wise puts the converter on one white card with a large radius.
- Controls are one family. Polymarket's Market and Limit switch, the Long and Short switch, the percent buttons and the
  order button share one height ladder and one radius family. A selected state is a fill or a tint, never an
  outline.
- Long and Short are tinted until the final action. The selected Long is a dark green tint with green text. Only the
  order button is solid. The sticky Long and Short buttons on phones are tinted too.
- A phone shows one thing at a time. Polymarket's phone asset page has the header, the chart, a closed "Overview" and
  two sticky buttons. Aave turns each table row into a card of label and value pairs.
- Focus on a field is quiet. Wise darkens the field's edge. There is no blue glow.
- Live numbers move instead of flashing. Polymarket rolls the digits of the price and the change.

### Where Ballmark feels heavy, crowded or inconsistent

1. Too many text sizes. The pages use 12, 13, 14, 16, 20, 24, 32 and 40 px. Text of 12 and 13 px often sits in the
   same panel and reads as noise. Labels and values often share size and weight, so the eye has no entry point.
2. Surfaces are mixed. The ticket and the portfolio summary are bordered cards. The chart, the order book, the tabs,
   the account panel and every table sit on the page with no surface. The markets card has a border on phones; the
   markets table has no surface at all on desktop. Nothing says "this is one group" in the same way twice.
3. Four tab patterns do one job: text tabs (Market, Limit), underlined tabs (Positions, Orders), a filled segmented
   control (Chart, Book, Trades and the time ranges) and a bordered segmented control (All, Watchlist).
4. Tables read like spreadsheets: 13 px cells, a line under the header, wide empty columns at 1440 px, and a single row
   that floats on the markets page. Status badges use tiny type.
5. Long and Short are solid green and red in the side switch, again in the phone's sticky bar, and again in the order
   button. That is up to three saturated blocks in one view.
6. The market page has no clear lead value. The mark is 24 px under a 20 px player name, and the header's small figures
   and the chart readout compete with it.
7. Densities do not match. Content pages are a narrow column with much empty page at 1440 px, while the market page is
   dense. They do not feel like one product.
8. A live number colors the whole value green or red while it changes. In one capture the portfolio equity read red,
   which looks like an alarm.
9. Disabled and enabled controls are hard to tell apart. The share buttons looked disabled while enabled (fixed in
   1efe18c). A disabled secondary button keeps the secondary fill.
10. Radius uses 4, 6, 8, 12 and 16 px with no nesting rule. A segmented thumb or a menu item does not follow the corner
    of its container.
11. Smaller drift: the account panel and the portfolio show the same figures in two layouts, section titles are 16 px
    semibold on one page and 13 px on another, and helper text alternates between two grays.

### What the rebuild keeps

The data rules (on-chain values only, "derived" in the tooltip of derived values), the risk note, fees, risk levels,
disabled-button reasons, no layout shift, AA contrast in both themes, the keyboard-only ring, no ring on fields, the
rolling number, the dropdown and its phone sheet, and the order book's density.

## Round six: the rebuild on version 3 (4 December)

The owner approved the version 3 system canvas. Every screen now uses the tokens and components of `DESIGN.md`
section 0. The token test enforces the system: AA contrast for every text pair in both themes, colors inside sRGB, no
literal colors, lengths or durations in a module, and no token that `tokens.css` does not define.

### Foundations

- Five text sizes instead of eight: 12, 14, 16, 24 and 32 px. Labels are 12 px in the quietest gray. Weight 600 is
  for page titles only; every other heading is 500.
- One space scale (4 to 64 px). The 2, 6, 20 and 40 px steps are gone.
- Radius one step softer (6 to 20 px). Inner elements near an edge follow their container's corner.
- Surfaces: the page tone, borderless panels, raised segmented thumbs, overlays for menus, popovers, dialogs and
  toasts. Lines remain at the navbar's edge, under the selected tab, at a dark overlay's edge and above a sticky
  dialog footer. Tables lost their header and row lines; cards, the ticket, the network control, the wallet button
  and the connect-wallet options lost their borders.
- Controls: 32, 40 and 48 px buttons with 8, 10 and 12 px corners. Disabled looks the same for every variant (subtle
  fill, quiet text), so a disabled button never looks like an enabled secondary one.
- Two switching patterns: the segmented control for modes and ranges, tabs for page sections. The ticket's text
  switch for Market and Limit is now a segmented control. Tabs are text with a 2 px indicator and no bar line.
- Long and Short are tinted in the side switch and the phone's sticky bar. Only the ticket's order button is solid.
- A live number keeps the text color while it rolls. Only its small triangle shows the direction, for 800 ms.

### Per page

- Markets: the table sits in one panel with quiet caption headers and a rounded hover row; cards on phones are
  panels without borders. Page title semibold, context line quiet.
- Market: the header and the chart are one panel; the order book, the ticket, the account and the tabs are panels of
  their own, 24 px apart. The player name is 16 px. The mark in the chart readout is the page's one 32 px value. The
  book is dense (12 px figures, 24 px rows, depth as a tint) and has no lines around the mark row. The ticket's
  amount is 32 px in a 64 px field. Fees, the liquidation price, the 1x risk note and the reasons for disabled
  buttons stay visible.
- Portfolio: an overview panel with the equity as the one 32 px value and quiet figures beside it; one panel for each
  of position, open orders and activity.
- Transfers, transfer detail, Operator: every section is a panel; the transfers table is a panel with rounded hover
  rows; a pending proposal is a subtle nested group instead of a bordered card; the stored document sits in a
  subtle fill instead of a frame.
- Navbar and footer: nav links follow the tab rules (quiet, ink with an indicator when selected). The footer lost
  its top line. The phone drawer is an overlay surface without a line under its links.
- Menus and dialogs: the overlay surface; menu groups are separated by space instead of lines; dialog titles are
  16 px medium; dialogs have 20 px corners.

## Round seven: the owner's review of the live site (6 December)

The owner reviewed the live market page and the transfer proposal dialog. Each problem was reproduced on the live
site (devnet, signed out and with a fresh test wallet) and on a local validator with a market in the opening
auction, at 1440 and 375 px in both themes, before any change. The captures are local and are not committed.

| # | Problem | Root cause | Where else | Fix and reason |
|---|---|---|---|---|
| 1 | One outage of the market service showed the same message three times: in the market header, under the chart and in the order book. | Every region rendered its own `Delayed` note from its own failed query, and an outage fails every query at once. The header added a fourth sentence about values read from the chain. | The account panel, the tabs (position, orders, trades, activity, market events), the portfolio overview, the markets table, the transfers list, the transfer page, and the configuration message on the market page. | One notice in the app frame explains an outage of the market service or the RPC node (`network/outage.ts`). Regions keep their last values and say nothing more; a region with nothing to show has a short title only. A failure that belongs to one region (a decode error, a 404) is still explained in that region. The rule is DESIGN.md 0.8. Removing the inline notes also removes three layout shifts during an outage. |
| 2 | Without a trading account, the Account card showed one line and then a large blank area. | The card reserved the height of a loaded account (four rows) for the no-account state, so that nothing moved when an account appeared. That state ends only by the user's own action, so the reservation protected against nothing (DESIGN.md 0.5, message lines). | The same "No trading account yet" text was repeated in the tabs. The phone's position summary showed "No open position" right above the tabs, which said it again. | The card shows the setup steps in their own height while the account has no collateral. The tabs show their plain empty states. The phone summary appears only with an open position. |
| 3 | A new wallet saw a disabled "Create trading account" with a small faucet hint; the faucet sat at the bottom of another card. | The ticket knew only two setup steps (account, deposit). Getting funds was not a step: it was a reason under a disabled button, pointing elsewhere. | The phone trade bar offered Long and Short to a wallet that could not trade. The portfolio told the user to use "the ticket on a market page". | One hook (`market/setup.ts`) decides the next of four steps: connect, get test funds, create the trading account, deposit. The ticket's main button performs the step and its reason line says "Step n of 4". The account card shows the steps as a checklist, without a second button. On phones the trade bar is the step's button. The faucet appears as its own action once funds are no longer the next step. After the deposit the ticket trades; the position tab closes; the account card withdraws. |
| 4 | "No resting orders" sat in the middle of a tall empty column. | The empty book replaced the whole table with a centered message, so the column lost its structure. | Empty states on the Transfers page, the transfer page and the portfolio without a wallet sat on the page tone, outside a panel. | The book keeps its header and middle row in every state; each empty side says "No buy orders" or "No sell orders" next to the middle row. During the opening auction the middle row says "Nothing fills before the opening". An empty book takes the height of those rows, so its panel ends under them instead of standing as a tall empty column. Orders arriving later grow it without moving anything, because the chart beside it is taller and nothing sits under it. Empty, loading and error states now sit inside their panels everywhere. |
| 5 | Before the opening: a lone dash for the indicative price, two paragraphs, a Details menu and a flat chart line. | The header carried the auction (price, note, auction line) while the chart plotted the deployment's placeholder mark, a price nobody traded. | The chart's readout called the placeholder "Mark" with a 0.00% change. The markets index said "Pre-opening" and the header "Pre-opening auction" for the same state. | Before the opening the chart region shows the opening auction: the indicative opening price as the lead value (or "No price yet"), the matched size or "Bids and asks do not cross yet", the resting size on each side, and three short steps of how the opening works. The view takes its content's height: holding the chart's height left an empty gap between the figures and the steps. The page changes shape once, when the market opens. The header names the market and its state only. After the opening the chart starts at the opening; updates before it are not plotted. One term everywhere: "Opening auction". |
| 6 | The proposal dialog looked amateur: a long introduction, the fee placeholder "75000000", unclear labels, a Link / Upload switch unlike other controls with a foreign focus ring, the browser's "Choose File", and uneven spacing. | The form used its own input styles, a segmented control for a choice that is really one field, and a native file input. Help lines existed for two of five fields. | The segmented control's keyboard ring sat outside the segment everywhere. In dark mode a segmented track inside a dialog had the dialog's own color and disappeared. | A shared `TextField` (label, filled box, one help or error line, fixed 8 px gaps, 24 px between fields). The fee has a € prefix and grouped digits while typing, and reads back as "€75.00m, +x% from the current mark". Labels say what to enter: Transfer fee, Published by, Official document, Proposed by, each with a help line that says why it is asked. Every field is required; "Proposed by", the one a user can doubt, says "Required" in its help line. One document field takes a link or, through an "Upload a file" button raised inside the field, a file; a chosen file shows its name, size and Remove. The introduction is one sentence. The segment's ring is drawn inside the segment. |
| 7 | Copy, spacing and states drifted between screens. | No rule for errors, stale data, empty states or forms in DESIGN.md. | "Test funds have no value" said up to three times on one screen during setup; "Positions are 1x" in the ticket and again in the empty positions tab; "A proposal changes nothing" on the Transfers page and in its dialog; three "Connect a wallet" prompts on the market page without a wallet. | DESIGN.md 0.8 (errors and stale data), 0.9 (empty states and the first journey) and 0.10 (forms), applied to every screen above. Each repeated sentence now appears once per screen. |
| 8 | The grey page, a grey header and a grey button on it: weak contrast and no hierarchy. | The navbar used the page tone (L 0.972) and its wallet button the fill (L 0.955): 1.04:1. Fills and surfaces were a few thousandths apart; in dark mode the overlay (L 0.235) was almost the fill (L 0.240). | Fields and segmented tracks in dialogs in dark mode; the "Upload a file" button inside a filled field. | The navbar keeps the page tone, and the connected wallet on it takes the panel surface (white in light mode), so it stands out. A white navbar was tried and rejected by the owner: it also showed the scrollbar gutter as a grey strip. The disconnected wallet button says "Connect". Light: page 0.965, panels 1.000, fills 0.940 / 0.922 / 0.905. Dark: page 0.150, panels 0.195, overlay 0.220, fills 0.270 / 0.292 / 0.315. A control inside a fill is raised. `tokens.test.ts` now checks that every fill state stands apart from the page, the panel and the overlay, and the panel from the page. |

### Measured contrast after the change

WCAG 2.2 contrast ratios, computed from the tokens in `tokens.css` (the same method as `tokens.test.ts`).

| Pair | Light | Dark |
|---|---|---|
| `--text` on `--surface-panel` | 18.10 | 16.28 |
| `--text-2` on `--surface-panel` | 7.76 | 9.46 |
| `--text-3` on `--surface-panel` | 5.87 | 6.35 |
| `--text-3` on `--surface-page` | 5.30 | 6.83 |
| `--text` on `--fill` | 15.18 | 13.41 |
| `--text-3` on `--fill` | 4.92 | 5.23 |
| `--text-3` on `--fill-hover` | 4.66 | 4.87 |
| `--on-ink` on `--ink` (primary button) | 18.10 | 17.16 |
| `--positive` on `--positive-tint` (done step) | 4.60 | 7.93 |
| `--fill` on `--surface-panel` (a secondary control on a panel) | 1.19 | 1.21 |
| `--surface-panel` on `--surface-page` (the connected wallet on the navbar) | 1.11 | 1.08 |
| `--fill` on `--surface-overlay` (a field in a dialog) | 1.19 | 1.15 |

Every text pair meets AA (4.5:1). Fills are not 3:1 boundaries: every filled control is identified by its label or
its placeholder, which meet AA, as in the references.
