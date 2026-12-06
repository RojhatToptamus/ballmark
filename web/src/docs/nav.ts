// The seven documentation pages, in reading order. The sidebar, the phone menu and the previous/next links use this list.
export const DOC_PAGES = [
  { path: "/docs", title: "Overview" },
  { path: "/docs/get-started", title: "Get started" },
  { path: "/docs/trading", title: "Trading" },
  { path: "/docs/liquidation", title: "Liquidation and losses" },
  { path: "/docs/transfer-fees", title: "Transfer fees" },
  { path: "/docs/protocol", title: "Protocol and trust" },
  { path: "/docs/reference", title: "Reference" },
] as const;

export type DocPath = (typeof DOC_PAGES)[number]["path"];
