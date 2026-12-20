// #11 Order form with dual preview: "what you see" vs "what the chain sees"
// (BRIEF #11). Submit encrypts in-browser (~15 s) then sends one tx — the
// pending stage is explicit because encryption is slow by design.
import { useState } from "react";
import type { Draft } from "./useAuction";
import { Lock } from "./ui";
import { fmtPrice } from "../lib/format";

export function OrderForm({
  numTicks,
  minPrice,
  priceStep,
  disabled,
  disabledReason,
  stage,
  onSubmit,
  tick, onTick, replacement, onShield, checkFunds, unfunded,
}: {
  tick: number;
  onTick: (tick: number) => void;
  replacement?: { draft?: Draft };
  onShield: () => void;
  checkFunds?: (required: bigint) => Promise<boolean>;
  unfunded: boolean;
  numTicks: number;
  minPrice: bigint;
  priceStep: bigint;
  disabled: boolean;
  disabledReason?: string;
  stage: string | null; // pending text while encrypting/sending
  onSubmit: (side: "buy" | "sell", tick: number, lots: bigint) => void;
}) {
  const [side, setSide] = useState<Draft["side"]>(replacement?.draft?.side ?? "buy");
  const [lots, setLots] = useState(replacement ? replacement.draft?.lots.toString() ?? "" : "10");
  const [check, setCheck] = useState<{ amount: bigint; enough: boolean }>();
  const [checking, setChecking] = useState(false);
  const [failed, setFailed] = useState(false);
  const lotsB = /^\d{1,5}$/.test(lots) ? BigInt(lots) : 0n;
  const price = minPrice + BigInt(tick) * priceStep;
  const micro = price * lotsB;
  const whole = micro / 1000000n;
  const frac = (micro % 1000000n).toString().padStart(6, "0");
  const insufficient = side === "buy" && (unfunded || (check?.amount === micro && !check.enough));
  async function checkBalance() {
    if (!checkFunds) return;
    setChecking(true);
    setFailed(false);
    try { setCheck({ amount: micro, enough: await checkFunds(micro) }); }
    catch { setFailed(true); }
    finally { setChecking(false); }
  }

  return (
    <div className="rounded-md border border-ink-700 bg-ink-900 p-5">
      <div className="mb-4 flex items-center justify-between gap-3">
        <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-muted">
          {replacement ? "Edit · 2 of 2 · Submit replacement" : "Place order"}
        </p>
        {stage && <span className="num text-[11px] text-accentText">{stage}</span>}
      </div>

      {disabled && disabledReason && (
        <p className="mb-4 rounded-sm border border-ink-600 bg-ink-950 px-3 py-2 text-xs text-muted">
          {disabledReason}
        </p>
      )}

      {replacement && <p className="mb-3 text-xs">Cancellation confirmed. {replacement.draft ? "Review your previous inputs." : "Original inputs are sealed. Re-enter side, price and size."} Submit separately before the deadline.</p>}
      <div className="grid gap-5 min-[960px]:grid-cols-2">
        {/* controls */}
        <div className="space-y-4">
          <div className="inline-flex rounded-sm border border-ink-600 p-0.5 text-xs">
            {(["buy", "sell"] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setSide(s)}
                className={`rounded-sm px-4 py-1.5 font-bold uppercase transition-colors ${
                  side === s
                    ? s === "buy"
                      ? "bg-buy text-ink-950"
                      : "bg-sell text-ink-950"
                    : "text-muted hover:text-paper"
                }`}
              >
                {s}
              </button>
            ))}
          </div>

          <label className="block text-xs text-muted">
            Tick (price level)
            <select
              value={tick}
              onChange={(e) => onTick(Number(e.target.value))}
              className="num mt-1 w-full rounded-sm border border-ink-600 bg-ink-950 px-3 py-2 text-sm text-paper"
            >
              {Array.from({ length: numTicks }, (_, i) => numTicks - 1 - i).map((t) => (
                <option key={t} value={t}>
                  t{t} · {fmtPrice(minPrice + BigInt(t) * priceStep)}
                </option>
              ))}
            </select>
          </label>

          <label className="block text-xs text-muted">
            Size (lots)
            <input
              type="number"
              min={1}
              max={10000}
              value={lots}
              onChange={(e) => setLots(e.target.value)}
              className="num mt-1 w-full rounded-sm border border-ink-600 bg-ink-950 px-3 py-2 text-sm text-paper"
            />
          </label>

          {side === "buy" && <div className="space-y-2 text-xs text-muted">
            {checkFunds && !unfunded && <button className="text-accentText underline" disabled={checking || micro <= 0n || !!stage} onClick={checkBalance}>
              {checking ? "Checking…" : "Check cUSDC privately (wallet signature)"}</button>}
            {failed && <p>Could not verify balance.</p>}
            <p>{insufficient ? "Insufficient cUSDC. " : check?.amount === micro ? "Sufficient at last check. " : "Need cUSDC? "}
              <button className="font-semibold text-accentText underline" onClick={onShield}>Shield USDC here</button></p>
          </div>}
          <button
            type="button"
            disabled={disabled || stage !== null || checking || insufficient || lotsB <= 0n || lotsB > 10000n}
            onClick={() => onSubmit(side, tick, lotsB)}
            className="w-full rounded-sm bg-accent px-4 py-2.5 text-sm font-bold text-onAccent transition-colors hover:bg-accent-glow disabled:cursor-not-allowed disabled:opacity-40"
          >
            {stage ?? `Submit ${side.toUpperCase()} ${lots || 0} lots`}
          </button>

          <p className="text-[11px] leading-relaxed text-muted">
            One active order per wallet. Allow both token operators on first use.
            Encryption takes about 15 seconds. Insufficient collateral can result in zero accepted lots.
          </p>
        </div>

        {/* dual preview */}
        <div className="grid content-start gap-3">
          <div className="rounded-sm border border-ink-600 bg-ink-950 p-4">
            <p className="text-[10px] uppercase tracking-wider text-muted">What You See</p>
            <p
              className={`num mt-2 text-sm font-bold ${side === "buy" ? "text-buy" : "text-sell"}`}
            >
              {side.toUpperCase()} {lots || 0} lots @ t{tick}
            </p>
            <p className="num mt-1 text-xs text-muted">
              price {fmtPrice(price)} · notional {whole.toString()}.{frac}
            </p>
          </div>

          <div className="rounded-sm border border-accent/30 bg-ink-950 p-4">
            <p className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-accent-dim">
              <Lock size={10} /> What Chain Sees
            </p>
            <ul className="num mt-2 space-y-1 text-xs text-muted">
              <li>ebool · side → sealed handle</li>
              <li>euint8 · tick → sealed handle</li>
              <li>euint64 · size → sealed handle</li>
              <li className="text-accent-dim">+ inputProof (KMS signature)</li>
            </ul>
            <p className="mt-2 text-[10px] leading-relaxed text-muted">
              Your wallet address, session and transaction time remain public.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}