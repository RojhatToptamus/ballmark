// One market for the operator (/admin/markets/:slug): its phase, mark and opening, the opening auction before the
// opening, the self-service switch and the market's agents. The page selects the market for the whole app, so each
// section reads and acts on it.
import { useMutation } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { Link, useParams } from "react-router";
import { useNow } from "../../hooks/useNow";
import { Avatar } from "../../identity/Avatar";
import { api } from "../../lib/api";
import { describeFailure, describeRefusal } from "../../lib/failure";
import { absolute, DASH, usdMillions, units } from "../../lib/format";
import { ChangeCell, MarketState } from "../../markets/MarketCard";
import { change24h } from "../../markets/summary";
import { useRouteMarket } from "../../markets/routeMarket";
import { useNetwork } from "../../network/NetworkProvider";
import { useAuction, useFixings, useMarketState } from "../../network/queries";
import { Button } from "../../ui/Button";
import { Dialog } from "../../ui/Dialog";
import { ArrowLeft } from "../../ui/icons";
import { Num, Price } from "../../ui/Num";
import { PageHeader } from "../../ui/PageHeader";
import { Empty, Failure, Loading, Skeleton } from "../../ui/states";
import { AgentsSection } from "../agents/AgentsSection";
import a from "../AdminPage.module.css";
import { DemoTransfersSection } from "../DemoTransfersSection";
import s from "../pages.module.css";
import o from "./Operator.module.css";
import { useAfterDecision } from "./session";

export function MarketDetailsPage() {
  const { slug = "" } = useParams();
  const route = useRouteMarket(slug);
  const m = route.summary;
  const facts = m ? [m.player.club, m.player.position, m.player.fictional ? "Fictional player" : null].filter(Boolean).join(" · ") : null;
  return (
    <div className={s.page}>
      <Link to="/admin" className={s.back}>
        <ArrowLeft />
        Operator
      </Link>
      <PageHeader
        title={
          <span className={o.titleIdentity}>
            <Avatar marketId={slug} size="lg" />
            {m ? m.player.name : <Skeleton width="14ch" />}
          </span>
        }
        meta={facts ?? (route.missing ? undefined : <Skeleton width="24ch" />)}
      />
      {route.missing ? (
        <div className={s.section}>
          <Empty title="Market not found">There is no market {slug}.</Empty>
        </div>
      ) : route.markets.isError && !route.markets.data ? (
        <div className={s.section}>
          <Failure title="Market unavailable" error={route.markets.error} />
        </div>
      ) : route.ready ? (
        <Details slug={slug} />
      ) : (
        <div className={s.section}>
          <Loading />
        </div>
      )}
    </div>
  );
}

