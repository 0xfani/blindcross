import { useState } from "react";
import { demo, bookFromOrders } from "../lib/demo";
import { fmtUtc } from "../lib/format";
import { Hero } from "./Hero";
import { Countdown } from "./Countdown";
import { ClearingReveal } from "./ClearingReveal";
import { TickLadder } from "./TickLadder";
import { ProofBundle, TxList } from "./Receipts";
import { Balances, type useFunds } from "./WalletSection";
import { DEFAULT_SESSION, preset, type Auction } from "./useAuction";
import { Btn } from "./ui";

const sample = demo.sessions[0];
const historical = bookFromOrders(sample.orders, demo.market.numTicks);
const example = historical.buys.map((buy, t) => ({ buy: BigInt(buy), sell: BigInt(historical.sells[t]) }));

export function Overview({ auction: a, funds, tick, onTick, onOrders }: {
  auction: Auction; funds: ReturnType<typeof useFunds>; tick: number;
  onTick: (tick: number) => void; onOrders: () => void;
}) {
  const { sid, wallet, info, busy, open } = a;
  const [input, setInput] = useState(String(sid ?? DEFAULT_SESSION));
  const [minutes, setMinutes] = useState("10");
  const [simulated, setSimulated] = useState(false);
  const grid = info ?? preset;
  const compatible = grid.numTicks === demo.market.numTicks && grid.minPrice === BigInt(demo.market.minPrice) && grid.priceStep === BigInt(demo.market.priceStep);
  const simulation = simulated && compatible;
  const result = info && info.phase >= 2 ? {
    tick: info.clearingTick, price: info.clearingPrice, volume: info.clearedVolume,
    bpsBuy: info.fillBpsBuy, bpsSell: info.fillBpsSell,
  } : null;
  return <>
    <Hero onOrders={onOrders} />
    <div className="grid gap-4 min-[960px]:grid-cols-2">
      <section className="panel space-y-3">
        <h2 className="font-semibold">{info ? `Session #${sid}` : "Select a session"}</h2>
        {info && <div className="space-y-1">
          <Countdown phase={info.phase} windowEnds={info.windowEnds} />
          <p className="num text-xs text-muted">{info.orderCount} submissions · End {fmtUtc(info.windowEnds)}</p>
        </div>}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <label>Session ID <input aria-label="Session ID" className="field w-24" inputMode="numeric" value={input} onChange={e => setInput(e.target.value.replace(/\D/g, ""))} /></label>
          <Btn variant="ghost" disabled={busy || !Number.isSafeInteger(+input) || +input < 1} onClick={() => { setSimulated(false); a.load(+input); }}>Load</Btn>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <label>Minutes <input aria-label="Window minutes" className="field w-20" type="number" min="1" max="60" value={minutes} onChange={e => setMinutes(e.target.value)} /></label>
          <Btn disabled={!wallet || busy || !Number.isInteger(+minutes) || +minutes < 1 || +minutes > 60}
            onClick={() => { setSimulated(false); a.create(+minutes); }}>Open session</Btn>
        </div>
        {info?.phase === 0 && !open && <Btn disabled={!wallet || busy} onClick={a.close}>Close session</Btn>}
        {info?.phase === 1 && <Btn disabled={!wallet || busy} onClick={() => a.reveal(true)}>Finalize clearing</Btn>}
      </section>
      <Balances auction={a} funds={funds} />
    </div>
    <div className="grid items-start gap-4 min-[960px]:grid-cols-2">
      <section className="space-y-3">
        <div className="flex flex-wrap gap-1">
          <button className="choice" aria-pressed={!simulation} onClick={() => setSimulated(false)}>Public View</button>
          <button className="choice" disabled={!compatible} aria-pressed={simulation} onClick={() => setSimulated(true)}>Simulated Post-Clear</button>
        </div>
        <p className="text-xs text-muted">{simulation ? `Example depth from archived session #${sample.sid}, not live orders or fills.` : !info ? "Preview grid only. Load a session for live data." : "Aggregate depth only."} Select a price to set your limit in Orders.</p>
        <TickLadder {...grid} handles={simulation ? null : a.handles} selectedTick={tick} onTick={onTick}
          simulation={simulation} buckets={simulation ? example : a.buckets}
          clearTick={simulation ? sample.contractClearing.tStar : result?.tick}
          onReveal={!simulation && info && info.phase >= 1 && !busy ? () => a.reveal(false) : undefined} />
      </section>
      <section className="space-y-4">
        {info && <ClearingReveal key={sid} data={result} matched={a.matched} />}
        <h2 className="font-semibold">Receipts · this connection</h2>
        <TxList rows={a.receipts} insider={false} />
        {!!a.proofs.length && <ProofBundle title="Input and clearing proofs" items={a.proofs} />}
      </section>
    </div>
  </>;
}
