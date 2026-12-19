import { motion, useReducedMotion } from "motion/react";
import { Badge } from "./ui";

const CELL = (delay = 0) => ({
  initial: { opacity: 0, y: 14 },
  whileInView: { opacity: 1, y: 0 },
  viewport: { once: true, margin: "-40px" },
  transition: { type: "spring" as const, stiffness: 240, damping: 26, delay },
});

type Pattern = {
  n: number;
  group: "mev" | "book" | "auction";
  title: string;
  label: "DOCUMENTED" | "GENERAL";
  what: string;
  bc: string;
  partial?: boolean;
};

const GROUPS: { key: Pattern["group"]; name: string }[] = [
  { key: "mev", name: "MEV / on-chain — most relevant: BlindCross runs on BSC" },
  { key: "book", name: "CEX / TradFi order book" },
  { key: "auction", name: "Auction-specific — the strongest argument" },
];

const PATTERNS: Pattern[] = [
  {
    n: 1,
    group: "mev",
    title: "Sandwich attack",
    label: "DOCUMENTED",
    what:
      "Bots watch the mempool, front-run a victim swap to move price, then back-run it. Literature example: bot profit 0.106 tokens; victim receives 1% less. ESMA (Jul 2025): sandwich-bot volume is growing on BNB Chain — BlindCross's chain.",
    bc: "Side, tick, size and deposit are encrypted (ebool/euint) until clearing — a searcher cannot see what to front-run. Honest limit: transaction timing and participation remain visible.",
  },
  {
    n: 2,
    group: "mev",
    title: "BSC order-flow architecture",
    label: "DOCUMENTED",
    what:
      "BSC has private order flow: MEV-protected RPC, builder whitelists, short blocks; research on the Binance Builder (2025–2026) traces builder self-arbitrage.",
    bc: "Sealed orders protect order details on every channel — but timing and participation are still observable. Sealing removes the payload, not the metadata.",
  },
  {
    n: 3,
    group: "mev",
    title: "Liquidation sniping",
    label: "DOCUMENTED",
    what:
      "Searchers race to execute undercollateralized liquidations, winning through priority-gas auctions (searcher → builder → proposer on BSC).",
    bc: "Context for BSC's adversarial ordering market. BlindCross orders are deposit-backed commitments inside a sealed auction — there is no visible position state to race on.",
  },
  {
    n: 4,
    group: "mev",
    title: "Mint sniping / gas war",
    label: "GENERAL",
    what: "Bots bump gas to snipe mints and presales; common pattern, no specific incident cited.",
    bc: "Not a BlindCross target (no public mint); listed for completeness of the BSC threat picture.",
  },
  {
    n: 5,
    group: "book",
    title: "Spoofing & layering",
    label: "DOCUMENTED",
    what:
      "Navinder Singh Sarao (CFTC/DOJ): a layering program posted 4–6 jumbo sell orders one price level apart, modified 81,000× on Flash Crash day (6 May 2010) with only 81 lots filled; ~$6.4M profit in 12 days; >$38M sanctions.",
    bc: "There is no visible depth to fake: per-order fields are sealed, the ladder shows aggregate ticks only, and orders lock collateral on submission — no cancel-race geometry.",
  },
  {
    n: 6,
    group: "book",
    title: "Quote stuffing",
    label: "GENERAL",
    what: "Flooding orders and cancels to slow competing systems; common pattern.",
    bc: "Deposit-backed orders plus a fixed window put a real cost on stuffing; clearing is one deterministic pass, not a latency race.",
  },
  {
    n: 7,
    group: "book",
    title: "Wash trading / collusive pairs",
    label: "GENERAL",
    what:
      "Two parties trade back and forth to paint fake volume or price; often precedes delistings or thin-liquidity tokens.",
    bc: "Uniform-price clearing with locked deposits makes wash volume expensive, and post-settlement clearedVolume / buyDemand / sellDemand are auditable on-chain.",
  },
  {
    n: 8,
    group: "auction",
    title: "Shill bidding",
    label: "GENERAL",
    partial: true,
    what: "Seller allies place fake bids to inflate the price; classic where bids are publicly visible.",
    bc: "Sealed bids + one uniform price remove visible-bid inflation — but fake orders from insiders can still influence the clearing outcome. Partial; stated in the limits below.",
  },
  {
    n: 9,
    group: "auction",
    title: "Last-second sniping",
    label: "GENERAL",
    what:
      "Bids placed in the final seconds when other participants cannot react; effective with visible bids plus a fixed deadline.",
    bc: "Bids are sealed and the window is fixed and known upfront (windowEnds guard) — nothing to react to, no surprise deadline.",
  },
  {
    n: 10,
    group: "auction",
    title: "Bid conditioning / bidder collusion",
    label: "GENERAL",
    what:
      "Bidders see (or coordinate on) others' bids and condition their own to win cheaply.",
    bc: "Encrypted bids cannot reference each other: no read path exists before clearing, and buckets become publicly decryptable only at finalize.",
  },
];

