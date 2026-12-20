// #15 No-wallet demo mode — the full flow on VERIFIED E2E data (real tx
// hashes, real makers, real timing; seeded from e2e-report.json, commit
// d319ba9). The reveal is LIVE: bucketHandles read from RPC + public KMS
// decrypt via a throwaway signer — no wallet, no funds (SealedClear /
// CipherOdds pattern per BRIEF #15).
import { useEffect, useState } from "react";
import { ethers } from "ethers";
import { demo, sessionBySid } from "../lib/demo";
import { computeClearing } from "../lib/clearing";
import { makeSdk, decryptBuckets, decryptedToArrays } from "../lib/fhe";
import { readBucketHandles } from "../lib/reads";
import { RPC, SESSION_ADDR, phaseName } from "../lib/chain";
import { fmtUtc, fmtPrice } from "../lib/format";
import { Badge } from "./ui";
import { TickLadder, type TickBuckets } from "./TickLadder";
import { ClearingReveal, type RevealData } from "./ClearingReveal";
import { TxList, ProofBundle, ViewToggle, type TxRow } from "./Receipts";

const SIDS = [3, 4];
const liveArchive = SESSION_ADDR.toLowerCase() === demo.contracts.session.toLowerCase();

const LIFE_KEYS: [string, string][] = [
  ["openSession", "openSession"],
  ["closeSession", "closeSession"],
  ["finalizeClearing", "finalizeClearing"],
  ["sweepResidual", "sweepResidual"],
];

