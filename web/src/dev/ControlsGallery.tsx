// Development only (registered in dev builds): every control of the system in one page, for the state screenshots
// (rest, hover, pressed, focus, disabled). It holds no market data.
import { useState } from "react";
import { WatchStar } from "../markets/WatchStar";
import ms from "../markets/MarketsPage.module.css";
import ts from "../market/Ticket.module.css";
import { priceMillions } from "../lib/format";
import { AmountInput } from "../ui/AmountInput";
import { AnimatedNumber } from "../ui/AnimatedNumber";
import { Button } from "../ui/Button";
import { Dropdown } from "../ui/Dropdown";
import { Moon } from "../ui/icons";
import { SearchField } from "../ui/SearchField";
import { Segmented } from "../ui/Segmented";
import { Tab, TabList, TabPanel, Tabs } from "../ui/Tabs";
import { TextButton } from "../ui/TextButton";
import s from "./ControlsGallery.module.css";

const Shot = ({ name, children }: { name: string; children: React.ReactNode }) => (
  <div className={s.shot} data-shot={name}>
    {children}
  </div>
);

/** A live value for e2e/number.spec.ts: Rise and Fall change it by 10,000 of transfer fee (0.01 of the mark), as a mark update would. */
function NumberDemo() {
  const [v, setV] = useState(23_950_000n);
  return (
    <section className={s.numberDemo} data-testid="number-demo" data-text={priceMillions(v)}>
      <span className={s.number} data-testid="number"><AnimatedNumber text={priceMillions(v)} value={v} indicator /></span>
      <span data-testid="after">after</span>
      <button type="button" data-testid="rise" onClick={() => setV((x) => x + 10_000n)}>Rise</button>
      <button type="button" data-testid="fall" onClick={() => setV((x) => x - 10_000n)}>Fall</button>
    </section>
  );
}

export function ControlsGallery() {
  const [q, setQ] = useState("Kofi");
  const [seg, setSeg] = useState<"all" | "watch">("all");
  const [side, setSide] = useState<"long" | "short">("long");
  const [kind, setKind] = useState<"market" | "limit">("market");
  return (
    <div className={s.page}>
      <h1>Controls</h1>
      <Shot name="search, empty"><SearchField value="" onChange={() => {}} label="Search markets" placeholder="Search players" /></Shot>
      <Shot name="search, with text"><SearchField value={q} onChange={setQ} label="Search markets 2" placeholder="Search players" shortcut="." /></Shot>
      {(["primary", "secondary", "ghost", "long", "short", "danger"] as const).map((v) => (
        <Shot key={v} name={`button ${v}`}><Button variant={v}>{v === "long" ? "Long" : v === "short" ? "Short" : "Button"}</Button></Shot>
      ))}
      {(["sm", "md", "lg"] as const).map((z) => (
        <Shot key={z} name={`button size ${z}`}><Button variant="secondary" size={z}>Size {z}</Button></Shot>
      ))}
      <Shot name="button disabled"><Button variant="primary" disabled>Disabled</Button></Shot>
      <Shot name="icon button"><Button variant="ghost" icon aria-label="Theme"><Moon /></Button></Shot>
      <Shot name="segmented"><Segmented label="Show" value={seg} onChange={setSeg} options={[{ value: "all", label: "All" }, { value: "watch", label: "Watchlist" }]} /></Shot>
      <Shot name="segmented side"><Segmented label="Side" value={side} onChange={setSide} options={[{ value: "long", label: "Long", tone: "long" }, { value: "short", label: "Short", tone: "short" }]} /></Shot>
      <Shot name="segmented sm"><Segmented size="sm" label="Order type" value={kind} onChange={setKind} options={[{ value: "market", label: "Market" }, { value: "limit", label: "Limit" }]} /></Shot>
      <Shot name="tabs">
        <Tabs defaultValue="a">
          <TabList aria-label="Tabs"><Tab value="a">Positions</Tab><Tab value="b">Orders</Tab><Tab value="c">Trades</Tab></TabList>
          <TabPanel value="a" /><TabPanel value="b" /><TabPanel value="c" />
        </Tabs>
      </Shot>
      <Shot name="dropdown"><Dropdown<string> label="Precision" value="4" onChange={() => {}} options={[{ value: "2", label: "0.01" }, { value: "4", label: "0.0001" }]} /></Shot>
      <Shot name="dropdown ghost"><Dropdown<string> label="Sort by" prefix="Sort:" variant="ghost" value="oi" onChange={() => {}} options={[{ value: "oi", label: "Open interest" }, { value: "mark", label: "Mark" }]} /></Shot>
      <Shot name="chip"><button type="button" className={ts.chip}>25%</button></Shot>
      <Shot name="chip disabled"><button type="button" className={ts.chip} disabled>Max</button></Shot>
      <Shot name="star off"><WatchStar on={false} name="Market" onToggle={() => {}} /></Shot>
      <Shot name="star on"><WatchStar on name="Market" onToggle={() => {}} /></Shot>
      <Shot name="text button"><TextButton>Risk disclosure</TextButton></Shot>
      <Shot name="input"><AmountInput id="g-amount" label="Amount" value="" onChange={() => {}} /></Shot>
      <Shot name="table row">
        <table className={ms.table} style={{ display: "table", width: "100%" }}>
          <tbody><tr className={ms.row}><td><a href="#row" className={ms.name}>Row that opens a market</a></td><td className={ms.numeric}>$7.48m</td></tr></tbody>
        </table>
      </Shot>
      <Shot name="card">
        <ul className={ms.cards} style={{ display: "grid" }}><li className={ms.card}><a href="#card" className={ms.name}>Card that opens a market</a><span className={ms.facts}>Club · Position</span></li></ul>
      </Shot>
      <NumberDemo />
    </div>
  );
}