const VERIFIED: { claim: string; where: string }[] = [
  {
    claim: "Order details sealed until clearing",
    where: "Order fields are ebool/euint (BlindCrossSession.sol:59–66); the OrderSubmitted event carries no tick or size (:127).",
  },
  {
    claim: "No pre-clearing read path",
    where: "getOrder returns opaque handles; the contract exposes no decrypt function.",
  },
  {
    claim: "Uniform price for every fill",
    where: "One clearingPrice + fillBpsBuy/fillBpsSell per session (:84–86) — every filled order settles at the same price.",
  },
  {
    claim: "Fixed window, no deadline sniping",
    where: "windowEnds = open + windowMinutes (:167); submitOrder guards phase and window (:185–186).",
  },
  {
    claim: "Buckets public only at finalize",
    where: "FHE.makePubliclyDecryptable runs on non-empty buckets during finalize (:276–277).",
  },
  {
    claim: "Aggregate depth only",
    where: "Per-tick buckets are contract-owned (FHE.allowThis :239–240); outsiders see parameters and counts, not the distribution.",
  },
];

const LIMITS: string[] = [
  "Session timing and participant addresses are visible — that is precisely the outsider view. Maker addresses are public by design (Zaku/VeilBid precedent, BlindCrossSession.sol:60).",
  "Confidentiality ≠ anonymity. Encrypted order values do not hide that a transaction happened; off-chain correlation can still narrow behavior.",
  "Security depends on the coprocessor and KMS (Zama). We trust their threshold decryption and key management.",
  "Relayer availability is a dependency. The shared testnet relayer requires retries; production would need dedicated infrastructure.",
  "Testnet ≠ mainnet. Security assumptions on BSC testnet do not transfer to mainnet without re-evaluation.",
  "BSC private order flow means the mempool is not the only surface. MEV-protected RPC and builder channels exist; sealing order details mitigates, but timing and participation remain observable.",
];

const SOURCES: { label: string; url: string }[] = [
  { label: "ethereum.org — Maximal Extractable Value (sandwich mechanics)", url: "https://ethereum.org/developers/docs/mev/" },
  { label: "ESMA — MEV implications for crypto markets (1 Jul 2025, Chart 3: BNB Chain)", url: "https://www.esma.europa.eu/sites/default/files/2025-07/ESMA50-481369926-29744_Maximal_Extractable_Value_Implications_for_crypto_markets.pdf" },
  { label: "CFTC Press 7486-16 — Sarao sanctions >$38M (spoofing)", url: "https://www.cftc.gov/PressRoom/PressReleases/7486-16" },
  { label: "CFTC Complaint (17 Apr 2015) — Sarao layering, $6.4M / 12 days", url: "https://www.cftc.gov/sites/default/files/idc/groups/public/@lrenforcementactions/documents/legalpleading/enfsaraocomplaint041715.pdf" },
  { label: "arXiv 2202.03762 — Eliminating Sandwich Attacks with Game Theory", url: "https://arxiv.org/html/2202.03762v2" },
  { label: "BlockRazor — BSC MEV 101 (searcher/builder/proposer supply chain)", url: "https://blockrazor.io/guide/20250414BSCMEV101/" },
  { label: "arXiv 2602.15395 — MEV in Binance Builder (PBS, private order flow)", url: "https://arxiv.org/html/2602.15395" },
  { label: "ACM — SandWatch: detecting sandwich attacks with dual-task GNN", url: "https://dl.acm.org/doi/10.1145/3787205" },
];

