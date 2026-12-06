// A diagram built by docs/diagrams (docs/design/diagrams.md): one SVG per theme, shown for the current theme. Below
// `min` px of rendered width the drawing's text would be too small, so the page shows `fallback` instead.
// A click on the drawing opens it at full size over the page; any click or Esc closes it.
import * as D from "@radix-ui/react-dialog";
import { type ReactNode, useId, useState } from "react";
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
  const [open, setOpen] = useState(false);
  const altId = useId();
  // The full-size image fits the window: 94% of its width, or 90% of its height at the drawing's aspect ratio.
  const zoomed = { width: `min(94vw, calc(90vh * ${width / height}))`, height: "auto" };
  return (
    <div ref={ref}>
      {w >= min ? (
        <D.Root open={open} onOpenChange={setOpen}>
          {/* Inside a button the images' alt text is not read, so the button carries it as its description. */}
          <D.Trigger className={s.zoomIn} aria-label="Open the figure at full size" aria-describedby={altId}>
            <img className={`${s.figImage} ${s.figLight}`} src={light} alt="" width={width} height={height} style={{ maxWidth: width }} />
            <img className={`${s.figImage} ${s.figDark}`} src={dark} alt="" width={width} height={height} style={{ maxWidth: width }} />
          </D.Trigger>
          <span id={altId} className="visually-hidden">
            {alt}
          </span>
          <D.Portal>
            <D.Overlay className={s.zoomOverlay} />
            <D.Content className={s.zoomContent} aria-describedby={undefined} onClick={() => setOpen(false)}>
              <D.Title className="visually-hidden">{alt}</D.Title>
              <img className={s.figLight} src={light} alt="" width={width} height={height} style={zoomed} />
              <img className={s.figDark} src={dark} alt="" width={width} height={height} style={zoomed} />
            </D.Content>
          </D.Portal>
        </D.Root>
      ) : (
        fallback
      )}
    </div>
  );
}
