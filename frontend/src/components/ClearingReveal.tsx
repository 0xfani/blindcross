// #12 The clearing reveal moment — one price + total volume with a counter
// animation (BRIEF §6 micro-animations: "counter harga clearing"). Sealed →
// counting up → revealed, plus the on-chain cross-check badge (computed
// clearing must match what the contract stored — the verification moment).
import { useEffect, useState } from "react";
import { Badge, Lock } from "./ui";
import { fmtBps, fmtPrice } from "../lib/format";

function useCountUp(target: number, run: boolean, ms = 1400): number {
  const [v, setV] = useState(0);
  useEffect(() => {
    if (!run || target <= 0) return;
    let raf = 0;
    const t0 = performance.now();
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / ms);
      setV(target * (1 - Math.pow(1 - k, 3))); // ease-out cubic
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    // rAF is paused/throttled in background tabs (judges, screen recorders) —
    // snap to the final value via timeout so the reveal never stays at 0.
    const fallback = window.setTimeout(() => setV(target), ms + 100);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(fallback);
    };
  }, [run, target, ms]);
  return v;
}

export interface RevealData {
  tick: number;
  price: bigint; // micro (6 dp)
  volume: bigint; // lots
  bpsBuy: bigint;
  bpsSell: bigint;
}

export function ClearingReveal({
  data,
  matched,
  onReveal,
  revealing,
}: {
  data: RevealData | null; // null = sealed
  matched: boolean | null; // computed vs on-chain cross-check
  onReveal?: () => void;
  revealing?: boolean;
}) {
  const targetPrice = data ? Number(data.price) / 1e6 : 0;
  const targetVol = data ? Number(data.volume) : 0;
  const cp = useCountUp(targetPrice, data !== null);
  const cv = useCountUp(targetVol, data !== null);

  if (!data) {
    return (
      <div className="flex flex-col items-center rounded-md border border-ink-700 bg-ink-900 p-10 text-center">
        <span className="text-muted">
          <Lock size={28} />
        </span>
        <p className="mt-4 text-sm font-semibold text-paper">Clearing sealed</p>
        <p className="mt-1 max-w-sm text-xs leading-relaxed text-muted">
          The clearing price and total volume unlock the moment the buckets are
          decrypted after the window closes.
        </p>
        {onReveal && (
          <button
            type="button"
            onClick={onReveal}
            disabled={revealing}
            className="mt-5 rounded-sm border border-accent/50 px-4 py-2 text-sm font-semibold text-accent transition-colors hover:bg-accent/10 disabled:opacity-40"
          >
            {revealing ? "Decrypting…" : "Run the reveal"}
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="rounded-md border border-accent/40 bg-ink-900 p-8 text-center shadow-glow">
      <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-accent-dim">
        Clearing price
      </p>
      <p className="num mt-3 text-5xl font-bold tracking-tight text-accent sm:text-6xl">
        {fmtPrice(BigInt(Math.round(cp * 1e6)))}
      </p>
      <p className="num mt-2 text-xs text-muted">
        tick t* = {data.tick} · uniform for every fill
      </p>

      <div className="mt-6 grid grid-cols-3 gap-3 border-t border-ink-700 pt-5 text-center">
        <div>
          <p className="num text-xl font-bold text-paper">{Math.round(cv)}</p>
          <p className="text-[10px] uppercase tracking-wider text-muted">volume (lots)</p>
        </div>
        <div>
          <p className="num text-xl font-bold text-buy">{fmtBps(data.bpsBuy)}</p>
          <p className="text-[10px] uppercase tracking-wider text-muted">buy fill</p>
        </div>
        <div>
          <p className="num text-xl font-bold text-sell">{fmtBps(data.bpsSell)}</p>
          <p className="text-[10px] uppercase tracking-wider text-muted">sell fill</p>
        </div>
      </div>

      {matched !== null && (
        <p className="mt-5">
          {matched ? (
            <Badge tone="accent">matches on-chain clearing ✓</Badge>
          ) : (
            <Badge tone="sell">MISMATCH vs on-chain — investigate</Badge>
          )}
        </p>
      )}
    </div>
  );
}