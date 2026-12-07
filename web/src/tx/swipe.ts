// Swipe to dismiss a toast on a touch screen. A finger that moves sideways more than it moves up or down takes the
// toast with it; released past a third of the toast's width, the toast leaves to that side. A shorter swipe puts it
// back. A tap, a vertical scroll and a mouse do nothing here, so links and the close button work as before.
import { type CSSProperties, type PointerEvent, useRef, useState } from "react";

/** Movement in CSS pixels before the gesture is read as a swipe or as a scroll. */
const SLOP = 8;
/** Share of the toast's width past which a released swipe dismisses it. */
const DISMISS_SHARE = 1 / 3;

/** What a released swipe does: leave to one side, or go back. */
export function swipeOutcome(dx: number, width: number): "left" | "right" | "back" {
  if (width <= 0 || Math.abs(dx) < width * DISMISS_SHARE) return "back";
  return dx < 0 ? "left" : "right";
}

export function useSwipeToDismiss(onDismiss: () => void) {
  const start = useRef<{ id: number; x: number; y: number; swiping: boolean } | null>(null);
  /** The toast's offset; `active` while the finger is down. */
  const [drag, setDrag] = useState<{ dx: number; active: boolean } | null>(null);

  const end = (e: PointerEvent<HTMLElement>, released: boolean) => {
    const s = start.current;
    start.current = null;
    if (!s?.swiping || s.id !== e.pointerId) return;
    const width = e.currentTarget.offsetWidth;
    const outcome = released ? swipeOutcome(e.clientX - s.x, width) : "back";
    if (outcome === "back") return setDrag(null);
    // The toast leaves from where the finger let go, the rest of the way to its side.
    setDrag({ dx: outcome === "left" ? -width : width, active: false });
    onDismiss();
  };

  const handlers = {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (e.pointerType !== "touch") return;
      start.current = { id: e.pointerId, x: e.clientX, y: e.clientY, swiping: false };
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      const s = start.current;
      if (!s || s.id !== e.pointerId) return;
      const x = e.clientX - s.x, y = e.clientY - s.y;
      if (!s.swiping) {
        if (Math.abs(y) > SLOP && Math.abs(y) >= Math.abs(x)) start.current = null;
        else if (Math.abs(x) > SLOP) {
          s.swiping = true;
          e.currentTarget.setPointerCapture(e.pointerId);
        }
        return;
      }
      setDrag({ dx: x, active: true });
    },
    onPointerUp: (e: PointerEvent<HTMLElement>) => end(e, true),
    onPointerCancel: (e: PointerEvent<HTMLElement>) => end(e, false),
  };

  return {
    handlers,
    swiping: drag?.active === true,
    style: drag === null ? undefined : ({ "--swipe": `${drag.dx}px` } as CSSProperties),
  };
}
