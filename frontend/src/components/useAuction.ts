import { useEffect, useRef, useState } from "react";
import { ethers } from "ethers";
import { ACME_ADDR, CUSDC_MOCK, SESSION_ADDR, rpcProvider } from "../lib/chain";
import { demo } from "../lib/demo";
import abi from "../lib/BlindCrossSession.json";
import { readSessionInfo, readBucketHandles, type SessionInfo } from "../lib/session";
import { claimOrderTx, closeSessionTx, decryptBuckets, encryptOrder,
  ensureOperator, finalizeClearingTx, makeSdk, openSessionTx, submitOrderTx } from "../lib/fhe";
import { computeClearing, packWords } from "../lib/clearing";
import type { WalletState } from "../lib/wallet";
import type { TxRow } from "./Receipts";
import type { TickBuckets } from "./TickLadder";

export const DEFAULT_SESSION = 1;
export const preset = { numTicks: 8, minPrice: 1000000n, priceStep: 100000n };
const session = new ethers.Contract(SESSION_ADDR, abi, rpcProvider);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
export const legacy = same(SESSION_ADDR, demo.contracts.session);
export const supportsCancel = !legacy && session.interface.hasFunction("cancelOrder") &&
  session.interface.getFunction("getOrder")?.outputs[5]?.name === "cancelled";

export interface Draft { side: "buy" | "sell"; tick: number; lots: bigint }
export interface Order { id: number; claimed: boolean; cancelled: boolean; size: `0x${string}` }

// The selector is unchanged. Decode the actual return length, not the bundled
// ABI: during rollout that ABI can be one deployment ahead of the RPC.
async function scan(sid: number, count: number, owner: string) {
  const orders: Order[] = [];
  let cancellable = supportsCancel;
  await Promise.all(Array.from({ length: count }, async (_, id) => {
    const data = session.interface.encodeFunctionData("getOrder", [sid, id]);
    const raw = await rpcProvider.call({ to: SESSION_ADDR, data });
    const words = ethers.dataLength(raw) / 32;
    if (words !== 5 && words !== 6) throw new Error("Unexpected order format");
    if (words === 5) cancellable = false;
    const types = ["address", "bytes32", "bytes32", "bytes32", "bool", "bool"];
    const [maker, , size, , claimed, cancelled] = ethers.AbiCoder.defaultAbiCoder().decode(types.slice(0, words), raw);
    if (same(maker, owner)) orders.push({ id, claimed, cancelled: cancelled ?? false, size });
  }));
  return { orders: orders.sort((a, b) => b.id - a.id), cancellable };
}

