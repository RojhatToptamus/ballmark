// Diagram roles, taken from the product's design tokens (web/src/styles/tokens.css, version 3). A diagram uses these
// roles only. The values are the product's oklch values, converted to hex at build time, because slide tools and some
// SVG renderers do not read oklch. The "css" theme maps each role to the product's CSS variable instead, for figures
// that are inlined in the web app.

export type Theme = "light" | "dark";

export type Role =
  | "canvas" // the figure background: --surface-page
  | "region" // a network or group panel: --surface-panel
  | "card" // a component: --fill
  | "focus" // the one component a figure is about: --accent-tint
  | "chip" // a role or state pill: --fill-active
  | "text" // card titles: --text
  | "text2" // region titles, notes: --text-2
  | "text3" // meta lines, edge labels, legend: --text-3
  | "flow" // trades and program calls: --icon
  | "service" // steps sent by an off-chain service: --gray-8
  | "accent" // the fee path and step numbers: --accent
  | "warning" // a known limitation: --warning
  | "brand" // the Ballmark mark, as an owner sign only: --brand
  | "onAccent"; // a numeral on an accent fill: --on-solid

type Oklch = [number, number, number];

// The light neutrals are pure grays (chroma 0), as in tokens.css.
const LIGHT: Record<Role, Oklch> = {
  canvas: [0.968, 0, 0],
  region: [1, 0, 0],
  card: [0.94, 0, 0],
  focus: [0.96, 0.018, 262],
  chip: [0.905, 0, 0],
  text: [0.2, 0, 0],
  text2: [0.44, 0, 0],
  text3: [0.505, 0, 0],
  flow: [0.6, 0, 0],
  service: [0.65, 0, 0],
  accent: [0.53, 0.18, 262],
  warning: [0.55, 0.115, 65],
  brand: [0.72, 0.18, 52],
  onAccent: [1, 0, 0],
};

const DARK: Record<Role, Oklch> = {
  canvas: [0.15, 0.005, 255],
  region: [0.195, 0.006, 255],
  card: [0.27, 0.008, 255],
  focus: [0.275, 0.055, 262],
  chip: [0.315, 0.01, 255],
  text: [0.96, 0.004, 255],
  text2: [0.79, 0.009, 255],
  text3: [0.68, 0.011, 255],
  flow: [0.6, 0.011, 255],
  service: [0.5, 0.01, 255],
  accent: [0.72, 0.135, 262],
  warning: [0.82, 0.13, 80],
  brand: [0.76, 0.16, 55],
  onAccent: [0.165, 0.02, 255],
};

/** The product variable behind each role, for the "css" theme. */
export const CSS_VAR: Record<Role, string> = {
  canvas: "--surface-page",
  region: "--surface-panel",
  card: "--fill",
  focus: "--accent-tint",
  chip: "--fill-active",
  text: "--text",
  text2: "--text-2",
  text3: "--text-3",
  flow: "--icon",
  service: "--gray-8",
  accent: "--accent",
  warning: "--warning",
  brand: "--brand",
  onAccent: "--on-solid",
};

function oklchToHex([l, c, h]: Oklch): string {
  const hr = (h * Math.PI) / 180;
  const a = c * Math.cos(hr);
  const b = c * Math.sin(hr);
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const lin = [
    4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
  ];
  const gamma = (x: number) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);
  return (
    "#" +
    lin
      .map((x) => Math.round(Math.min(1, Math.max(0, gamma(x))) * 255).toString(16).padStart(2, "0"))
      .join("")
  );
}

export function palette(theme: Theme | "css"): Record<Role, string> {
  const out = {} as Record<Role, string>;
  for (const role of Object.keys(LIGHT) as Role[]) {
    out[role] = theme === "css" ? `var(${CSS_VAR[role]})` : oklchToHex((theme === "light" ? LIGHT : DARK)[role]);
  }
  return out;
}

// ---- geometry (DESIGN.md 0.3 and 0.4): an 8 px grid, the product's radii and its 1.5 px icon stroke.
export const SIZE = {
  pad: 24, // canvas padding (--pad-panel)
  regionPad: 20, // inset of cards in a region
  regionHead: 48, // region top edge to the first card
  cardH: 56, // card with a title and a meta line
  cardHSingle: 40, // card with a title only
  rCanvas: 16, // --radius-xl
  rRegion: 12, // --radius-lg
  rCard: 8, // --radius-sm
  rBend: 8, // corner radius of a connector bend
  stroke: 1.5, // connectors and icons
  hairline: 1, // boundaries
  dash: "4 4",
  head: 5, // arrowhead length
  headHalf: 4, // arrowhead half width
  gap: 3, // space between an arrowhead and its target
  badge: 16, // diameter of a step number
} as const;

// ---- type (DESIGN.md 0.2): body 14 and caption 12, three weights.
export const TYPE = {
  region: { size: 14, weight: 500, role: "text2" as Role },
  title: { size: 14, weight: 500, role: "text" as Role },
  meta: { size: 12, weight: 400, role: "text3" as Role },
  label: { size: 12, weight: 400, role: "text3" as Role },
  strong: { size: 12, weight: 500, role: "text2" as Role },
  badge: { size: 11, weight: 600, role: "onAccent" as Role },
  heading: { size: 16, weight: 600, role: "text" as Role },
} as const;
