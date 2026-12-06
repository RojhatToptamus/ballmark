// A diagram built by docs/diagrams (docs/design/diagrams.md): one SVG per theme, shown for the current theme. Below
// `min` px of rendered width the drawing's text would be too small, so the page shows `fallback` instead.
import type { ReactNode } from "react";
import { useWidth } from "../useWidth";
import s from "./diagrams.module.css";

interface Props {
  light: string;
  dark: string;
  width: number;
  height: number;
  alt: string;
  min: number;
  fallback: ReactNode;
}

export function Generated({ light, dark, width, height, alt, min, fallback }: Props) {
  const [ref, w] = useWidth<HTMLDivElement>();
  return (
    <div ref={ref}>
      {w >= min ? (
        <>
          <img className={`${s.figImage} ${s.figLight}`} src={light} alt={alt} width={width} height={height} style={{ maxWidth: width }} />
          <img className={`${s.figImage} ${s.figDark}`} src={dark} alt="" aria-hidden="true" width={width} height={height} style={{ maxWidth: width }} />
        </>
      ) : (
        fallback
      )}
    </div>
  );
}
