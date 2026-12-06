// The diagram kit: a figure is built from a few primitives (region, card, edge, label, badge, chip, boundary, note,
// legend) placed on an 8 px grid. Every color is a role from tokens.ts, so one source renders the light, dark and
// in-app versions. See docs/design/diagrams.md for the rules.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { palette, SIZE, TYPE, type Role, type Theme } from "./tokens.ts";

const here = dirname(fileURLToPath(import.meta.url));
const METRICS: Record<string, Record<string, number>> = JSON.parse(readFileSync(join(here, "inter-metrics.json"), "utf8"));
const FONT = readFileSync(join(here, "inter-diagrams.woff2")).toString("base64");

/** Width of a text in Inter, from the font's advance widths (kerning ignored). */
export function textWidth(text: string, size: number, weight = 400): number {
  const m = METRICS[String(weight)] ?? METRICS["400"];
  let w = 0;
  for (const ch of text) w += m[ch] ?? 600;
  return (w * size) / 1000;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const r1 = (n: number) => Math.round(n * 100) / 100;

export type Pt = [number, number];
export type EdgeKind = "flow" | "service" | "path" | "pathRelay";
type Style = keyof typeof TYPE;
type Anchor = "start" | "middle" | "end";

export interface CardOpts {
  title: string;
  meta?: string;
  /** Draws the Ballmark mark before the meta line: the component is Ballmark's own code. */
  ballmark?: boolean;
  focus?: boolean;
  h?: number;
  /** Left-aligned text, for cards that hold a sentence (steps, capabilities). Default: centered. */
  align?: "start";
}

export interface LabelOpts {
  style?: Style;
  anchor?: Anchor;
  /** The role behind the label; the label gets a halo of this color so it can sit on a line. */
  on?: Role;
  role?: Role;
}

export interface EdgeOpts {
  kind?: EdgeKind;
  /** Arrowheads: at the end (default), at both ends, or none. */
  head?: "end" | "both" | "none";
  /** Pull the line back from its end point by the arrowhead gap (default true). */
  gap?: boolean;
}

/** Corner points of a connector, in order. A connector only runs horizontally and vertically. */
function roundedPath(pts: Pt[], r: number): string {
  let d = `M ${r1(pts[0][0])} ${r1(pts[0][1])}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const [px, py] = pts[i - 1];
    const [cx, cy] = pts[i];
    const [nx, ny] = pts[i + 1];
    const lin = Math.hypot(cx - px, cy - py);
    const lout = Math.hypot(nx - cx, ny - cy);
    const rr = Math.min(r, lin / 2, lout / 2);
    const ax = cx - ((cx - px) / lin) * rr;
    const ay = cy - ((cy - py) / lin) * rr;
    const bx = cx + ((nx - cx) / lout) * rr;
    const by = cy + ((ny - cy) / lout) * rr;
    d += ` L ${r1(ax)} ${r1(ay)} Q ${r1(cx)} ${r1(cy)} ${r1(bx)} ${r1(by)}`;
  }
  const last = pts[pts.length - 1];
  return d + ` L ${r1(last[0])} ${r1(last[1])}`;
}

function chevron(tip: Pt, from: Pt): string {
  const dx = tip[0] - from[0];
  const dy = tip[1] - from[1];
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const bx = tip[0] - ux * SIZE.head;
  const by = tip[1] - uy * SIZE.head;
  const a: Pt = [bx - uy * SIZE.headHalf, by + ux * SIZE.headHalf];
  const b: Pt = [bx + uy * SIZE.headHalf, by - ux * SIZE.headHalf];
  return `M ${r1(a[0])} ${r1(a[1])} L ${r1(tip[0])} ${r1(tip[1])} L ${r1(b[0])} ${r1(b[1])}`;
}

function pullBack(end: Pt, prev: Pt, by: number): Pt {
  const dx = end[0] - prev[0];
  const dy = end[1] - prev[1];
  const len = Math.hypot(dx, dy) || 1;
  return [end[0] - (dx / len) * by, end[1] - (dy / len) * by];
}

export class Diagram {
  private layers: Record<"regions" | "edges" | "cards" | "labels", string[]> = { regions: [], edges: [], cards: [], labels: [] };
  private usesMark = false;

  constructor(
    readonly w: number,
    readonly h: number,
    readonly title: string,
    readonly desc: string,
  ) {}

  /** A network or group panel with its name at the top left, or at the top right when a connector enters the
   *  region at its top left. */
  region(x: number, y: number, w: number, h: number, title?: string, o: { titleAt?: "end" } = {}) {
    this.layers.regions.push(`<rect class="f-region" x="${x}" y="${y}" width="${w}" height="${h}" rx="${SIZE.rRegion}"/>`);
    if (title && o.titleAt === "end") this.text(x + w - SIZE.regionPad, y + 30, title, { style: "region", anchor: "end" }, "regions");
    else if (title) this.text(x + SIZE.regionPad, y + 30, title, { style: "region" }, "regions");
  }

  /** A trust or responsibility boundary: the one outline in the system. It can cross regions. */
  boundary(x: number, y: number, w: number, h: number, label: string, on: Role = "canvas") {
    this.layers.regions.push(
      `<rect class="s-boundary" x="${x}" y="${y}" width="${w}" height="${h}" rx="${SIZE.rRegion}" fill="none" stroke-dasharray="${SIZE.dash}"/>`,
    );
    const lw = textWidth(label, TYPE.strong.size, TYPE.strong.weight);
    this.layers.regions.push(`<rect class="f-${on}" x="${x + 12}" y="${y - 8}" width="${r1(lw + 12)}" height="16"/>`);
    this.text(x + 18, y + 4, label, { style: "strong" }, "regions");
  }

  /** A component. Title in the middle, the origin (meta) below it. */
  card(x: number, y: number, w: number, o: CardOpts) {
    const h = o.h ?? (o.meta ? SIZE.cardH : SIZE.cardHSingle);
    const cx = x + w / 2;
    this.layers.cards.push(`<rect class="${o.focus ? "f-focus" : "f-card"}" x="${x}" y="${y}" width="${w}" height="${h}" rx="${SIZE.rCard}"/>`);
    const titleY = o.meta ? y + h / 2 - 3 : y + h / 2 + 5;
    if (o.title && o.align === "start") this.text(x + 16, titleY, o.title, { style: "title", role: o.focus ? "accent" : undefined }, "cards");
    else if (o.title) this.text(cx, titleY, o.title, { style: "title", anchor: "middle", role: o.focus ? "accent" : undefined }, "cards");
    if (o.meta) {
      const my = y + h / 2 + 14;
      if (o.ballmark) {
        const tw = textWidth(o.meta, TYPE.meta.size, TYPE.meta.weight);
        const total = 12 + 5 + tw;
        const x0 = cx - total / 2;
        this.mark(x0, my - 10, 12);
        this.text(x0 + 17, my, o.meta, { style: "meta", role: o.focus ? "accent" : undefined }, "cards");
      } else {
        this.text(cx, my, o.meta, { style: "meta", anchor: "middle", role: o.focus ? "accent" : undefined }, "cards");
      }
    }
    return { x, y, w, h, cx, cy: y + h / 2, r: x + w, b: y + h };
  }

  /** A plain filled shape, for swatches in the component sheet. */
  rect(x: number, y: number, w: number, h: number, role: Role, rx = 6, outline?: Role) {
    const stroke = outline ? ` stroke="${outline}"` : "";
    this.layers.labels.push(`<rect class="f-${role}${outline ? ` o-${outline}` : ""}" x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}"${stroke ? "" : ""}/>`);
  }

  /** The Ballmark mark (the favicon drawing): an owner sign, never a state. */
  mark(x: number, y: number, size: number, layer: "cards" | "labels" = "cards") {
    this.usesMark = true;
    this.layers[layer].push(`<use href="#bm" x="${r1(x)}" y="${r1(y)}" width="${size}" height="${size}"/>`);
  }

  /** A connector through the given corner points. */
  edge(pts: Pt[], o: EdgeOpts = {}) {
    const kind = o.kind ?? "flow";
    const head = o.head ?? "end";
    const p = pts.map((q) => [...q] as Pt);
    const gap = o.gap === false ? 0 : SIZE.gap;
    if (head !== "none") p[p.length - 1] = pullBack(p[p.length - 1], p[p.length - 2], gap);
    if (head === "both") p[0] = pullBack(p[0], p[1], gap);
    const dashed = kind === "service" || kind === "pathRelay";
    const cls = kind === "flow" ? "s-flow" : kind === "service" ? "s-service" : "s-accent";
    let out = `<path class="${cls}" d="${roundedPath(p, SIZE.rBend)}"${dashed ? ` stroke-dasharray="${SIZE.dash}"` : ""}/>`;
    if (head !== "none") out += `<path class="${cls}" d="${chevron(p[p.length - 1], p[p.length - 2])}"/>`;
    if (head === "both") out += `<path class="${cls}" d="${chevron(p[0], p[1])}"/>`;
    this.layers.edges.push(out);
  }

  /** Text on the grid. Baseline at y. */
  text(x: number, y: number, s: string, o: LabelOpts = {}, layer: keyof Diagram["layers"] = "labels") {
    const st = TYPE[o.style ?? "label"];
    const cls = `t-${o.role ?? st.role}${o.on ? ` h-${o.on}` : ""}`;
    const anchor = o.anchor && o.anchor !== "start" ? ` text-anchor="${o.anchor}"` : "";
    this.layers[layer].push(
      `<text x="${r1(x)}" y="${r1(y)}" class="${cls}" font-size="${st.size}" font-weight="${st.weight}"${anchor}>${esc(s)}</text>`,
    );
  }

  /** An edge label, optionally with a step number before it. Baseline at y. Returns the right end. */
  label(x: number, y: number, s: string, o: LabelOpts & { step?: number } = {}) {
    let tx = x;
    const anchor = o.anchor ?? "start";
    const sw = textWidth(s, TYPE.label.size, TYPE.label.weight);
    const badgeW = o.step ? SIZE.badge + 6 : 0;
    const total = badgeW + sw;
    let x0 = anchor === "start" ? x : anchor === "middle" ? x - total / 2 : x - total;
    if (o.step) {
      this.badge(x0 + SIZE.badge / 2, y - 4, o.step, o.on ?? "region");
      x0 += badgeW;
    }
    tx = x0;
    this.text(tx, y, s, { ...o, anchor: "start" });
    return tx + sw;
  }

  /** A step number: a numeral on an accent disc, with a ring of the background so the connector breaks around it.
   *  Centered at (cx, cy). */
  badge(cx: number, cy: number, n: number, on: Role = "region", size: number = SIZE.badge) {
    const fs = size > SIZE.badge ? 12 : TYPE.badge.size;
    this.layers.labels.push(`<circle class="f-accent r-${on}" cx="${r1(cx)}" cy="${r1(cy)}" r="${size / 2}"/>`);
    this.layers.labels.push(
      `<text x="${r1(cx)}" y="${r1(cy + fs / 3 + 0.5)}" class="t-onAccent tnum" font-size="${fs}" font-weight="${TYPE.badge.weight}" text-anchor="middle">${n}</text>`,
    );
  }

  /** A role or state pill. Returns its width. */
  chip(x: number, y: number, s: string, o: { role?: Role; anchor?: Anchor } = {}) {
    const w = textWidth(s, TYPE.strong.size, TYPE.strong.weight) + 16;
    const x0 = o.anchor === "middle" ? x - w / 2 : o.anchor === "end" ? x - w : x;
    this.layers.labels.push(`<rect class="f-chip" x="${r1(x0)}" y="${y}" width="${r1(w)}" height="20" rx="10"/>`);
    this.text(x0 + 8, y + 14, s, { style: "strong", role: o.role });
    return w;
  }

  /** A note: a short sentence with a 2 px rule at its left, in the accent or the warning color. */
  note(x: number, y: number, lines: string[], o: { role?: Role } = {}) {
    const role = o.role ?? "text3";
    const h = lines.length * 16 + 4;
    this.layers.labels.push(`<rect class="f-${role === "text3" ? "chip" : role}" x="${x}" y="${y}" width="2" height="${h}" rx="1"/>`);
    lines.forEach((l, i) => this.text(x + 12, y + 13 + i * 16, l, { style: i === 0 ? "strong" : "label" }));
  }

  /** A legend row. Items: a sample connector, a focus swatch or the mark, then a word or two. */
  legend(x: number, y: number, items: { kind: EdgeKind | "ballmark" | "focus" | "boundary"; text: string }[]) {
    let cx = x;
    for (const it of items) {
      if (it.kind === "ballmark") {
        this.mark(cx, y - 10, 12, "labels");
        cx += 18;
      } else if (it.kind === "focus") {
        this.layers.labels.push(`<rect class="f-focus" x="${cx}" y="${y - 11}" width="20" height="14" rx="4"/>`);
        cx += 28;
      } else if (it.kind === "boundary") {
        this.layers.labels.push(`<rect class="s-boundary" x="${cx}" y="${y - 11}" width="20" height="14" rx="4" fill="none" stroke-dasharray="3 3"/>`);
        cx += 28;
      } else {
        const cls = it.kind === "flow" ? "s-flow" : it.kind === "service" ? "s-service" : "s-accent";
        const dashed = it.kind === "service" || it.kind === "pathRelay";
        this.layers.labels.push(`<path class="${cls}" d="M ${cx} ${y - 4} H ${cx + 24}"${dashed ? ` stroke-dasharray="${SIZE.dash}"` : ""}/>`);
        cx += 32;
      }
      this.text(cx, y, it.text, { style: "label" });
      cx += textWidth(it.text, TYPE.label.size) + 24;
    }
  }

  render(theme: Theme | "css", o: { embedFont?: boolean } = {}): string {
    const c = palette(theme);
    const embed = o.embedFont ?? theme !== "css";
    const font = embed
      ? `@font-face{font-family:"Inter Diagram";font-weight:400 600;src:url(data:font/woff2;base64,${FONT}) format("woff2")}`
      : "";
    const fills = (["canvas", "region", "card", "focus", "chip", "accent", "warning", "brand", "text", "text2", "text3", "flow", "service"] as Role[])
      .map((r) => `.f-${r}{fill:${c[r]}}`)
      .join("");
    const texts = (["text", "text2", "text3", "accent", "warning", "onAccent"] as Role[]).map((r) => `.t-${r}{fill:${c[r]}}`).join("");
    const halos = (["canvas", "region", "card"] as Role[])
      .map((r) => `.h-${r}{stroke:${c[r]};stroke-width:4px;stroke-linejoin:round;paint-order:stroke}`)
      .join("");
    const outlines = (["chip", "card"] as Role[]).map((r) => `.o-${r}{stroke:${c[r]};stroke-width:1px}`).join("");
    const rings = (["canvas", "region", "card"] as Role[]).map((r) => `.r-${r}{stroke:${c[r]};stroke-width:3px}`).join("");
    const strokes =
      `.s-flow{stroke:${c.flow}}.s-service{stroke:${c.service}}.s-accent{stroke:${c.accent}}.s-warning{stroke:${c.warning}}` +
      `.s-flow,.s-service,.s-accent,.s-warning{fill:none;stroke-width:${SIZE.stroke}px;stroke-linecap:round;stroke-linejoin:round}` +
      `.s-boundary{stroke:${c.text3};stroke-width:${SIZE.hairline}px}`;
    const style =
      font +
      `text{font-family:"Inter Diagram","Inter Variable",Inter,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;font-feature-settings:"cv11";letter-spacing:0}` +
      `.tnum{font-variant-numeric:tabular-nums}` +
      fills +
      texts +
      halos +
      rings +
      outlines +
      strokes;
    const markDef = this.usesMark
      ? `<symbol id="bm" viewBox="0 0 24 24"><mask id="bm-m"><rect width="24" height="24" fill="#fff"/><path d="M4.9 17.1h7.4L8.6 9.7zM11.7 6.9h7.4l-3.7 7.4z" fill="#000" stroke="#000" stroke-width="1.2" stroke-linejoin="round"/></mask><circle class="f-brand" cx="12" cy="12" r="12" mask="url(#bm-m)"/></symbol>`
      : "";
    return [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${this.w}" height="${this.h}" viewBox="0 0 ${this.w} ${this.h}" role="img" aria-labelledby="t d">`,
      `<title id="t">${esc(this.title)}</title><desc id="d">${esc(this.desc)}</desc>`,
      `<defs><style>${style}</style>${markDef}</defs>`,
      `<rect class="f-canvas" width="${this.w}" height="${this.h}" rx="${SIZE.rCanvas}"/>`,
      ...this.layers.regions,
      ...this.layers.edges,
      ...this.layers.cards,
      ...this.layers.labels,
      `</svg>`,
    ].join("\n");
  }
}
