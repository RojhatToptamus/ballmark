import "./polyfills";
import "@fontsource-variable/inter/opsz.css";
import "./styles/tokens.css";
import "./styles/base.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App";

// The last input method: keyboard focus rings only after a key press (base.css).
const root = document.documentElement;
window.addEventListener("pointerdown", () => (root.dataset.input = "pointer"), { capture: true, passive: true });
window.addEventListener("keydown", (e) => {
  if (!e.metaKey && !e.ctrlKey && !e.altKey) root.dataset.input = "keyboard";
}, { capture: true });

// The first render waits for the web font (at most 600 ms), so text does not change width when the font arrives and
// nothing shifts. The fallback's metrics match Inter's line heights, so a slow font still causes no vertical shift.
const fontReady = Promise.race([document.fonts.load('400 1em "Inter Variable"').catch(() => undefined), new Promise((resolve) => setTimeout(resolve, 600))]);

void fontReady.then(() =>
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  ),
);
