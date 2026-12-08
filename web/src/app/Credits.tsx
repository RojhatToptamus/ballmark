// Credits for third-party work in the app. The Lightweight Charts license asks for its attribution notice and a
// link to tradingview.com: the notice is here, and the footer links to tradingview.com ("Charts by TradingView").
import { useState } from "react";
import { Dialog } from "../ui/Dialog";
import { TextButton } from "../ui/TextButton";
import s from "./Credits.module.css";

/** Opens the credits. `quiet` sets it in the text color, as in the footer, where no link stands out. */
export function CreditsLink({ quiet = false }: { quiet?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <TextButton quiet={quiet} onClick={() => setOpen(true)}>
        Credits
      </TextButton>
      <Dialog open={open} onOpenChange={setOpen} title="Credits">
        <div className={s.credits}>
          <section>
            <h3>Charts</h3>
            {/* Verbatim from the NOTICE file of lightweight-charts v5.3.0, including its "(с)" (U+0441). */}
            <p className={s.notice}>
              TradingView Lightweight Charts™
              <br />
              Copyright (с) 2025 TradingView, Inc.{" "}
              <a href="https://www.tradingview.com/" target="_blank" rel="noopener noreferrer">
                https://www.tradingview.com/
              </a>
            </p>
            <p>Used under the Apache License 2.0.</p>
          </section>
          <section>
            <h3>Typeface</h3>
            <p>Inter by The Inter Project Authors, used under the SIL Open Font License 1.1.</p>
          </section>
          <section>
            <h3>Software</h3>
            <p>
              Built with React, React Router, TanStack Query, Radix UI, Solana web3.js and the Solana wallet adapter,
              used under the MIT and Apache 2.0 licenses.
            </p>
          </section>
        </div>
      </Dialog>
    </>
  );
}