export function ThreatModel() {
  const reduce = useReducedMotion();
  return (
    <section id="threat" aria-labelledby="threat-heading" className="mx-auto w-full max-w-6xl px-5 py-16">
      <motion.div {...(reduce ? {} : CELL(0))}>
        <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.22em] text-accent-dim">Threat model</p>
        <h2 id="threat-heading" className="text-2xl font-semibold tracking-tight sm:text-3xl">
          Sealed bids change the attack surface
        </h2>
        <p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted">
          BlindCross is a confidential call auction on BNB Smart Chain (testnet). Orders are encrypted end to
          end; only the clearing result becomes public. Below: the attack patterns that matter for this design,
          what the design mitigates, and — stated plainly — what it cannot.
        </p>
      </motion.div>

      {GROUPS.map((g) => (
        <div key={g.key} className="mt-10">
          <motion.h3
            {...(reduce ? {} : CELL(0))}
            className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted"
          >
            {g.name}
          </motion.h3>
          <div className="mt-3 grid gap-3 lg:grid-cols-2">
            {PATTERNS.filter((p) => p.group === g.key).map((p, i) => (
              <motion.div key={p.n} {...(reduce ? {} : CELL(i * 0.05))} className="rounded-md border border-ink-700 bg-ink-900 p-5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs text-muted">{String(p.n).padStart(2, "0")}</span>
                  <h4 className="text-sm font-semibold">{p.title}</h4>
                  <Badge tone={p.label === "DOCUMENTED" ? "accent" : "muted"}>[{p.label}]</Badge>
                  {p.partial && <Badge tone="sell">partial — see limits</Badge>}
                </div>
                <p className="mt-2 text-sm leading-relaxed text-muted">{p.what}</p>
                <p className="mt-3 border-t border-ink-700 pt-2 text-[13px] leading-relaxed">
                  <span className="font-semibold text-accentText">BlindCross: </span>
                  {p.bc}
                </p>
              </motion.div>
            ))}
          </div>
        </div>
      ))}

      <motion.div {...(reduce ? {} : CELL(0))} className="mt-10 rounded-md border-l-2 border-accent bg-ink-900 p-5">
        <p className="text-sm leading-relaxed">
          <span className="font-semibold text-accentText">The strongest argument: </span>
          shill bidding, last-second sniping and bid conditioning only exist because bids are visible.
          Encryption deletes the information — nobody can react to, snipe, or condition on another
          participant&apos;s order before clearing.
        </p>
      </motion.div>

      <div className="mt-10">
        <motion.h3 {...(reduce ? {} : CELL(0))} className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted">
          Mitigations, verified against the contract
        </motion.h3>
        <div className="mt-3 rounded-md border border-ink-700 bg-ink-900">
          {VERIFIED.map((v, i) => (
            <motion.div
              key={v.claim}
              {...(reduce ? {} : CELL(i * 0.04))}
              className={`grid gap-1 p-4 sm:grid-cols-[220px_1fr] sm:gap-4 ${i > 0 ? "border-t border-ink-700" : ""}`}
            >
              <p className="text-[13px] font-semibold">{v.claim}</p>
              <p className="font-mono text-[12px] leading-relaxed text-muted">{v.where}</p>
            </motion.div>
          ))}
        </div>
      </div>

      <div className="mt-10">
        <motion.h3 {...(reduce ? {} : CELL(0))} className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted">
          Limits, stated honestly
        </motion.h3>
        <motion.ol {...(reduce ? {} : CELL(0.05))} className="mt-3 space-y-2 rounded-md border border-ink-700 bg-ink-900 p-5">
          {LIMITS.map((l, i) => (
            <li key={i} className="flex gap-3 text-[13px] leading-relaxed text-muted">
              <span className="font-mono text-accentText">{String(i + 1).padStart(2, "0")}</span>
              <span>{l}</span>
            </li>
          ))}
        </motion.ol>
        <p className="mt-3 text-[12px] leading-relaxed text-muted">
          <span className="font-mono">[OBSERVED]</span> entries — practitioner field notes — will be added as
          they are provided. Nothing on this page is anecdotal unless labeled; every{" "}
          <span className="font-mono">[DOCUMENTED]</span> claim carries a source below.
        </p>
      </div>

      <div className="mt-10 border-t border-ink-700 pt-4">
        <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted">
          Sources (accessed 19 Dec 2026)
        </p>
        <ol className="mt-2 grid gap-1 text-[12px] text-muted sm:grid-cols-2">
          {SOURCES.map((s, i) => (
            <li key={s.url}>
              <span className="font-mono">[{i + 1}]</span>{" "}
              <a
                href={s.url}
                target="_blank"
                rel="noreferrer"
                className="underline decoration-ink-700 underline-offset-2 transition-colors hover:text-accentText"
              >
                {s.label}
              </a>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}