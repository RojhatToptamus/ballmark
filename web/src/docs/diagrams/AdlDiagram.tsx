// Auto-deleveraging in one picture: both sides of the market before and after Charlie's short is closed without a
// counterparty. Long and short open interest are always equal, so the long side loses the same 100 units.
import s from "./diagrams.module.css";

interface Part { label: string; units: number; kind: "long" | "short" | "gone" }

function Side({ name, parts }: { name: string; parts: Part[] }) {
  return (
    <div className={s.adlRow}>
      <span className={s.adlName}>{name}</span>
      <div className={s.adlBar}>
        {parts.map((p) => (
          <span key={p.label} className={`${s.adlPart} ${s[p.kind]}`} style={{ flexGrow: p.units }}>
            {p.label} {p.units}
          </span>
        ))}
      </div>
    </div>
  );
}

export function AdlDiagram() {
  return (
    <div className={s.adl}>
      <div className={s.adlStage}>
        <p className={s.adlHead}>Before, open interest 300</p>
        <Side name="Long" parts={[{ label: "Alice", units: 300, kind: "long" }]} />
        <Side name="Short" parts={[{ label: "Bob", units: 200, kind: "short" }, { label: "Charlie", units: 100, kind: "short" }]} />
      </div>
      <div className={s.adlStage}>
        <p className={s.adlHead}>After Charlie's liquidation, open interest 200</p>
        <Side name="Long" parts={[{ label: "Alice", units: 200, kind: "long" }, { label: "ADL", units: 100, kind: "gone" }]} />
        <Side name="Short" parts={[{ label: "Bob", units: 200, kind: "short" }, { label: "Closed", units: 100, kind: "gone" }]} />
      </div>
    </div>
  );
}
