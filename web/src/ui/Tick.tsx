// A number that briefly takes the color of its direction when it changes (DESIGN.md 8: price tick). The color holds
// for 800 ms, then fades back over 200 ms. Nothing moves; with reduced motion the color changes without the fade.
import { type ReactNode, useEffect, useRef, useState } from "react";
import s from "./Tick.module.css";

export function Tick({ value, children, className }: { value: bigint | null; children: ReactNode; className?: string }) {
  const last = useRef(value);
  const [dir, setDir] = useState<"up" | "down" | null>(null);
  useEffect(() => {
    const prev = last.current;
    last.current = value;
    if (prev === null || value === null || prev === value) return;
    setDir(value > prev ? "up" : "down");
    const t = setTimeout(() => setDir(null), 800);
    return () => clearTimeout(t);
  }, [value]);
  return (
    <span className={[s.tick, className].filter(Boolean).join(" ")} data-dir={dir ?? undefined}>
      {children}
    </span>
  );
}
