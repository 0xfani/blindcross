// Wallet mode (#9–#12, #14): the full lifecycle from the UI with a real
// wallet — connect, open, order, close, finalize, claim. Needs funding
// (tBNB gas + shielded cUSDCMock); funding is Fani's call (BRIEF §5).
// Injected EIP-1193 only — Reown deferred (projectId = account).
import { useCallback, useEffect, useState } from "react";
import { ethers } from "ethers";
import { readSessionInfo, type SessionInfo } from "../lib/session";
import { readBucketHandles, readOrder, readConfidentialBalance } from "../lib/reads";
import {
  makeSdk,
  encryptOrder,
  decryptBuckets,
  decryptedToArrays,
  submitOrderTx,
  closeSessionTx,
  finalizeClearingTx,
  claimOrderTx,
  openSessionTx,
  ensureOperator,
} from "../lib/fhe";
import { computeClearing, packWords } from "../lib/clearing";
import { ACME_ADDR, CUSDC_MOCK, CHAIN_ID, RPC, rpcProvider, phaseName } from "../lib/chain";
import { fmtUtc } from "../lib/format";
import type { WalletState } from "../lib/wallet";
import { Badge, Btn } from "./ui";
import { Countdown } from "./Countdown";
import { TickLadder, type TickBuckets } from "./TickLadder";
import { ClearingReveal, type RevealData } from "./ClearingReveal";
import { OrderForm } from "./OrderForm";
import { TxList, ProofBundle, type TxRow } from "./Receipts";

