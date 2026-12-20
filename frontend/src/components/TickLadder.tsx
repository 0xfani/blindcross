// #10 Tick ladder — 16 encrypted buckets (8 ticks x buy/sell, interleaved).
// Sealed state shows opaque handles (what the chain sees); revealed state
// shows per-tick AGGREGATE depth (BRIEF #10: "visualisasi tick, aggregate
// saja" — never per-order). Clearing tick highlighted once known.
// Motion (DIRECTIVE #4): CTA morphs into the revealed legend via
// AnimatePresence (items 1/6), depth bars grow with compositor-only scaleX
// + 45 ms stagger (items 3/5). Opaque handles are never animated (item 9).
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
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
  selectedTick, onTick, simulation,
}: {
  selectedTick?: number;
  onTick?: (tick: number) => void;
  simulation?: boolean;
  numTicks: number;
  minPrice: bigint;
  priceStep: bigint;
  handles: string[] | null; // opaque handles from bucketHandles()
  buckets: TickBuckets[] | null; // null = sealed
  clearTick?: number | null;
  onReveal?: () => void;
  revealing?: boolean;
}) {
  const reduce = useReducedMotion();
  let maxV = 1n;
  if (buckets) {
    for (const b of buckets) {
      if (b.buy > maxV) maxV = b.buy;
      if (b.sell > maxV) maxV = b.sell;
    }
  }

  return (
    <div className="rounded-md border border-ink-700 bg-ink-900 p-5">
      <div className="mb-4 flex items-start justify-between gap-3">
        <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-muted">
          Order book · {numTicks} ticks · {numTicks * 2} buckets
        </p>
        {buckets === null ? (
          <span className="flex items-center gap-1.5 rounded-full bg-amber-100 px-2 py-1 text-[11px] text-amber-900">
            <Lock size={11} /> sealed
          </span>
        ) : (
          <span className="text-[11px] text-accentText">{simulation ? "Simulation only" : "Public aggregates"}</span>
        )}
      </div>

      <div className="space-y-1.5">
        {Array.from({ length: numTicks }, (_, i) => numTicks - 1 - i).map((t, i) => {
          const price = minPrice + BigInt(t) * priceStep;
          const isClear = clearTick === t;
          const b = buckets ? buckets[t] : undefined;
          const delay = i * 0.045; // item 3: 45 ms stagger, top row first
          return (
            <div
              key={t}
              className={`relative flex items-center gap-2 rounded-sm px-1 py-2 ${isClear ? "bg-accent/10" : ""}`}
            >
              {onTick && <button aria-label={`Select tick ${t} at ${fmtPrice(price)}`} aria-pressed={selectedTick === t}
                className="absolute inset-0 z-10 rounded-lg hover:bg-accent/10 aria-pressed:ring-1 aria-pressed:ring-accent"
                onClick={() => onTick(t)} />}
              <span
                className={`num w-16 text-right text-[11px] ${isClear ? "font-bold text-accentText" : "text-muted"}`}
              >
                {fmtPrice(price)}
              </span>
              <div className="flex h-3.5 flex-1 items-center justify-end">
                {b && b.buy > 0n && (
                  // scaleX = compositor-only (60fps hard rule); origin-right
                  // grows the bid bar leftward from the centre divider.
                  <motion.div
                    className="h-2.5 origin-right rounded-sm bg-buy/70"
                    style={{ width: `${Number((b.buy * 100n) / maxV)}%` }}
                    initial={reduce ? undefined : { scaleX: 0 }}
                    animate={{ scaleX: 1 }}
                    transition={{ duration: 0.5, ease: "easeOut", delay }}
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
                  <motion.div
                    className="h-2.5 origin-left rounded-sm bg-sell/70"
                    style={{ width: `${Number((b.sell * 100n) / maxV)}%` }}
                    initial={reduce ? undefined : { scaleX: 0 }}
                    animate={{ scaleX: 1 }}
                    transition={{ duration: 0.5, ease: "easeOut", delay }}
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

      {/* Item 1: the reveal CTA morphs into the revealed legend — 150 ms
          exit + spring-free enter, no layout jump (item 6: exits 100–200 ms).
          Item 5: light spring on hover/tap; MotionConfig reducedMotion="user"
          neutralises both when the OS asks for less motion. */}
      <AnimatePresence mode="wait" initial={false}>
        {buckets === null && onReveal && (
          <motion.button
            key="cta"
            type="button"
            onClick={onReveal}
            disabled={revealing}
            initial={reduce ? undefined : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, scale: 0.98 }}
            transition={{ duration: 0.15 }}
            whileHover={revealing ? undefined : { scale: 1.01 }}
            whileTap={revealing ? undefined : { scale: 0.985 }}
            className="mt-4 w-full rounded-sm bg-accent px-4 py-2 text-sm font-semibold text-onAccent transition-colors hover:bg-accent-glow disabled:opacity-40"
          >
            {revealing ? "Decrypting buckets on-chain…" : "Reveal buckets (public decrypt)"}
          </motion.button>
        )}
        {buckets !== null && (
          <motion.div
            key="legend"
            initial={reduce ? undefined : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
            className="mt-4 flex flex-wrap items-center gap-4 border-t border-ink-700 pt-3 text-[11px] text-muted"
          >
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-4 rounded-sm bg-buy/70" /> bid (lots)
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-4 rounded-sm bg-sell/70" /> ask (lots)
            </span>
            {clearTick != null && (
              <span className="num ml-auto text-accentText">clearing tick {clearTick}</span>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}