/** The sections render once the phase is known, all at once, so the opening section never pushes the others down. */
function Details({ slug }: { slug: string }) {
  const route = useRouteMarket(slug);
  const m = route.summary!;
  const state = useMarketState();
  const fixings = useFixings().data;
  const now = Math.floor(useNow(30_000) / 1000);
  if (!state.data && !state.isFetched)
    return (
      <div className={s.section}>
        <Loading />
      </div>
    );
  const waiting = fixings?.filter((c) => c.status === "PROPOSED").length;
  const st = state.data;
  return (
    <>
      <section className={s.section} aria-labelledby="market-title">
        <h2 id="market-title" className={s.sectionTitle}>
          Market
        </h2>
        <dl className={s.facts}>
          <Fact label="Phase">
            <MarketState m={m} />
          </Fact>
          <Fact label="Mark">{m.phase === "PRE_OPENING" ? "No traded price before the opening" : <Price value={BigInt(m.markPrice)} />}</Fact>
          <Fact label="24h change">
            <ChangeCell v={change24h(m, now)} />
          </Fact>
          <Fact label="Opening">{m.opening ? <>{usdMillions(BigInt(m.opening.price))}, {absolute(m.opening.blockTime * 1000, now * 1000)}</> : "Waiting for the opening auction"}</Fact>
          <Fact label="Open positions">
            {st ? (
              <>
                Long <Num>{units(BigInt(st.oiLong), "floor")}</Num>, short <Num>{units(BigInt(st.oiShort), "floor")}</Num> units
              </>
            ) : (
              DASH
            )}
          </Fact>
          <Fact label="Proposals waiting for a decision">
            {waiting === undefined ? <Skeleton width="4ch" /> : <Link to={`/admin?market=${encodeURIComponent(slug)}&status=waiting`}>{waiting === 0 ? "None" : String(waiting)}</Link>}
          </Fact>
        </dl>
      </section>
      {st?.phase === "PRE_OPENING" && <Opening />}
      <DemoTransfersSection />
      <AgentsSection />
    </>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={s.fact}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** The opening auction's indicative result and the action that opens the market at that price. */
function Opening() {
  const { market } = useNetwork();
  const auction = useAuction();
  const state = useMarketState().data;
  const after = useAfterDecision();
  const [confirming, setConfirming] = useState<null | "auction" | "mark">(null);
  const open = useMutation({
    mutationFn: (atMark: boolean) => api.openMarket(market, atMark),
    onSuccess: () => {
      setConfirming(null);
      after.done();
    },
    onError: after.failed,
  });
  const x = auction.data;
  const priceE6 = x?.indicativePrice ? BigInt(x.indicativePrice) : null;
  // Without crossing orders the operator can open at the current mark: the listing price of a new market, or the
  // last mark after a deficit reset.
  const markE6 = state && state.phase === "PRE_OPENING" && x?.atMarkAllowed ? BigInt(state.markPrice) : null;
  const target = confirming === "mark" ? markE6 : priceE6;

  return (
    <section className={s.section} aria-labelledby="opening-title">
      <h2 id="opening-title" className={s.sectionTitle}>
        Opening auction
      </h2>
      {x ? (
        <>
          <dl className={s.facts}>
            <Fact label="Indicative price">{priceE6 !== null ? <Price value={priceE6} /> : "Bids and asks do not cross yet"}</Fact>
            <Fact label="Matched at that price">
              <Num>{units(BigInt(x.matchedQty), "floor")}</Num> units
            </Fact>
            <Fact label="Bids and asks">
              <Num>{units(BigInt(x.bidQty), "floor")}</Num> and <Num>{units(BigInt(x.askQty), "floor")}</Num> units
            </Fact>
          </dl>
          <div className={s.row}>
            <Button variant="primary" disabled={priceE6 === null} onClick={() => setConfirming("auction")}>
              {priceE6 !== null ? `Open the market at ${usdMillions(priceE6)}` : "Open the market"}
            </Button>
            {priceE6 === null && markE6 !== null && (
              <Button variant="secondary" onClick={() => setConfirming("mark")}>
                {`Open at the current mark, ${usdMillions(markE6)}`}
              </Button>
            )}
          </div>
        </>
      ) : auction.isError ? (
        <Failure title="Auction unavailable">{describeFailure(auction.error)}</Failure>
      ) : (
        <Loading />
      )}
      <Dialog
        open={confirming !== null}
        onOpenChange={(o) => !open.isPending && !o && setConfirming(null)}
        title="Open the market?"
        description={
          confirming === "mark"
            ? "No resting orders cross. Opening at the current mark keeps the price as it is and allows new positions. It cannot be undone."
            : "Opening sets the mark to the auction price and cannot be undone. Auction orders are not filled automatically: traders take the orders within the trade band after the opening."
        }
      >
        {target !== null && (
          <p className={a.warning}>
            The mark {confirming === "mark" ? "stays at" : "becomes"} <Price value={target} />.
            {confirming === "auction" && " If the books change first, the guardian (the operator's service) opens at the clearing price at that moment."}
          </p>
        )}
        {open.isError && (
          <p className={a.problem} role="alert">
            {describeRefusal(open.error)}
          </p>
        )}
        <div className={a.actions}>
          <Button variant="secondary" onClick={() => setConfirming(null)} disabled={open.isPending}>
            Cancel
          </Button>
          <Button variant="primary" loading={open.isPending} onClick={() => open.mutate(confirming === "mark")}>
            Open the market
          </Button>
        </div>
      </Dialog>
    </section>
  );
}