export function WalletSection({ wallet }: { wallet: WalletState | null }) {
  const [sidInput, setSidInput] = useState("3");
  const [sid, setSid] = useState<number | null>(null);
  const [info, setInfo] = useState<SessionInfo | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [handles, setHandles] = useState<string[] | null>(null);
  const [buckets, setBuckets] = useState<TickBuckets[] | null>(null);
  const [revealData, setRevealData] = useState<RevealData | null>(null);
  const [matched, setMatched] = useState<boolean | null>(null);
  const [proofItems, setProofItems] = useState<{ label: string; value: string }[]>([]);
  const [stage, setStage] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);
  const [receipts, setReceipts] = useState<TxRow[]>([]);
  const [myOrders, setMyOrders] = useState<{ idx: number; claimed: boolean }[]>([]);
  const [openWindow, setOpenWindow] = useState("10");
  const [balances, setBalances] = useState<{ tbnb: string; acme: string } | null>(null);

  // Directive §5: surface wallet balances in the UI. tBNB is public; the
  // cUSDCMock balance is ERC-7984 confidential — only sealed/empty status
  // is public (a real amount needs the holder's own userDecrypt; we never
  // fabricate or proxy it).
  useEffect(() => {
    if (!wallet) { setBalances(null); return; }
    let live = true;
    (async () => {
      try {
        const t = await rpcProvider.getBalance(wallet.address);
        const h = (await readConfidentialBalance(ACME_ADDR, wallet.address)).toLowerCase();
        if (!live) return;
        setBalances({
          tbnb: Number(ethers.formatEther(t)).toFixed(4),
          acme: h === "0x" + "0".repeat(64) ? "not funded" : "sealed — encrypted",
        });
      } catch {
        if (live) setBalances({ tbnb: "—", acme: "read failed" });
      }
    })();
    return () => { live = false; };
  }, [wallet]);
  const [openBusy, setOpenBusy] = useState(false);

  const wrongChain = wallet !== null && wallet.chainId !== CHAIN_ID;

  const load = useCallback(
    async (s: number) => {
      setLoadErr(null);
      try {
        const i = await readSessionInfo(s);
        setInfo(i);
        setSid(s);
        setBuckets(null);
        setRevealData(null);
        setMatched(null);
        readBucketHandles(s)
          .then(setHandles)
          .catch(() => setHandles(null));
        // Claim scan: maker + claimed are public; amounts stay sealed.
        const mine: { idx: number; claimed: boolean }[] = [];
        const wa = wallet?.address.toLowerCase();
        for (let idx = 0; idx < i.orderCount; idx++) {
          try {
            const o = await readOrder(s, idx);
            if (wa && o.maker.toLowerCase() === wa) mine.push({ idx, claimed: o.claimed });
          } catch {
            /* OrderNotFound — skip */
          }
        }
        setMyOrders(mine);
      } catch (e) {
        setLoadErr(e instanceof Error ? e.message : String(e));
        setInfo(null);
      }
    },
    [wallet],
  );

  function pushReceipt(label: string, r: { hash: string; gasUsed: string | null }) {
    setReceipts((prev) => [
      {
        label,
        tx: r.hash,
        gasUsed: r.gasUsed,
        timestamp: Math.floor(Date.now() / 1000),
      },
      ...prev,
    ]);
  }

  async function submitOrder(side: "buy" | "sell", tick: number, lots: bigint) {
    if (!wallet || sid === null) return;
    setActionErr(null);
    try {
      setStage("Approving session as operator (one-time)…");
      await ensureOperator(wallet.signer, ACME_ADDR, CUSDC_MOCK);
      setStage("Encrypting in browser (~15 s)…");
      const sdk = makeSdk(wallet.signer);
      const enc = await encryptOrder(sdk, wallet.address, side === "buy", tick, lots);
      setStage("Sending transaction…");
      const r = await submitOrderTx(wallet.signer, sid, enc);
      pushReceipt(`submitOrder · ${side.toUpperCase()} ${lots} lots @ t${tick}`, r);
      setProofItems((p) => [
        ...p,
        { label: `inputProof · ${side} t${tick} ${lots} lots`, value: enc.inputProof },
      ]);
      await load(sid);
    } catch (e) {
      setActionErr(e instanceof Error ? e.message : String(e));
    } finally {
      setStage(null);
    }
  }

  async function close() {
    if (!wallet || sid === null) return;
    setActionErr(null);
    try {
      setStage("Sending closeSession…");
      const r = await closeSessionTx(wallet.signer, sid);
      pushReceipt("closeSession", r);
      await load(sid);
    } catch (e) {
      setActionErr(e instanceof Error ? e.message : String(e));
    } finally {
      setStage(null);
    }
  }

  async function finalize() {
    if (!wallet || sid === null || !info) return;
    setActionErr(null);
    try {
      // Public decrypt path with a throwaway signer — same as demo mode.
      setStage("Decrypting buckets (public KMS)…");
      const provider = new ethers.JsonRpcProvider(RPC);
      const ephemeral = ethers.Wallet.createRandom().connect(provider);
      const sdk = makeSdk(ephemeral);
      const dec = await decryptBuckets(sdk, sid);
      const { buys, sells } = decryptedToArrays(dec.handles, dec.clearValues);
      const cl = computeClearing(info.numTicks, info.minPrice, info.priceStep, buys, sells);
      const packed = packWords(dec.handles, dec.clearValues);
      setStage("Sending finalizeClearing…");
      const r = await finalizeClearingTx(wallet.signer, sid, packed, dec.decryptionProof);
      pushReceipt("finalizeClearing", r);
      setProofItems((p) => [
        ...p,
        { label: "decryptionProof", value: dec.decryptionProof },
        { label: "packed cleartext payload", value: packed },
      ]);
      setBuckets(
        Array.from({ length: info.numTicks }, (_, t) => ({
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
      setStage("Verifying against on-chain clearing…");
      const after = await readSessionInfo(sid);
      setMatched(
        String(cl.tStar) === String(after.clearingTick) &&
          cl.price.toString() === after.clearingPrice.toString() &&
          cl.volume.toString() === after.clearedVolume.toString(),
      );
      setInfo(after);
    } catch (e) {
      setActionErr(e instanceof Error ? e.message : String(e));
    } finally {
      setStage(null);
    }
  }

  async function claim(idx: number) {
    if (!wallet || sid === null) return;
    setActionErr(null);
    try {
      setStage(`Claiming order #${idx}…`);
      const r = await claimOrderTx(wallet.signer, sid, idx);
      pushReceipt(`claimOrder · order #${idx}`, r);
      await load(sid);
    } catch (e) {
      setActionErr(e instanceof Error ? e.message : String(e));
    } finally {
      setStage(null);
    }
  }

  async function openNew() {
    if (!wallet) return;
    setOpenBusy(true);
    setActionErr(null);
    try {
      const r = await openSessionTx(
        wallet.signer,
        ACME_ADDR,
        CUSDC_MOCK,
        8,
        1000000n,
        100000n,
        Number(openWindow) || 10,
      );
      pushReceipt(`openSession · sid ${r.sid} · window ${openWindow} min`, r);
      setSidInput(String(r.sid));
      await load(r.sid);
    } catch (e) {
      setActionErr(e instanceof Error ? e.message : String(e));
    } finally {
      setOpenBusy(false);
    }
  }

  if (!wallet) {
    return (
      <section id="live" className="mx-auto w-full max-w-6xl px-5 py-16">
        <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.22em] text-accent-dim">
          Live mode · wallet
        </p>
        <h2 className="text-2xl font-bold tracking-tight text-paper sm:text-3xl">
          Run the full lifecycle with your own wallet.
        </h2>
        <div className="mt-6 rounded-md border border-ink-700 bg-ink-900 p-6">
          <p className="text-sm leading-relaxed text-muted">
            Connect an injected wallet (MetaMask &amp; friends) on BSC testnet{" "}
            <span className="num text-accentText">chain {CHAIN_ID}</span> from the navbar,
            then: open a session, encrypt and submit an order, close the window,
            finalize clearing, claim your fills. Every step is one transaction.
          </p>
          <ul className="mt-4 space-y-2 text-xs leading-relaxed text-muted">
            <li>
              — <span className="text-paper">Funding required:</span> tBNB for gas
              (~4M gas per order) and shielded cUSDCMock to post size. Funding the
              demo wallet is a separate decision — testnet tBNB comes from the
              official BNB Chain faucet at bnbchain.org.
            </li>
            <li>
              — <span className="text-paper">No wallet?</span> The demo above runs the
              identical flow on verified testnet data.
            </li>
            <li>
              — Reown/WalletConnect is deferred: it needs a project ID (an account),
              which is not created here.
            </li>
          </ul>
        </div>
      </section>
    );
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const canOrder =
    info !== null && info.phase === 0 && nowSec < info.windowEnds && !wrongChain;
  const canClose = info !== null && info.phase === 0 && nowSec >= info.windowEnds;
  const canFinalize = info !== null && info.phase === 1;

  return (
    <section id="live" className="mx-auto w-full max-w-6xl px-5 py-16">
      <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.22em] text-accent-dim">
        Live mode · wallet
      </p>
      <h2 className="text-2xl font-bold tracking-tight text-paper sm:text-3xl">
        Your session, your keys, your fills.
      </h2>

      {balances && (
        <div className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-[12px]">
          <span className="text-muted">
            tBNB <span className="num text-paper">{balances.tbnb}</span>
          </span>
          <span className="text-muted">
            cUSDCMock <span className="num text-paper">{balances.acme}</span>
          </span>
        </div>
      )}

      <div className="mt-6 grid gap-4 lg:grid-cols-[1fr_1.1fr]">
        {/* left: session control */}
        <div className="space-y-4">
          <div className="rounded-md border border-ink-700 bg-ink-900 p-5">
            <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-muted">
              Load session
            </p>
            <div className="mt-3 flex gap-2">
              <input
                value={sidInput}
                onChange={(e) => setSidInput(e.target.value.replace(/\D/g, ""))}
                placeholder="session id"
                className="num w-28 rounded-sm border border-ink-600 bg-ink-950 px-3 py-2 text-sm text-paper"
              />
              <Btn
                variant="ghost"
                disabled={sidInput === "" || stage !== null}
                onClick={() => load(Number(sidInput))}
              >
                Load
              </Btn>
            </div>
            {wrongChain && (
              <p className="mt-3 rounded-sm border border-sell/40 bg-sell/10 px-3 py-2 text-xs text-sell">
                Wallet is on chain {wallet.chainId} — switch to BSC testnet ({CHAIN_ID}).
              </p>
            )}
            {loadErr && (
              <p className="mt-3 rounded-sm border border-sell/40 bg-sell/10 px-3 py-2 text-xs text-sell">
                {loadErr}
              </p>
            )}
            {info && (
              <div className="mt-4 space-y-2 border-t border-ink-700 pt-4 text-xs">
                <div className="flex items-center justify-between">
                  <Badge tone={info.phase === 0 ? "accent" : info.phase === 3 ? "buy" : "muted"}>
                    {phaseName(info.phase)}
                  </Badge>
                  <Countdown windowEnds={info.windowEnds} phase={info.phase} />
                </div>
                <p className="num text-muted">
                  sid {sid} · {info.orderCount} orders · {info.numTicks} ticks ·{" "}
                  {fmtUtc(info.windowEnds)} window end
                </p>
                {info.phase >= 2 && (
                  <p className="num text-accentText">
                    cleared: t*={info.clearingTick} · vol {info.clearedVolume.toString()}
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="rounded-md border border-ink-700 bg-ink-900 p-5">
            <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-muted">
              Open a new session
            </p>
            <p className="mt-2 text-[11px] leading-relaxed text-muted">
              Presets: cUSDCMock pair · 8 ticks · grid 1.0000–1.7000 · step 0.1000.
              Creator = your wallet.
            </p>
            <div className="mt-3 flex items-center gap-2">
              <input
                value={openWindow}
                onChange={(e) => setOpenWindow(e.target.value.replace(/\D/g, ""))}
                className="num w-20 rounded-sm border border-ink-600 bg-ink-950 px-3 py-2 text-sm text-paper"
                aria-label="window minutes"
              />
              <span className="text-xs text-muted">minutes</span>
              <Btn
                variant="ghost"
                disabled={openBusy || wrongChain || stage !== null}
                onClick={openNew}
                className="ml-auto"
              >
                {openBusy ? "Opening…" : "Open session"}
              </Btn>
            </div>
          </div>

          <div>
            <p className="mb-2 text-[11px] font-medium uppercase tracking-[0.18em] text-muted">
              Your receipts (#14)
            </p>
            <TxList rows={receipts} insider />
            {proofItems.length > 0 && (
              <div className="mt-3">
                <ProofBundle title="Proof bundle — inputs & decryptions" items={proofItems} />
              </div>
            )}
          </div>

          {actionErr && (
            <p className="rounded-sm border border-sell/40 bg-sell/10 px-3 py-2 text-xs text-sell">
              {actionErr}
            </p>
          )}
        </div>

        {/* right: book + actions */}
        <div className="space-y-4">
          {info && (
            <>
              <TickLadder
                numTicks={info.numTicks}
                minPrice={info.minPrice}
                priceStep={info.priceStep}
                handles={handles}
                buckets={buckets}
                clearTick={revealData ? revealData.tick : info.phase >= 2 ? info.clearingTick : null}
                onReveal={
                  info.phase >= 1 && !buckets
                    ? async () => {
                        setStage("Decrypting buckets…");
                        try {
                          const provider = new ethers.JsonRpcProvider(RPC);
                          const ephemeral = ethers.Wallet.createRandom().connect(provider);
                          const sdk = makeSdk(ephemeral);
                          const dec = await decryptBuckets(sdk, sid as number);
                          const { buys, sells } = decryptedToArrays(dec.handles, dec.clearValues);
                          setBuckets(
                            Array.from({ length: info.numTicks }, (_, t) => ({
                              buy: buys[t] ?? 0n,
                              sell: sells[t] ?? 0n,
                            })),
                          );
                        } catch (e) {
                          setActionErr(e instanceof Error ? e.message : String(e));
                        } finally {
                          setStage(null);
                        }
                      }
                    : undefined
                }
                revealing={stage === "Decrypting buckets…"}
              />
              <ClearingReveal
                data={
                  revealData ??
                  (info.phase >= 2
                    ? {
                        tick: info.clearingTick,
                        price: info.clearingPrice,
                        volume: info.clearedVolume,
                        bpsBuy: info.fillBpsBuy,
                        bpsSell: info.fillBpsSell,
                      }
                    : null)
                }
                matched={matched}
              />

              {canOrder && (
                <OrderForm
                  numTicks={info.numTicks}
                  minPrice={info.minPrice}
                  priceStep={info.priceStep}
                  disabled={!canOrder || stage !== null}
                  disabledReason={wrongChain ? "Switch network first." : undefined}
                  stage={stage}
                  onSubmit={submitOrder}
                />
              )}

              <div className="flex flex-wrap gap-2">
                {canClose && (
                  <Btn disabled={stage !== null} onClick={close}>
                    {stage === "Sending closeSession…" ? "Closing…" : "Close session"}
                  </Btn>
                )}
                {canFinalize && (
                  <Btn disabled={stage !== null} onClick={finalize}>
                    {stage !== null ? stage : "Finalize clearing"}
                  </Btn>
                )}
              </div>

              {info.phase >= 2 && (
                <div className="rounded-md border border-ink-700 bg-ink-900 p-5">
                  <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-muted">
                    Your orders (#14 claim)
                  </p>
                  {myOrders.length === 0 ? (
                    <p className="mt-2 text-xs text-muted">
                      No orders from this wallet in session {sid}.
                    </p>
                  ) : (
                    <ul className="mt-3 space-y-2">
                      {myOrders.map((o) => (
                        <li
                          key={o.idx}
                          className="flex items-center justify-between gap-3 rounded-sm border border-ink-600 bg-ink-950 px-3 py-2 text-xs"
                        >
                          <span className="num text-paper">order #{o.idx}</span>
                          {o.claimed ? (
                            <Badge tone="buy">claimed</Badge>
                          ) : (
                            <Btn
                              variant="ghost"
                              className="px-3 py-1 text-xs"
                              disabled={stage !== null}
                              onClick={() => claim(o.idx)}
                            >
                              Claim
                            </Btn>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                  <p className="mt-3 text-[11px] leading-relaxed text-muted">
                    Amounts stay sealed until you claim — tick/size/deposit are
                    encrypted handles; only maker and claimed state are public.
                  </p>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
}