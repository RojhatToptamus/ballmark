// The test wallet's icon in the app, drawn with the theme's colors. The adapter keeps a fixed data-URI icon for
// Wallet Standard; the app's own controls use this one so it matches light and dark.
import s from "./TestWalletIcon.module.css";

export function TestWalletIcon({ size }: { size: number }) {
  return (
    <svg className={s.icon} width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="8" className={s.tile} />
      <circle cx="16" cy="16" r="6" fill="none" strokeWidth="2" className={s.ring} />
    </svg>
  );
}
