// Bento grid (BRIEF §6: "Bento grid — wajib, bukan tiga icon cards sejajar").
// Asymmetric spans, one mood, real trading copy. Mini ladder uses REAL
// session #3 data (settled on testnet): bids t3=6 t5=10 t6=4, asks t2=10
// t4=8 t6=12 → clearing t*=5 @ 1.5000, volume 14.
// Motion (DIRECTIVE #4): bento cells rise in with a 60 ms stagger (item 3),
// mini-ladder bars grow with compositor-only scaleX + stagger (items 3/5),
// lifecycle steps stagger in (item 3). Hash-like strings stay static (item 9
// hard rule — no motion on addresses/handles).
import { Badge, Lock } from "./ui";
import { motion, useReducedMotion } from "motion/react";

const BID = [0, 0, 0, 6, 0, 10, 4, 0]; // buys per tick (lots) — session #3
const ASK = [0, 0, 10, 0, 8, 0, 12, 0]; // sells per tick (lots) — session #3
const MAXV = 12;
const CLEAR = 5;

// Cell entrance: subtle spring, 60 ms stagger across the bento (item 3/5).
const CELL = (delay: number) => ({
  initial: { opacity: 0, y: 12 },
  whileInView: { opacity: 1, y: 0 },
  viewport: { once: true, margin: "-40px" },
  transition: { type: "spring" as const, stiffness: 240, damping: 26, delay },
});