export function DemoSection() {
  const [sid, setSid] = useState(3);
  const [handles, setHandles] = useState<string[] | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [revealing, setRevealing] = useState(false);
  const [buckets, setBuckets] = useState<TickBuckets[] | null>(null);
  const [revealData, setRevealData] = useState<RevealData | null>(null);
  const [matched, setMatched] = useState<boolean | null>(null);
  const [proof, setProof] = useState<string | null>(null);
  const [decMs, setDecMs] = useState<number | null>(null);
  const [insider, setInsider] = useState(false); // #13 — outsider first, honestly

  const sess = sessionBySid(sid);

  useEffect(() => {
    let live = true;
    setBuckets(null);
    setRevealData(null);
    setMatched(null);
    setProof(null);
    setDecMs(null);
    setLoadErr(null);
    setHandles(null);
    if (!sess || !liveArchive) return;
    readBucketHandles(sess.sid)
      .then((h) => {
        if (live) setHandles(h);
      })
      .catch((e) => {
        if (live) setLoadErr("Archived handles unavailable. Check the testnet connection.");
      });
    return () => {
      live = false;
    };
    // sess derives from sid; re-run on session switch only.
  }, [sid]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!sess) return null;

  const info = sess.chainInfo; // 14 public getSessionInfo fields
  const numTicks = Number(info[4]);
  const minPrice = BigInt(info[5]);
  const priceStep = BigInt(info[6]);
  const windowEnds = Number(info[7]);

  async function reveal() {
    if (!sess) return;
    setRevealing(true);
    setLoadErr(null);
    try {
      const t0 = performance.now();
      // Throwaway signer — public decrypt path only, zero funds, no private
      // key material anywhere (BRIEF §5).
      const provider = new ethers.JsonRpcProvider(RPC);
      const ephemeral = ethers.Wallet.createRandom().connect(provider);
      const sdk = makeSdk(ephemeral);
      const dec = await decryptBuckets(sdk, sess.sid);
      const ms = Math.round(performance.now() - t0);
      const { buys, sells } = decryptedToArrays(dec.handles, dec.clearValues);
      const cl = computeClearing(numTicks, minPrice, priceStep, buys, sells);
      const cc = sess.contractClearing;
      const isMatch =
        String(cl.tStar) === String(cc.tStar) &&
        cl.price.toString() === cc.price &&
        cl.volume.toString() === cc.volume &&
        cl.bpsBuy.toString() === cc.bpsBuy &&
        cl.bpsSell.toString() === cc.bpsSell;
      setBuckets(
        Array.from({ length: numTicks }, (_, t) => ({
          buy: buys[t] ?? 0n,
          sell: sells[t] ?? 0n,
        })),
      );
      setRevealData({
        tick: cl.tStar,
        price: cl.price,
        volume: cl.volume,
        bpsBuy: cl.bpsBuy,
        bpsSell: cl.bpsSell,
      });
      setMatched(isMatch);
      setProof(dec.decryptionProof);
      setDecMs(ms);
    } catch (e) {
      setLoadErr("Public decryption failed. Try again later.");
    } finally {
      setRevealing(false);
    }
  }

  const orderRows: TxRow[] = sess.orders
    .filter((o) => o.tx)
    .map((o, i) => ({
      label: `order #${i}`,
      tx: o.tx as string,
      from: o.maker,
      gasUsed: o.gasUsed,
      timestamp: o.timestamp,
      detail: (
        <span className={`num text-xs font-semibold ${o.isBuy ? "text-buy" : "text-sell"}`}>
          {o.isBuy ? "BUY" : "SELL"} {o.lots} lots @ t{o.tick} ·{" "}
          {fmtPrice(minPrice + BigInt(o.tick) * priceStep)}
        </span>
      ),
    }));

  const claimRows: TxRow[] = sess.claims
    .filter((c) => c.tx)
    .map((c) => ({
      label: `claim · order #${c.orderIndex}`,
      tx: c.tx as string,
      from: c.maker,
      gasUsed: c.gasUsed,
      timestamp: c.timestamp,
      detail: (
        <span className="num text-xs text-muted">claim confirmed for order #{c.orderIndex}</span>
      ),
    }));

  const lifeRows: TxRow[] = LIFE_KEYS.filter(([k]) => sess.life[k]).map(([k, label]) => ({
    label,
    tx: sess.life[k].tx,
    from: sess.life[k].from,
    gasUsed: sess.life[k].gasUsed,
    timestamp: sess.life[k].timestamp,
  }));

  return (
    <section id="demo" className="mx-auto w-full max-w-6xl px-5 py-16">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-accent-dim">
          Demo · no wallet needed
        </p>
        <ViewToggle insider={insider} onChange={setInsider} />
      </div>
      <h2 className="text-2xl font-bold tracking-tight text-paper min-[960px]:text-3xl">
        Run a settled auction — with real testnet data.
      </h2>
      <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
        Sessions #3 and #4 ran end-to-end on BSC testnet. Every hash below is real and
        verifiable on the explorer. {liveArchive ? "The public KMS reveal uses no funds or connected wallet." : "Archive only: the selected deployment differs from the original contract."}
      </p>

      <div className="mt-6 flex flex-wrap items-center gap-2">
        {SIDS.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setSid(s)}
            disabled={revealing}
            className={`rounded-sm border px-4 py-1.5 text-xs font-bold transition-colors ${
              sid === s
                ? "border-accent bg-accent/10 text-accentText"
                : "border-ink-600 text-muted hover:text-paper"
            }`}
          >
            Session #{s}
          </button>
        ))}
        <Badge tone="muted">phase {phaseName(Number(info[0]))}</Badge>
        <span className="num text-[11px] text-muted">
          window closed {fmtUtc(windowEnds)} · {sess.orders.length} orders ·{" "}
          {sess.claims.length} claims
        </span>
      </div>

      <div className="mt-6 grid gap-4 min-[960px]:grid-cols-[1.05fr_1fr]">
        <div className="min-w-0 space-y-5">
          <div className="rounded-md border border-ink-700 bg-ink-900 p-5">
            <p className="mb-4 min-h-6 text-[11px] font-medium uppercase tracking-[0.18em] text-muted">
              Order timeline — {insider ? "participant view" : "outsider view (explorer-level)"}
            </p>
            {/* key={sid}: switching sessions remounts the lists so the row
                stagger (DIRECTIVE #4 item 3) replays on content swap. */}
            <TxList key={sid} rows={orderRows} insider={insider} />
          </div>
          <div>
            <p className="mb-2 text-[11px] font-medium uppercase tracking-[0.18em] text-muted">
              Settlement claims
            </p>
            <TxList key={sid} rows={claimRows} insider={insider} />
          </div>
          <div>
            <p className="mb-2 text-[11px] font-medium uppercase tracking-[0.18em] text-muted">
              Session lifecycle
            </p>
            <TxList key={sid} rows={lifeRows} insider={insider} />
          </div>
          <p className="text-[11px] leading-relaxed text-muted">
            Honest note: the E2E harness used throwaway test keys, so per-order amounts
            appear in participant view from the published test fixture, not live wallet data.
          </p>
        </div>

        <div className="min-w-0 self-start space-y-4 lg:sticky lg:top-4">
          <TickLadder
            numTicks={numTicks}
            minPrice={minPrice}
            priceStep={priceStep}
            handles={handles}
            buckets={buckets}
            clearTick={revealData ? revealData.tick : null}
            revealing={revealing}
          />
          {liveArchive && <ClearingReveal key={sid} data={revealData} matched={matched} onReveal={reveal} revealing={revealing} />}
          {loadErr && (
            <p className="rounded-sm border border-sell/40 bg-sell/10 px-3 py-2 text-xs text-sell">
              {loadErr}
            </p>
          )}
          {proof && (
            <ProofBundle
              title="Decryption proof bundle (#14)"
              items={[
                {
                  label: `decryptionProof · decoded live in ${decMs != null ? (decMs / 1000).toFixed(1) : "?"} s`,
                  value: proof,
                },
                {
                  label: "bucket handles (16, interleaved buy/sell per tick)",
                  value: (handles ?? []).join("\n"),
                },
              ]}
            />
          )}
        </div>
      </div>
    </section>
  );
}