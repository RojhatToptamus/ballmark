// The pure part of AnimatedNumber: which characters of a formatted value roll from the previous value. Only digits
// that changed roll; every other character stays. Values of different lengths do not roll (the layout would change).
export interface Segment { char: string; from: string | null }

export function rollSegments(prev: string | null, next: string): Segment[] {
  const chars = Array.from(next);
  const old = prev === null ? null : Array.from(prev);
  if (!old || old.length !== chars.length) return chars.map((char) => ({ char, from: null }));
  return chars.map((char, i) => ({ char, from: char !== old[i] && /\d/.test(char) && /\d/.test(old[i]) ? old[i] : null }));
}
