// The price precision the trader picked in the order book. The book, the trades and the chart's last-price label
// follow it, so one price reads the same in all three.
import { createContext, type ReactNode, useContext, useState } from "react";

export type Precision = 2 | 3 | 4;

const Context = createContext<[Precision, (p: Precision) => void] | null>(null);

export function PrecisionProvider({ children }: { children: ReactNode }) {
  const value = useState<Precision>(4);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

/** The selected precision; 4 decimals outside the market page. */
export function usePrecision(): [Precision, (p: Precision) => void] {
  return useContext(Context) ?? [4, () => {}];
}
