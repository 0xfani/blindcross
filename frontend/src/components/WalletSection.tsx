import { useEffect, useMemo, useState } from "react";
import { ethers } from "ethers";
import { ACME_ADDR, CUSDC_MOCK, USDC_MOCK, rpcProvider } from "../lib/chain";
import { makeSdk } from "../lib/fhe";
import { readConfidentialBalance } from "../lib/reads";
import { fmtAddr } from "../lib/format";
import { TxList } from "./Receipts";
import { Btn } from "./ui";
import type { Auction } from "./useAuction";

const usdc = new ethers.Contract(USDC_MOCK, ["function balanceOf(address) view returns (uint256)"], rpcProvider);
const status = (handle: string) => handle === ethers.ZeroHash ? "Not funded" : "Sealed";

export function useFunds({ wallet, receipts, busy }: Auction) {
  const [balances, setBalances] = useState<{ gas: string; cash: bigint; shield: string; asset: string }>();
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const [pending, setPending] = useState<`0x${string}` | null>(null);
  const token = useMemo(() => wallet && makeSdk(wallet.signer).createWrappedToken(CUSDC_MOCK), [wallet]);
  useEffect(() => {
    if (!wallet || !token || busy) return;
    let live = true;
    const owner = wallet.address;
    token.getPendingUnshield().then(hash => { if (live) setPending(hash); }).catch(() => {});
    Promise.all([rpcProvider.getBalance(owner), usdc.balanceOf(owner),
      readConfidentialBalance(CUSDC_MOCK, owner), readConfidentialBalance(ACME_ADDR, owner)])
      .then(([gas, cash, shield, asset]) => {
        if (!live) return;
        setBalances({ gas: Number(ethers.formatEther(gas)).toFixed(4), cash, shield: status(shield), asset: status(asset) });
        setFailed(false);
      }).catch(() => { if (live) { setBalances(undefined); setFailed(true); } });
    return () => { live = false; };
  }, [wallet, token, receipts, busy, revision]);
  return { balances, token, failed, pending, refresh: () => setRevision(v => v + 1) };
}

type Props = { auction: Auction; funds: ReturnType<typeof useFunds> };
export function Balances({ auction: { wallet }, funds: { balances, failed, refresh } }: Props) {
  return <section className="panel space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-semibold">Wallet balances</h2>
      {wallet && <button onClick={refresh} className="num text-xs text-accentText">{fmtAddr(wallet.address)} · Refresh</button>}
    </div>
    <div className="grid grid-cols-2 gap-3 text-xs">
      <div className="rounded-lg bg-ink-950 p-3"><p className="text-muted">Public · USDCMock</p>
        <p className="num my-2 text-lg font-bold">{balances ? ethers.formatUnits(balances.cash, 6) : "—"}</p>
        <p className="num">{balances?.gas ?? "—"} tBNB</p></div>
      <div className="rounded-lg bg-accent/10 p-3"><p className="text-muted">Shielded · cUSDCMock</p>
        <p className="num my-2 text-lg font-bold text-accentText">{balances?.shield ?? "—"}</p>
        <p className="num">ACME · {balances?.asset ?? "—"}</p></div>
    </div>
    <p className="text-xs text-muted">{!wallet ? "Connect your wallet on BSC Testnet. Get tBNB for gas from the official BNB Chain faucet." : failed ? "Balance read failed. Refresh to retry." : "A sealed balance may be zero. Only the holder can check the amount."}</p>
  </section>;
}

export function WalletSection({ auction, funds }: Props) {
  const { wallet, busy, run, record, setStage, receipts } = auction;
  const { token, pending, balances } = funds;
  const [input, setInput] = useState("");
  const [wrap, setWrap] = useState(true);
  const [unlimited, setUnlimited] = useState(false);
  const amount = /^\d{1,14}(\.\d{1,6})?$/.test(input) ? ethers.parseUnits(input, 6) : 0n;
  const tooMuch = wrap && balances && amount > balances.cash;
  const invalid = amount <= 0n || amount >= 2n ** 64n || !!tooMuch;
  function convert(resume = false) {
    if (!token || !wallet || (!resume && invalid)) return;
    const label = resume || !wrap ? "Unwrap" : "Wrap";
    return run(`${label} · confirm in wallet…`, async () => {
      const owner = ethers.getAddress(wallet.address) as `0x${string}`;
      if ((await token.underlying()).toLowerCase() !== USDC_MOCK.toLowerCase()) throw new Error("Wrong token");
      const steps = {
        onUnwrapSubmitted: (hash: string) => record("Unwrap request sent", { hash }),
        onFinalizing: () => setStage("Finalizing unwrap…"),
      };
      const result = resume && pending ? await token.resumeUnshield(pending, steps)
        : wrap ? await token.shield(amount, {
          approvalStrategy: await token.allowance(owner) >= amount ? "skip" : unlimited ? "max" : "exact",
          onApprovalSubmitted: hash => record("Approval sent", { hash }),
          onShieldSubmitted: () => setStage("Waiting for wrap confirmation…"),
        }) : await token.unshield(amount, steps);
      const rc = await wallet.provider.waitForTransaction(result.txHash, 1, 120000);
      if (rc?.status !== 1) throw new Error("Not confirmed");
      record(label, { hash: result.txHash, gasUsed: rc.gasUsed.toString() });
      setInput("");
    });
  }
  return <>
    <Balances auction={auction} funds={funds} />
    <section className="panel space-y-4">
      <div className="flex gap-2">{[true, false].map(v => <button className="choice" key={String(v)} disabled={busy}
        aria-pressed={wrap === v} onClick={() => setWrap(v)}>{v ? "Wrap" : "Unwrap"}</button>)}</div>
      <label className="block text-sm">{wrap ? "USDCMock → cUSDCMock" : "cUSDCMock → USDCMock"}
        <input className="field mt-2 block w-full" inputMode="decimal" placeholder="0.00" value={input} disabled={busy}
          onChange={e => setInput(e.target.value)} /></label>
      <p className="text-xs text-muted">Conversion amounts are public. Use up to six decimals. {wrap ? "Existing allowance is reused. Otherwise approve the exact amount or opt in below." : "Unwrapping requires a request and a separate finalization."}</p>
      {wrap && <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={unlimited} disabled={busy}
        onChange={e => setUnlimited(e.target.checked)} />One-time unlimited USDCMock approval for this wrapper</label>}
      {tooMuch && <p className="text-sm text-sell">Insufficient public USDCMock.</p>}
      <Btn disabled={!wallet || busy || invalid || (!wrap && !!pending)} onClick={() => convert()}>{wrap ? "Wrap USDCMock" : "Unwrap cUSDCMock"}</Btn>
      {pending && <Btn variant="ghost" disabled={busy} onClick={() => convert(true)}>Resume unwrap</Btn>}
    </section>
    <h2 className="font-semibold">Recent shield activity · this connection</h2>
    <TxList rows={receipts.filter(r => /^(Wrap|Unwrap|Approval)/.test(r.label)).slice(0, 5)} insider={false} />
  </>;
}
