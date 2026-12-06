// Builds every diagram in sources/ to out/<name>-light.svg and out/<name>-dark.svg.
// Usage: pnpm diagrams              SVG files
//        pnpm diagrams --check      fails if a committed SVG differs from its source (CI)
//        pnpm diagrams --png        also out/png/<name>-<theme>@2x.png for slide tools, with the web app's Playwright
//                                   (CHROMIUM_PATH selects another Chromium). PNG files are not committed.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Diagram } from "./kit/svg.ts";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "out");
mkdirSync(out, { recursive: true });

const only = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const check = process.argv.includes("--check");
const stale: string[] = [];
const files = readdirSync(join(here, "sources")).filter((f) => f.endsWith(".ts"));
const built: { name: string; theme: string; svg: string; w: number; h: number }[] = [];

for (const f of files) {
  const mod = (await import(pathToFileURL(join(here, "sources", f)).href)) as { name: string; diagram: Diagram };
  if (only.length && !only.includes(mod.name)) continue;
  for (const theme of ["light", "dark"] as const) {
    const svg = mod.diagram.render(theme);
    const file = join(out, `${mod.name}-${theme}.svg`);
    if (check) {
      if (!existsSync(file) || readFileSync(file, "utf8") !== svg + "\n") stale.push(`${mod.name}-${theme}.svg`);
    } else writeFileSync(file, svg + "\n");
    built.push({ name: mod.name, theme, svg, w: mod.diagram.w, h: mod.diagram.h });
  }
  console.log(`${mod.name}: ${mod.diagram.w} x ${mod.diagram.h}`);
}

if (check) {
  const known = new Set(built.map((b) => `${b.name}-${b.theme}.svg`));
  const orphans = readdirSync(out).filter((f) => f.endsWith(".svg") && !known.has(f));
  if (stale.length || (orphans.length && !only.length)) {
    console.error(`Out of date: ${[...stale, ...orphans].join(", ")}. Run pnpm diagrams and commit docs/diagrams/out.`);
    process.exit(1);
  }
  console.log("Every SVG matches its source.");
}

if (process.argv.includes("--png")) {
  const web = createRequire(join(here, "../../web/package.json"));
  const pw = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE ?? web.resolve("@playwright/test")).href);
  const chromium = pw.chromium ?? pw.default.chromium;
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  const page = await browser.newPage({ deviceScaleFactor: 2 });
  mkdirSync(join(out, "png"), { recursive: true });
  for (const b of built) {
    await page.setViewportSize({ width: b.w, height: b.h });
    await page.setContent(`<html><body style="margin:0;background:transparent">${b.svg}</body></html>`);
    await page.evaluate(() => document.fonts.ready);
    await page.locator("svg").screenshot({ path: join(out, "png", `${b.name}-${b.theme}@2x.png`), omitBackground: true });
  }
  await browser.close();
}