export type Auction = ReturnType<typeof useAuction>;
export function useAuction(wallet: WalletState | null) {
  const [sid, setSid] = useState<number | null>(null);
  const [info, setInfo] = useState<SessionInfo | null>(null);
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [cancellable, setCancellable] = useState(false);
  const [handles, setHandles] = useState<string[] | null>(null);
  const [buckets, setBuckets] = useState<TickBuckets[] | null>(null);
  const [matched, setMatched] = useState<boolean | null>(null);
  const [stage, setStage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [receipts, setReceipts] = useState<TxRow[]>([]);
  const [proofs, setProofs] = useState<{ label: string; value: string }[]>([]);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [replacement, setReplacement] = useState<{ id: number; draft?: Draft }>();
  const [fills, setFills] = useState<Record<string, boolean>>({});
  const [now, setNow] = useState(Date.now);
  const runSeq = useRef(0);
  const refreshSeq = useRef(0);
  const running = useRef(false);
  const selected = useRef<number | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => { mounted.current = false; clearInterval(timer); };
  }, []);
  const open = info?.phase === 0 && now < info.windowEnds * 1000;
  const busy = stage !== null;
  const active = orders?.find(o => !o.claimed && !o.cancelled);
  const key = (id: number) => `${sid}:${id}`;

  function record(label: string, r: { hash: string; gasUsed?: string | null }) {
    setReceipts(rows => [{ label, tx: r.hash, gasUsed: r.gasUsed, timestamp: Math.floor(Date.now()/1000) }, ...rows]);
  }
  async function run(label: string, task: () => Promise<void>, exclusive = false) {
    // busy is render-time state; the ref closes the same-tick gap where two
    // invocations pass the gate before React re-renders. Read-only runs stay
    // concurrent (runSeq/refreshSeq discard stale results); mutating runs are
    // exclusive so a double tap can never broadcast twice.
    if (busy || (exclusive && running.current)) return;
    if (exclusive) running.current = true;
    const request = ++runSeq.current;
    setError(null);
    setStage(label);
    try { await task(); }
    catch { if (request === runSeq.current) setError("Could not complete the request. Check wallet activity and refresh before retrying."); }
    finally { if (request === runSeq.current) setStage(null); if (exclusive) running.current = false; }
  }
  async function refresh(id: number, select = false) {
    // A transaction may finish after the user has selected another session.
    if (!mounted.current || (!select && selected.current !== id)) return;
    const sequence = ++refreshSeq.current;
    const current = () => mounted.current && sequence === refreshSeq.current;
    const switched = selected.current !== id;
    selected.current = id;
    setSid(id);
    setInfo(null);
    setOrders(null);
    setHandles(null);
    setCancellable(false);
    if (switched) { setMatched(null); setBuckets(null); setReplacement(undefined); }
    let next: SessionInfo;
    try { next = await readSessionInfo(id); }
    catch (error) { if (current()) throw error; return; }
    if (!current()) return;
    if (!same(next.asset, ACME_ADDR) || !same(next.paymentToken, CUSDC_MOCK)) {
      setError("Unsupported pair. Load an ACME / cUSDCMock session.");
      return;
    }
    setInfo(next);
    await Promise.all([
      readBucketHandles(id).then(result => {
        if (current()) setHandles(result);
      }).catch(() => { if (current()) setHandles(null); }),
      wallet && scan(id, next.orderCount, wallet.address).then(result => {
        if (!current()) return;
        setOrders(result.orders);
        setCancellable(result.cancellable);
      }).catch(() => {
        if (current()) setError("Order scan unavailable. Reload the session before trading.");
      }),
    ]);
  }
  function load(id: number) {
    return run("Reading session…", async () => {
      try { await refresh(id, true); }
      catch { setError("Cannot read this session. Check the ID and testnet connection."); }
    });
  }
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void load(DEFAULT_SESSION);
  }, []);

  function create(minutes: number) {
    return run("Opening session…", async () => {
      if (!wallet) return;
      const r = await openSessionTx(wallet.signer, ACME_ADDR, CUSDC_MOCK, preset.numTicks, preset.minPrice, preset.priceStep, minutes);
      record("Open session", r);
      if (r.sid < 1) throw new Error("Missing session ID");
      if (selected.current === sid) await refresh(r.sid, true);
    }, true);
  }
  function close() {
    return run("Closing session…", async () => {
      if (!wallet || !sid || info?.phase !== 0 || open) return;
      record("Close session", await closeSessionTx(wallet.signer, sid));
      await refresh(sid);
    }, true);
  }
  function reveal(finalize: boolean) {
    return run("Decrypting public aggregates…", async () => {
      if (!sid || !info || info.phase < 1) return;
      const sdk = makeSdk(ethers.Wallet.createRandom().connect(rpcProvider));
      const dec = await decryptBuckets(sdk, sid);
      if (dec.buys.length !== info.numTicks || dec.sells.length !== info.numTicks)
        throw new Error("Incomplete aggregate result");
      const { buys, sells } = dec;
      const cl = computeClearing(info.numTicks, info.minPrice, info.priceStep, buys, sells);
      const packed = packWords(dec.handles, dec.clearValues);
      setBuckets(buys.map((buy, i) => ({ buy, sell: sells[i] })));
      setProofs(p => [...p, { label: `Session ${sid} · decryption proof`, value: dec.decryptionProof },
        { label: `Session ${sid} · aggregate payload`, value: packed }]);
      if (finalize && wallet && info.phase === 1 && mounted.current) {
        setStage("Finalizing clearing…");
        record("Finalize clearing", await finalizeClearingTx(wallet.signer, sid, packed, dec.decryptionProof));
        await refresh(sid);
      }
      const after = await readSessionInfo(sid);
      if (after.phase >= 2) setMatched(Number(cl.tStar) === after.clearingTick && cl.price === after.clearingPrice &&
        cl.volume === after.clearedVolume && cl.bpsBuy === after.fillBpsBuy && cl.bpsSell === after.fillBpsSell);
    }, true);
  }
  function submit(side: Draft["side"], tick: number, lots: bigint) {
    return run("Checking token operators…", async () => {
      if (!wallet || !sid || !info || !open || active || !orders || info.orderCount >= 50) return;
      for (const hash of await ensureOperator(wallet.signer, ACME_ADDR, CUSDC_MOCK)) record("Approve operator", { hash });
      if (!mounted.current) return;
      setStage("Encrypting in browser…");
      const enc = await encryptOrder(makeSdk(wallet.signer), wallet.address, side === "buy", tick, lots);
      if (!mounted.current || Date.now() >= info.windowEnds * 1000) throw new Error("Window closed");
      setStage("Submitting encrypted order…");
      const r = await submitOrderTx(wallet.signer, sid, enc);
      setReplacement(undefined);
      record(`Submit · session ${sid}`, r);
      setProofs(p => [...p, { label: `Session ${sid} · input proof`, value: enc.inputProof }]);
      // Bind local-only input to the actual mined ID, never to a predicted index.
      const rc = await wallet.provider.getTransactionReceipt(r.hash).catch(() => null);
      for (const log of rc?.logs ?? []) {
        if (!same(log.address, SESSION_ADDR)) continue;
        const event = session.interface.parseLog(log);
        if (event?.name === "OrderSubmitted" && Number(event.args[0]) === sid && same(event.args[2], wallet.address)) {
          const k = key(Number(event.args[1]));
          setDrafts(prev => ({ ...prev, [k]: { side, tick, lots } }));
        }
      }
      await refresh(sid);
    }, true);
  }
  function cancel(order: Order, afterCancel?: (draft?: Draft) => void) {
    return run("Cancelling order…", async () => {
      if (!wallet || !sid || !cancellable || !open || active !== order) return;
      const contract = new ethers.Contract(SESSION_ADDR, abi, wallet.signer);
      const tx = await contract.cancelOrder(sid, order.id);
      const rc = await tx.wait();
      if (rc?.status !== 1) throw new Error("Cancellation failed");
      record(`Cancel #${order.id}`, { hash: tx.hash, gasUsed: rc.gasUsed.toString() });
      if (mounted.current && afterCancel) {
        const draft = drafts[key(order.id)];
        setReplacement({ id: order.id, draft });
        afterCancel(draft);
      }
      await refresh(sid);
    }, true);
  }
  function claim(order: Order) {
    return run("Claiming settlement…", async () => {
      if (!wallet || !sid || info?.phase !== 2 || active !== order) return;
      record(`Claim #${order.id}`, await claimOrderTx(wallet.signer, sid, order.id));
      await refresh(sid);
    }, true);
  }
  // A claim alone proves nothing about execution. Check the maker's accepted
  // (not requested) size privately, then mirror the contract's integer rounding.
  function verify(order: Order) {
    return run("Checking fill privately…", async () => {
      const k = key(order.id);
      const draft = drafts[k];
      if (!wallet || !sid || !draft || !order.claimed || order.cancelled || !info || info.phase < 2) return;
      const values = await makeSdk(wallet.signer).decryption.decryptValues([
        { encryptedValue: order.size, contractAddress: SESSION_ADDR },
      ]);
      const size = values[order.size.toLowerCase() as `0x${string}`] ?? values[order.size];
      if (size === undefined) throw new Error("Missing accepted size");
      const accepted = BigInt(String(size));
      const buy = draft.side === "buy";
      const crosses = buy ? draft.tick >= info.clearingTick : draft.tick <= info.clearingTick;
      const bps = buy ? info.fillBpsBuy : info.fillBpsSell;
      let filled = accepted * bps / 10000n > 0n;
      if (!legacy && session.interface.hasFunction("getDemand")) {
        const [bids, asks] = await session.getDemand(sid);
        const demand = BigInt(buy ? bids : asks);
        // Receipts round down: buyers receive assetOut, sellers receive cashOut.
        const unit = buy ? 1_000_000n : info.clearingPrice;
        const payout = demand > 0n ? accepted * unit * info.clearedVolume / demand : 0n;
        filled = payout > 0n;
      }
      setFills(prev => ({ ...prev, [k]: crosses && filled }));
    });
  }
  return { wallet, sid, info, orders, cancellable, active, stage, busy, error, receipts, proofs, open,
    handles, buckets, matched, load, create, close, reveal, submit, cancel, claim, verify, drafts, fills, key,
    run, record, setStage, replacement };
}