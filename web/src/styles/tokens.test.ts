// Enforces DESIGN.md section 14: the role colors in tokens.css meet WCAG 2.2 AA contrast in both themes (including
// the chart colors and the avatar kit colors), and components use tokens instead of literal colors, pixel values or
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
  ["--text", "--bg", TEXT], ["--text", "--surface", TEXT], ["--text", "--fill", TEXT], ["--text", "--fill-active", TEXT],
  ["--text-2", "--bg", TEXT], ["--text-2", "--surface", TEXT], ["--text-2", "--fill", TEXT], ["--text-2", "--fill-hover", TEXT],
  ["--text-3", "--bg", TEXT], ["--text-3", "--surface", TEXT], ["--text-3", "--fill", TEXT],
  ["--line-strong", "--bg", UI], ["--line-strong", "--surface", UI], ["--icon", "--surface", UI], ["--icon", "--bg", UI],
  ["--accent", "--bg", TEXT], ["--accent", "--surface", TEXT], ["--accent", "--accent-tint", TEXT], ["--accent", "--fill", UI],
  ["--positive", "--bg", TEXT], ["--positive", "--surface", TEXT], ["--positive", "--positive-tint", TEXT],
  ["--negative", "--bg", TEXT], ["--negative", "--surface", TEXT], ["--negative", "--negative-tint", TEXT],
  ["--on-solid", "--positive-solid", TEXT], ["--on-solid", "--positive-solid-hover", TEXT],
  ["--on-solid", "--negative-solid", TEXT], ["--on-solid", "--negative-solid-hover", TEXT],
  ["--warning", "--bg", TEXT], ["--warning", "--surface", TEXT], ["--text", "--warning-tint", TEXT], ["--warning", "--warning-tint", UI],
  ["--on-ink", "--ink", TEXT], ["--on-ink", "--ink-hover", TEXT], ["--on-ink", "--ink-active", TEXT],
  ["--on-solid", "--positive-solid-active", TEXT], ["--on-solid", "--negative-solid-active", TEXT],
  // Fields (DESIGN.md 8.1): the value, the placeholder and the message on the rest and focus fills; the error edge
  // is a UI part on both fills and next to the surface.
  ["--text", "--fill-focus", TEXT], ["--text-3", "--fill-focus", TEXT], ["--text-3", "--fill-hover", TEXT],
  ["--negative", "--fill", UI], ["--negative", "--fill-focus", UI], ["--negative", "--fill-hover", UI],
  // Chart colors read at run time (MarkChart, Sparkline): the direction lines and the crosshair are UI parts, axis
  // labels are text.
  ["--positive", "--fill-subtle", UI], ["--negative", "--fill-subtle", UI], ["--text-2", "--bg", UI],
  ["--chart-text", "--surface", TEXT], ["--chart-text", "--bg", TEXT], ["--chart-crosshair", "--surface", UI], ["--chart-crosshair", "--bg", UI],
];
const kits = Object.keys(light).filter((k) => /^--kit-\d+$/.test(k));

describe("color tokens", () => {
  for (const [theme, vars] of [["light", light], ["dark", dark]] as const) {
    it.each(pairs)(`${theme}: %s on %s is at least %d:1`, (fg, bg, min) => {
      expect(contrast(color(vars, fg), color(vars, bg))).toBeGreaterThanOrEqual(min);
    });

    it(`${theme}: every color is inside sRGB`, () => {
      const out = Object.keys(vars).filter((k) => /^oklch\(/.test(resolve(vars, k)) && !inGamut(color(vars, k)));
      expect(out).toEqual([]);
    });
  }

  it("has nine kit colors", () => expect(kits).toHaveLength(9));

  it.each(kits)("white initials read on %s and on its pattern color", (kit) => {
    expect(contrast(color(light, "--on-kit"), color(light, kit))).toBeGreaterThanOrEqual(TEXT);
    expect(contrast(color(light, "--on-kit"), color(light, `${kit}-alt`))).toBeGreaterThanOrEqual(TEXT);
  });

  it.each(kits)("%s does not read as long or short (no green or red hue)", (kit) => {
    const { h, c } = color(light, kit);
    const nearGreen = h > 120 && h < 175, nearRed = h < 45 || h > 355;
    expect(c < 0.03 || (!nearGreen && !nearRed)).toBe(true);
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

  it.each(Object.keys(modules))("%s uses role tokens, not ramp steps", (file) => {
    const steps = rules(modules[file]).match(/var\(--gray-\d+\)/g) ?? [];
    const kitsUsed = file.endsWith("Avatar.module.css") ? [] : (rules(modules[file]).match(/var\(--kit-[\w-]+\)/g) ?? []);
    expect([...steps, ...kitsUsed]).toEqual([]);
  });

  it.each(Object.keys(sources))("%s has no literal colors or pixel values", (file) => {
    const src = sources[file].replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
    const found = [...(src.match(/["'`][^"'`\n]*#[0-9a-fA-F]{6}\b/g) ?? []), ...(src.match(/["'`][^"'`\n]*\b\d+px\b/g) ?? [])];
    expect(found).toEqual([]);
  });
});
