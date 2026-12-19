// Hero (BRIEF §6: MotionSites/Unsection concept — order flow melting into
// ciphertext). Decor stays CSS-only, 60fps, no purple-blue gradients. Light
// theme adds a soft Zama Yellow wash (DIRECTIVE #4 — hero ONLY, low
// opacity, painted under content). Every number here is real
// (measured/deployed values — see Footer).
import { motion, useReducedMotion } from "motion/react";
import { Badge, Btn, Stat } from "./ui";

const FLOW = ["BUY 10 lots @ 1.5000", "SELL 8 lots @ 1.4000", "BUY 6 lots @ 1.3000", "SELL 12 lots @ 1.6000"];
const CIPHER = "submitOrder(sid, 0x45d2…0500, 0x91ab…3f21, 0xc7e0…118b, inputProof)";

// Reduced-motion aware smooth scroll (DIRECTIVE #4 item 8 hard rule).
function scrollTo(id: string) {
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  document.getElementById(id)?.scrollIntoView({ behavior: reduce ? "auto" : "smooth" });
}

export function Hero() {
  const reduce = useReducedMotion();
  return (
    <header id="top" className="hero-wash relative overflow-hidden border-b border-ink-700">
      <div className="mx-auto grid w-full max-w-6xl gap-10 px-5 py-20 lg:grid-cols-[1.2fr_1fr] lg:py-24">
        {/* Copy column rises in on load (motion item 5 — subtle spring;
            MotionConfig reducedMotion="user" makes it instant when asked). */}
        <motion.div
          initial={reduce ? undefined : { opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ type: "spring", stiffness: 220, damping: 26 }}
        >
          <Badge tone="accent">BNB Smart Chain Testnet · Zama FHEVM</Badge>
          <h1 className="mt-5 text-4xl font-bold leading-[1.06] tracking-tight text-paper sm:text-5xl">
            The book stays sealed.
            <br />
            {/* hero-mark: Zama Yellow on dark; dark text + yellow marker
                sweep on light (AA — yellow text on cream is only 1.35:1). */}
            <span className="hero-mark">The price stays honest.</span>
          </h1>
          <p className="mt-5 max-w-xl text-sm leading-relaxed text-muted sm:text-base">
            BlindCross is a two-sided confidential call auction. Orders are encrypted in
            your browser and stored as handles — the book is unreadable until the window
            closes. Then one uniform clearing price opens for everyone at once. No
            front-running the book, no last-look, no sniping.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Btn onClick={() => scrollTo("demo")}>Try the demo — no wallet needed</Btn>
            <Btn variant="ghost" onClick={() => scrollTo("how")}>
              How it works
            </Btn>
          </div>
        </motion.div>

        {/* Order flow melting into ciphertext — decorative. OPACITY-ONLY
            entrance: the panel holds a code/hash-like string, which hard
            rule item 9 keeps free of transform motion. */}
        <motion.div
          initial={reduce ? undefined : { opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.6, delay: 0.15 }}
          className="relative hidden self-center lg:block"
          aria-hidden="true"
        >
          <div className="rounded-md border border-ink-700 bg-ink-900 p-5 shadow-glow">
            <p className="text-[11px] uppercase tracking-[0.18em] text-muted">
              order flow → ciphertext
            </p>
            <div className="mt-4 space-y-2">
              {FLOW.map((f, i) => (
                <p
                  key={f}
                  className="num text-xs text-paper/80"
                  style={{ filter: `blur(${i * 0.7}px)`, opacity: 1 - i * 0.2 }}
                >
                  {f}
                </p>
              ))}
            </div>
            <p className="num mt-5 break-all border-t border-ink-700 pt-4 text-[11px] leading-relaxed text-accent-dim">
              {CIPHER}
            </p>
          </div>
        </motion.div>
      </div>

      {/* Fact strip — measured/deployed numbers only, no filler. The Stat
          atoms animate themselves (whileInView spring, motion item 3). */}
      <div className="mx-auto grid w-full max-w-6xl grid-cols-2 gap-3 px-5 pb-14 sm:grid-cols-4">
        <Stat label="Price ticks" value="8" sub="grid 1.0000 → 1.7000, step 0.1000" />
        <Stat label="Pair" value="cUSDCMock" sub="confidential ERC-7984 · 6 decimals" />
        <Stat label="Orders / session" value="≤ 50" sub="one encrypted order per wallet" />
        <Stat label="submitOrder gas" value="3.96–4.39M" sub="measured on testnet · n=12" />
      </div>
    </header>
  );
}