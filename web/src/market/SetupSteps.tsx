// The first journey as a short checklist (DESIGN.md 0.9). It shows where the user is; the action for the next step is
// the ticket's main button (the trade bar on phones), so the step itself carries no second button.
import type { ReactNode } from "react";
import { Check } from "../ui/icons";
import { type SetupStep, SETUP_STEPS, stepState } from "./setup";
import s from "./SetupSteps.module.css";

const TEXT: Record<SetupStep, { title: string; detail: string }> = {
  connect: { title: "Sign in", detail: "A test account kept in this browser is enough. No wallet needed." },
  funds: { title: "Get test funds", detail: "Test USDC to trade and SOL for network fees. Neither has any value." },
  account: { title: "Create a trading account", detail: "It holds your collateral, position and orders. One transaction." },
  deposit: { title: "Deposit test USDC", detail: "Moves test USDC from your wallet into the account as collateral." },
};

export function SetupSteps({ next, action }: { next: SetupStep | "ready" | null; action?: ReactNode }) {
  return (
    <div className={s.root}>
      <ol className={s.steps} aria-label="Steps before your first trade">
        {SETUP_STEPS.map((step, i) => {
          const state = stepState(step, next);
          return (
            <li key={step} className={s.step} data-state={state} aria-current={state === "next" ? "step" : undefined}>
              <span className={s.marker} aria-hidden="true">
                {state === "done" ? <Check /> : i + 1}
              </span>
              <span className={s.text}>
                <span className={s.title}>
                  {TEXT[step].title}
                  <span className="visually-hidden">{state === "done" ? ", done" : state === "next" ? ", next step" : ""}</span>
                </span>
                {state === "next" && <span className={s.detail}>{TEXT[step].detail}</span>}
              </span>
            </li>
          );
        })}
      </ol>
      {action}
    </div>
  );
}
