// The test wallet's icon in the app's own controls: the Ballmark mark on a neutral tile, in the theme's colors. The
// adapter keeps a fixed data-URI icon for Wallet Standard.
import { Mark } from "../identity/Logo";
import s from "./TestWalletIcon.module.css";

export function TestWalletIcon() {
  return (
    <span className={s.icon} aria-hidden="true">
      <Mark />
    </span>
  );
}
