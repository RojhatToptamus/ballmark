// Enforces DESIGN.md section 14: the role colors in tokens.css meet WCAG 2.2 AA contrast in both themes (including
// the chart colors and the player icon colors), and components use tokens instead of literal colors, pixel values or
// durations.
// It reads files with Node's fs, so it is type-checked with the Node configuration (tsconfig.node.json).
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tokens = readFileSync(path.join(src, "styles/tokens.css"), "utf8");
const files = (readdirSync(src, { recursive: true }) as string[]).map((f) => path.join(src, f));
const read = (pick: (f: string) => boolean) => Object.fromEntries(files.filter(pick).map((f) => [path.relative(src, f), readFileSync(f, "utf8")]));

type Color = { l: number; c: number; h: number; a: number };

function block(css: string, selector: string): string {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`${selector} not found`);
  let depth = 0;
  for (let i = css.indexOf("{", start); i < css.length; i++) {
    if (css[i] === "{") depth++;
    else if (css[i] === "}" && --depth === 0) return css.slice(css.indexOf("{", start) + 1, i);
  }
  throw new Error(`${selector} is not closed`);
}

const declarations = (body: string) => Object.fromEntries([...body.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));

const light = declarations(block(tokens, ":root"));
const dark = { ...light, ...declarations(block(tokens, ':root[data-theme="dark"]')) };

function resolve(vars: Record<string, string>, name: string, depth = 0): string {
  const v = vars[name];
  if (v === undefined) throw new Error(`${name} is not defined`);
  const ref = /^var\((--[\w-]+)\)$/.exec(v);
  return ref && depth < 10 ? resolve(vars, ref[1], depth + 1) : v;
}

