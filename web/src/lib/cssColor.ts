// Resolves a color token to rgba() for libraries that cannot parse OKLCH (the chart). The token's value is
// painted on a 1 × 1 canvas and read back as sRGB bytes.
let ctx: CanvasRenderingContext2D | null = null;

export function tokenColor(name: `--${string}`, alpha = 1): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  ctx ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!ctx || !value) return `rgba(0, 0, 0, ${alpha})`;
  ctx.clearRect(0, 0, 1, 1);
  ctx.fillStyle = value;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
  return `rgba(${r}, ${g}, ${b}, ${((a / 255) * alpha).toFixed(3)})`;
}