export function HowItWorks() {
  const reduce = useReducedMotion();
  return (
    <section id="how" className="mx-auto w-full max-w-6xl px-5 py-16">
      <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.22em] text-accent-dim">
        How it works
      </p>
      <h2 className="text-2xl font-bold tracking-tight text-paper sm:text-3xl">
        Sealed book, uniform price, permissionless lifecycle.
      </h2>

      <div className="mt-10 grid grid-cols-1 gap-3 sm:grid-cols-6">
        {/* Big cell — the clearing mechanic + mini ladder (real data). */}
        <motion.div {...(reduce ? {} : CELL(0))} className="rounded-md border border-ink-700 bg-ink-900 p-6 sm:col-span-4 sm:row-span-2">
          <Badge tone="accent">Uniform-price clearing</Badge>
          <h3 className="mt-4 text-lg font-bold text-paper">
            One price. Everyone filled at the same level.
          </h3>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted">
            Bids at or above the clearing tick and asks at or below it all execute at a
            single clearing price — the tick where aggregated buy and sell demand cross.
            When one side is thin, fills are prorated in basis points. Demand is
            decrypted as aggregates per tick; individual orders never leak.
          </p>

          <div className="mt-6 space-y-1.5" aria-label="illustrative order book, session 3">
            {[7, 6, 5, 4, 3, 2, 1, 0].map((t, i) => (
              <div key={t} className="flex items-center gap-2">
                <span
                  className={`num w-16 text-right text-[11px] ${t === CLEAR ? "font-bold text-accentText" : "text-muted"}`}
                >
                  {(1 + t * 0.1).toFixed(4)}
                </span>
                <div className="flex h-3 flex-1 items-center justify-end">
                  {BID[t] > 0 && (
                    // scaleX = compositor-only (60fps); origin-right grows the
                    // bid bar leftward from the centre divider.
                    <motion.div
                      className="h-2 origin-right rounded-sm bg-buy/70"
                      style={{ width: `${(BID[t] / MAXV) * 100}%` }}
                      initial={reduce ? undefined : { scaleX: 0 }}
                      whileInView={{ scaleX: 1 }}
                      viewport={{ once: true, margin: "-40px" }}
                      transition={{ duration: 0.5, ease: "easeOut", delay: 0.1 + i * 0.045 }}
                    />
                  )}
                </div>
                <span className="num w-6 text-center text-[10px] text-muted">{BID[t] || "·"}</span>
                <div className={`h-4 w-px ${t === CLEAR ? "bg-accent" : "bg-ink-600"}`} />
                <span className="num w-6 text-center text-[10px] text-muted">{ASK[t] || "·"}</span>
                <div className="flex h-3 flex-1 items-center">
                  {ASK[t] > 0 && (
                    <motion.div
                      className="h-2 origin-left rounded-sm bg-sell/70"
                      style={{ width: `${(ASK[t] / MAXV) * 100}%` }}
                      initial={reduce ? undefined : { scaleX: 0 }}
                      whileInView={{ scaleX: 1 }}
                      viewport={{ once: true, margin: "-40px" }}
                      transition={{ duration: 0.5, ease: "easeOut", delay: 0.1 + i * 0.045 }}
                    />
                  )}
                </div>
              </div>
            ))}
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-4 border-t border-ink-700 pt-3 text-[11px] text-muted">
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-4 rounded-sm bg-buy/70" /> bid depth (lots)
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-4 rounded-sm bg-sell/70" /> ask depth (lots)
            </span>
            <span className="num text-accentText">clearing t*=5 @ 1.5000 · vol 14</span>
            <span className="ml-auto">illustrative — settled session #3, testnet</span>
          </div>
        </motion.div>

        {/* Encrypted book */}
        <motion.div {...(reduce ? {} : CELL(0.06))} className="rounded-md border border-ink-700 bg-ink-900 p-6 sm:col-span-2">
          <Badge>
            <Lock size={11} /> Encrypted book
          </Badge>
          <p className="mt-4 text-sm leading-relaxed text-muted">
            Every order is encrypted in-browser — ebool side, euint8 tick, euint64 lots —
            and stored as opaque handles. Until the window closes, nobody reads size or
            price level: not outsiders, not the relayer, not the operator.
          </p>
        </motion.div>

        {/* Selective disclosure */}
        <motion.div {...(reduce ? {} : CELL(0.12))} className="rounded-md border border-ink-700 bg-ink-900 p-6 sm:col-span-2">
          <Badge tone="buy">Selective disclosure</Badge>
          <p className="mt-4 text-sm leading-relaxed text-muted">
            After clearing you decrypt your own order and fill. Outsiders see exactly
            what the explorer shows: addresses, timing, transaction hashes — no amounts.
          </p>
        </motion.div>

        {/* Permissionless lifecycle */}
        <motion.div {...(reduce ? {} : CELL(0.18))} className="rounded-md border border-ink-700 bg-ink-900 p-6 sm:col-span-3">
          <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-muted">
            Permissionless lifecycle
          </p>
          {/* Item 3: steps stagger in at 50 ms — the lifecycle reads top-down
              like the on-chain call sequence it mirrors. */}
          <ol className="num mt-4 space-y-2 text-xs leading-relaxed text-paper/90">
            {(
              [
                ["01", "openSession — creator sets ticks, window, price grid"],
                ["02", "submitOrder — anyone, one per wallet, encrypted"],
                ["03", "closeSession — once the window ends, anyone closes"],
                ["04", "finalizeClearing — buckets decrypt, uniform price lands on-chain"],
                ["05", "claimOrder — makers claim fills; sweepResidual returns dust"],
              ] as const
            ).map(([n, txt], i) => (
              <motion.li
                key={n}
                initial={reduce ? undefined : { opacity: 0, x: -8 }}
                whileInView={{ opacity: 1, x: 0 }}
                viewport={{ once: true, margin: "-40px" }}
                transition={{ duration: 0.3, ease: "easeOut", delay: 0.1 + i * 0.05 }}
              >
                <span className="text-accentText">{n}</span> {txt}
              </motion.li>
            ))}
          </ol>
        </motion.div>

        {/* What the chain sees */}
        <motion.div {...(reduce ? {} : CELL(0.24))} className="rounded-md border border-ink-700 bg-ink-900 p-6 sm:col-span-3">
          <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-muted">
            What the chain sees
          </p>
          {/* The handle string is static (item 9) — the cell only fades in. */}
          <p className="num mt-4 break-all text-xs leading-relaxed text-accent-dim">{`submitOrder(sid, 0x45d2…0500, 0x91ab…3f21, 0xc7e0…118b, proof)`}</p>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            Three opaque handles plus a signature proof. Side, tick and size stay
            confidential all the way into the clearing computation — verified by the
            coprocessor, not by trust.
          </p>
        </motion.div>
      </div>
    </section>
  );
}