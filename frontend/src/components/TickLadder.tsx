// #10 Tick ladder — 16 encrypted buckets (8 ticks x buy/sell, interleaved).
// Sealed state shows opaque handles (what the chain sees); revealed state
// shows per-tick AGGREGATE depth (BRIEF #10: "visualisasi tick, aggregate
// saja" — never per-order). Clearing tick highlighted once known.
import { Lock } from "./ui";
import { fmtPrice } from "../lib/format";

export interface TickBuckets {
  buy: bigint;
  sell: bigint;
}

export function TickLadder({
  numTicks,
  minPrice,
  priceStep,
  handles,
  buckets,
  clearTick,
  onReveal,
  revealing,
}: {
  numTicks: number;
  minPrice: bigint;
  priceStep: bigint;
  handles: string[] | null; // opaque handles from bucketHandles()
  buckets: TickBuckets[] | null; // null = sealed
  clearTick?: number | null;
  onReveal?: () => void;
  revealing?: boolean;
}) {
  let maxV = 1n;
  if (buckets) {
    for (const b of buckets) {
      if (b.buy > maxV) maxV = b.buy;
      if (b.sell > maxV) maxV = b.sell;
    }
  }

  return (
    <div className="rounded-md border border-ink-700 bg-ink-900 p-5">
      <div className="mb-4 flex items-center justify-between gap-3">
        <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-muted">
          Order book · {numTicks} ticks · {numTicks * 2} buckets
        </p>
        {buckets === null ? (
          <span className="flex items-center gap-1.5 text-[11px] text-muted">
            <Lock size={11} /> sealed
          </span>
        ) : (
          <span className="text-[11px] text-accent">decrypted · aggregates only</span>
        )}
      </div>

      <div className="space-y-1.5">
        {Array.from({ length: numTicks }, (_, i) => numTicks - 1 - i).map((t) => {
          const price = minPrice + BigInt(t) * priceStep;
          const isClear = clearTick === t;
          const b = buckets ? buckets[t] : undefined;
          return (
            <div
              key={t}
              className={`flex items-center gap-2 rounded-sm px-1 ${isClear ? "bg-accent/10" : ""}`}
            >
              <span
                className={`num w-16 text-right text-[11px] ${isClear ? "font-bold text-accent" : "text-muted"}`}
              >
                {fmtPrice(price)}
              </span>
              <div className="flex h-3.5 flex-1 items-center justify-end">
                {b && b.buy > 0n && (
                  <div
                    className="h-2.5 rounded-sm bg-buy/70 transition-all duration-700"
                    style={{ width: `${Number((b.buy * 100n) / maxV)}%` }}
                  />
                )}
              </div>
              <span className="num flex w-8 items-center justify-center text-[10px] text-muted">
                {b ? (b.buy > 0n ? b.buy.toString() : "·") : <Lock size={9} />}
              </span>
              <div className={`h-4 w-px ${isClear ? "bg-accent" : "bg-ink-600"}`} />
              <span className="num flex w-8 items-center justify-center text-[10px] text-muted">
                {b ? (b.sell > 0n ? b.sell.toString() : "·") : <Lock size={9} />}
              </span>
              <div className="flex h-3.5 flex-1 items-center">
                {b && b.sell > 0n && (
                  <div
                    className="h-2.5 rounded-sm bg-sell/70 transition-all duration-700"
                    style={{ width: `${Number((b.sell * 100n) / maxV)}%` }}
                  />
                )}
              </div>
            </div>
          );
        })}
      </div>

      {buckets === null && handles !== null && (
        <p className="num mt-4 break-all border-t border-ink-700 pt-3 text-[10px] leading-relaxed text-accent-dim">
          {handles
            .slice(0, 3)
            .map((h) => h.slice(0, 10) + "…")
            .join("  ")}{" "}
          … {handles.length} opaque handles on-chain
        </p>
      )}

      {buckets === null && onReveal && (
        <button
          type="button"
          onClick={onReveal}
          disabled={revealing}
          className="mt-4 w-full rounded-sm bg-accent px-4 py-2 text-sm font-semibold text-ink-950 transition-colors hover:bg-accent-glow disabled:opacity-40"
        >
          {revealing ? "Decrypting buckets on-chain…" : "Reveal buckets (public decrypt)"}
        </button>
      )}

      {buckets !== null && (
        <div className="mt-4 flex flex-wrap items-center gap-4 border-t border-ink-700 pt-3 text-[11px] text-muted">
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-4 rounded-sm bg-buy/70" /> bid (lots)
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-4 rounded-sm bg-sell/70" /> ask (lots)
          </span>
          {clearTick != null && <span className="num ml-auto text-accent">clearing tick {clearTick}</span>}
        </div>
      )}
    </div>
  );
}