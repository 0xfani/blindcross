import { useState } from "react";
import { OrderForm } from "./OrderForm";
import { Btn } from "./ui";
import { legacy, preset, supportsCancel, type Auction, type Order } from "./useAuction";
import type { useFunds } from "./WalletSection";

const filters = ["All", "Sealed", "Filled", "Cancelled"] as const;
export function Orders({ auction: a, funds, tick, onTick, onShield }: {
  auction: Auction; funds: ReturnType<typeof useFunds>; tick: number;
  onTick: (tick: number) => void; onShield: () => void;
}) {
  const [filter, setFilter] = useState<typeof filters[number]>("All");
  const { info, wallet, orders, active, busy, open, replacement } = a;
  const full = !!info && info.orderCount >= 50;
  const reason = !wallet ? "Connect a wallet to trade. Preview only."
    : !info ? "Load or open a session on Overview. Preview only."
    : !orders ? "Order scan required before trading."
    : !open ? "The order window is closed."
    : full ? "This session has reached the 50-order limit."
    : active ? "You already have an active order." : undefined;
  function status(o: Order) {
    if (o.cancelled) return "Cancelled";
    if (!o.claimed) return "Sealed";
    const filled = a.fills[a.key(o.id)];
    return filled === undefined ? "Claimed" : filled ? "Filled" : "Unfilled";
  }
  // The scan includes all of this maker’s IDs, even when a UI filter hides them.
  const cancelledCount = orders?.filter(o => o.cancelled).length ?? 0;
  const limitReached = cancelledCount >= 2;
  const rows = orders?.filter(o => filter === "All" || status(o) === filter);
  function edit(order: Order) {
    if (!window.confirm("Step 1 of 2: cancel this order now? Replacement requires a separate submission and may fail or miss the deadline. Cancellation cannot be undone.")) return;
    a.cancel(order, draft => {
      if (draft) onTick(draft.tick);
      window.scrollTo(0, 0);
    });
  }
  return <>
    <h1 className="text-2xl font-bold">Orders</h1>
    <OrderForm key={replacement?.id ?? "new"} {...(info ?? preset)} tick={tick} onTick={onTick}
      disabled={!!reason} disabledReason={reason} stage={a.stage} onShield={onShield}
      replacement={replacement} unfunded={funds.balances?.shield === "Not funded"}
      checkFunds={wallet && funds.token ? async amount => {
        const balance = await funds.token!.balanceOf(wallet.address as `0x${string}`);
        return balance >= amount;
      } : undefined}
      onSubmit={a.submit} />
    <section className="panel space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Your orders {a.sid && `· #${a.sid}`}</h2>
        {a.sid && <Btn variant="ghost" disabled={busy} onClick={() => a.load(a.sid!)}>Refresh</Btn>}
      </div>
      <div className="flex flex-wrap gap-1">{filters.map(f => <button key={f} className="choice" aria-pressed={filter === f} onClick={() => setFilter(f)}>{f}</button>)}</div>
      {open && a.cancellable && orders && <p className="text-xs text-muted">
        {limitReached ? "Cancellation limit reached. Any remaining or new order in this session cannot be cancelled or edited."
          : `${cancelledCount} of 2 cancellations used in this session. Edit uses one cancellation. Cancelled orders still count toward the 50-slot limit.`}
      </p>}
      {!rows?.length && <p className="text-sm text-muted">{!wallet ? "Connect a wallet to see your orders." : !orders ? "Load a session to read your orders." : filter === "Filled" ? "No privately verified fills." : "No matching orders in this session."}</p>}
      {rows?.map(o => {
        const label = status(o);
        const canCancel = open && a.cancellable && !limitReached && o === active;
        return <div key={o.id} className="flex flex-wrap items-center gap-2 border-t border-ink-700 pt-3 text-sm">
          <span className="num">Order #{o.id}</span>
          <span className={`mr-auto rounded-full px-3 py-1 text-xs font-medium ${label === "Sealed" ? "bg-amber-100 text-amber-900" : label === "Filled" ? "bg-emerald-100 text-emerald-900" : "bg-ink-950 text-muted"}`}>{label}</span>
          {canCancel && <>
            <Btn disabled={busy || full} variant="ghost" onClick={() => edit(o)}>Edit</Btn>
            <Btn disabled={busy} variant="danger" onClick={() => { if (window.confirm(`Cancel order #${o.id}?`)) a.cancel(o); }}>Cancel</Btn>
          </>}
          {info?.phase === 2 && active === o && <Btn disabled={busy} onClick={() => a.claim(o)}>Claim</Btn>}
          {label === "Claimed" && a.drafts[a.key(o.id)] && <Btn disabled={busy} variant="ghost" onClick={() => a.verify(o)}>Verify fill privately</Btn>}
        </div>;
      })}
      <p className="text-xs leading-relaxed text-muted">Claimed does not mean filled. Filled requires a private check of accepted size against the clearing result for an order submitted during this connection. Other claims remain unverified.</p>
      {(!supportsCancel || (orders && !a.cancellable)) && <p className="text-xs text-muted">{legacy ? "Legacy deployment #3" : "Current contract"} · Cancel and Edit unavailable.</p>}
    </section>
  </>;
}