function color(vars: Record<string, string>, name: string): Color {
  const v = resolve(vars, name);
  const m = /^oklch\(([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\)$/.exec(v);
  if (!m) throw new Error(`${name} is not an oklch() color: ${v}`);
  return { l: +m[1], c: +m[2], h: +m[3], a: m[4] === undefined ? 1 : +m[4] };
}

/** Linear sRGB from OKLCH (Björn Ottosson's matrices). */
function linear({ l: L, c: C, h }: Color): [number, number, number] {
  const a = C * Math.cos((h * Math.PI) / 180), b = C * Math.sin((h * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
}

const clamp = (v: number) => Math.min(1, Math.max(0, v));
const luminance = (rgb: [number, number, number]) => 0.2126 * clamp(rgb[0]) + 0.7152 * clamp(rgb[1]) + 0.0722 * clamp(rgb[2]);
const inGamut = (c: Color) => linear(c).every((v) => v > -0.001 && v < 1.001);

function contrast(fg: Color, bg: Color): number {
  // A translucent foreground is composited over the background in linear light (close enough for a minimum check).
  const b = linear(bg), f = linear(fg).map((v, i) => v * fg.a + b[i] * (1 - fg.a)) as [number, number, number];
  const [x, y] = [luminance(f), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

const TEXT = 4.5, UI = 3;
const pairs: [fg: string, bg: string, min: number][] = [
  // Text on every surface and fill it can sit on (DESIGN.md 0.5).
  ["--text", "--surface-page", TEXT], ["--text", "--surface-panel", TEXT], ["--text", "--surface-raised", TEXT], ["--text", "--surface-overlay", TEXT],
  ["--text", "--fill", TEXT], ["--text", "--fill-hover", TEXT], ["--text", "--fill-active", TEXT], ["--text", "--fill-focus", TEXT], ["--text", "--fill-subtle", TEXT], ["--text", "--surface-inset", TEXT],
  ["--text-2", "--surface-page", TEXT], ["--text-2", "--surface-panel", TEXT], ["--text-2", "--surface-overlay", TEXT], ["--text-2", "--fill", TEXT], ["--text-2", "--fill-hover", TEXT],
  ["--text-3", "--surface-page", TEXT], ["--text-3", "--surface-panel", TEXT], ["--text-3", "--surface-overlay", TEXT], ["--text-3", "--fill", TEXT],
  ["--text-3", "--fill-hover", TEXT], ["--text-3", "--fill-focus", TEXT], ["--text-3", "--fill-subtle", TEXT], ["--text-3", "--surface-inset", TEXT],
  ["--icon", "--surface-panel", UI], ["--icon", "--surface-page", UI], ["--icon", "--fill", UI],
  ["--accent", "--surface-page", TEXT], ["--accent", "--surface-panel", TEXT], ["--accent", "--surface-overlay", TEXT], ["--accent", "--accent-tint", TEXT], ["--accent", "--fill", UI],
  ["--positive", "--surface-page", TEXT], ["--positive", "--surface-panel", TEXT], ["--positive", "--positive-tint", TEXT], ["--positive", "--long-tint", TEXT], ["--positive", "--long-tint-hover", TEXT],
  ["--positive", "--surface-raised", TEXT], ["--negative", "--surface-raised", TEXT],
  ["--negative", "--surface-page", TEXT], ["--negative", "--surface-panel", TEXT], ["--negative", "--negative-tint", TEXT], ["--negative", "--short-tint", TEXT], ["--negative", "--short-tint-hover", TEXT],
  ["--on-solid", "--positive-solid", TEXT], ["--on-solid", "--positive-solid-hover", TEXT], ["--on-solid", "--positive-solid-active", TEXT],
  ["--on-solid", "--negative-solid", TEXT], ["--on-solid", "--negative-solid-hover", TEXT], ["--on-solid", "--negative-solid-active", TEXT],
  ["--warning", "--surface-page", TEXT], ["--warning", "--surface-panel", TEXT], ["--text", "--warning-tint", TEXT],
  ["--on-ink", "--ink", TEXT], ["--on-ink", "--ink-hover", TEXT], ["--on-ink", "--ink-active", TEXT],
  // A field's error edge is a UI part on every field fill (0.6).
  ["--negative", "--fill", UI], ["--negative", "--fill-hover", UI], ["--negative", "--fill-focus", UI],
  // Order book figures on their depth tints, composited over the panel.
  ["--positive", "--surface-panel", TEXT], ["--negative", "--surface-panel", TEXT],
  // Chart colors read at run time (MarkChart, Sparkline): the direction lines and the crosshair are UI parts, axis
  // labels are text.
  ["--positive", "--fill-subtle", UI], ["--negative", "--fill-subtle", UI],
  ["--chart-text", "--surface-panel", TEXT], ["--chart-text", "--surface-page", TEXT], ["--chart-crosshair", "--surface-panel", UI], ["--chart-crosshair", "--surface-page", UI],
];
const players = Object.keys(light).filter((k) => /^--player-\d+$/.test(k));

describe("color tokens", () => {
  for (const [theme, vars] of [["light", light], ["dark", dark]] as const) {
    it.each(pairs)(`${theme}: %s on %s is at least %d:1`, (fg, bg, min) => {
      expect(contrast(color(vars, fg), color(vars, bg))).toBeGreaterThanOrEqual(min);
    });

    // Surfaces form a hierarchy and every control fill stands out from each surface it sits on (DESIGN.md 0.5): the
    // page, the panel and the overlay are apart, and a fill differs from each of them by a visible lightness step in
    // every state. Measured in OKLCH lightness, which follows perceived lightness.
    it(`${theme}: the panel stands apart from the page`, () => {
      expect(Math.abs(color(vars, "--surface-panel").l - color(vars, "--surface-page").l)).toBeGreaterThanOrEqual(0.03);
    });
    it.each(["--fill", "--fill-hover", "--fill-active", "--fill-focus"])(`${theme}: %s stands out from the page, the panel and the overlay`, (fill) => {
      for (const surface of ["--surface-page", "--surface-panel", "--surface-overlay"])
        expect(Math.abs(color(vars, fill).l - color(vars, surface).l), `${fill} on ${surface}`).toBeGreaterThanOrEqual(0.025);
    });

    // The selected Long or Short segment sits on the switch's track (--fill), and the phone's side buttons sit on the
    // panel. Its tint is one lightness step apart from both, so the selected side does not depend on hue alone.
    it.each(["--long-tint", "--short-tint"])(`${theme}: %s stands out from the track and the panel`, (tint) => {
      for (const surface of ["--fill", "--surface-panel", "--surface-overlay"])
        expect(Math.abs(color(vars, tint).l - color(vars, surface).l), `${tint} on ${surface}`).toBeGreaterThanOrEqual(0.025);
    });

    it(`${theme}: every color is inside sRGB`, () => {
      const out = Object.keys(vars).filter((k) => /^oklch\(/.test(resolve(vars, k)) && !inGamut(color(vars, k)));
      expect(out).toEqual([]);
    });
  }

  it("has five player colors in both themes", () => {
    expect(players).toHaveLength(5);
    for (const p of players) expect(dark[p]).not.toBe(light[p]);
  });

  // Two markets with different colors must never look alike: every two player colors are at least 0.12 apart in
  // OKLab (the old palette's closest pair, two blues, was 0.088 apart).
  for (const [theme, vars] of [["light", light], ["dark", dark]] as const)
    it(`${theme}: every two player colors are clearly apart`, () => {
      const lab = (c: Color) => [c.l, c.c * Math.cos((c.h * Math.PI) / 180), c.c * Math.sin((c.h * Math.PI) / 180)];
      for (const [i, p] of players.entries())
        for (const q of players.slice(i + 1)) {
          const [a, b] = [lab(color(vars, p)), lab(color(vars, q))];
          expect(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]), `${p} and ${q}`).toBeGreaterThanOrEqual(0.12);
        }
    });

  // A player icon is a disc whose cut-outs show the surface behind it (DESIGN.md 2.3): the disc must stand apart from
  // every surface it sits on, at 20 px too, in both themes.
  for (const [theme, vars] of [["light", light], ["dark", dark]] as const)
    it.each(players)(`${theme}: %s stands at least 3:1 apart from the page, the panel and the overlay`, (p) => {
      for (const surface of ["--surface-page", "--surface-panel", "--surface-overlay"])
        expect(contrast(color(vars, p), color(vars, surface)), `${p} on ${surface}`).toBeGreaterThanOrEqual(UI);
    });

  it.each(players)("%s does not read as long, short or the brand (no green, red or tangerine hue)", (p) => {
    for (const vars of [light, dark]) {
      const { h } = color(vars, p);
      const nearGreen = h > 120 && h < 175, nearRed = h < 45 || h > 355, nearBrand = h >= 40 && h <= 70;
      expect(nearGreen || nearRed || nearBrand).toBe(false);
    }
  });
});

// ---- tokens only in components
const modules = read((f) => f.endsWith(".module.css"));
const sources = read((f) => f.endsWith(".tsx") && !f.endsWith(".test.tsx"));

/** The CSS of a module without comments and without the conditions of @media and @container rules. */
const rules = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/@(media|container)[^{]*\{/g, "@$1 {");

describe("components use tokens", () => {
  it("found the CSS modules and sources", () => {
    expect(Object.keys(modules).length).toBeGreaterThan(10);
    expect(Object.keys(sources).length).toBeGreaterThan(10);
  });

  it.each(Object.keys(modules))("%s has no literal colors, lengths or durations", (file) => {
    const css = rules(modules[file]);
    const found = [
      ...(css.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []),
      ...(css.match(/\b(?:rgba?|hsla?|oklch|oklab|lab|lch|hwb|color)\(/g) ?? []),
      ...(css.match(/(?<![\w-])-?\d*\.?\d+(?:px|rem|em|ms)\b/g) ?? []),
      ...(css.match(/\b\d*\.?\d+s\b/g) ?? []),
    ];
    expect(found).toEqual([]);
  });

  // Tokens set at run time by a component's inline style, not in tokens.css.
  const inline = new Set(["--lines", "--swipe"]);
  const defined = new Set([...tokens.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
  it.each(Object.keys(modules))("%s uses only tokens that tokens.css defines", (file) => {
    const css = rules(modules[file]);
    const local = new Set([...css.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
    const used = [...css.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]).filter((v) => !v.startsWith("--radix-") && !inline.has(v) && !local.has(v));
    expect(used.filter((v) => !defined.has(v))).toEqual([]);
  });

  it.each(Object.keys(modules))("%s uses role tokens, not ramp steps", (file) => {
    const steps = rules(modules[file]).match(/var\(--gray-\d+\)/g) ?? [];
    const playersUsed = rules(modules[file]).match(/var\(--player-[\w-]+\)/g) ?? [];
    expect([...steps, ...playersUsed]).toEqual([]);
  });

  it.each(Object.keys(sources))("%s has no literal colors or pixel values", (file) => {
    const src = sources[file].replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
    const found = [...(src.match(/["'`][^"'`\n]*#[0-9a-fA-F]{6}\b/g) ?? []), ...(src.match(/["'`][^"'`\n]*\b\d+px\b/g) ?? [])];
    expect(found).toEqual([]);
  });
});
