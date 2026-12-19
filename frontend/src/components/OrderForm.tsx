// #11 Order form with dual preview: "what you see" vs "what the chain sees"
// (BRIEF #11). Submit encrypts in-browser (~15 s) then sends one tx — the
// pending stage is explicit because encryption is slow by design.
import { useState } from "react";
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
}: {
  numTicks: number;
  minPrice: bigint;
  priceStep: bigint;
  disabled: boolean;
  disabledReason?: string;
  stage: string | null; // pending text while encrypting/sending
  onSubmit: (side: "buy" | "sell", tick: number, lots: bigint) => void;
}) {
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [tick, setTick] = useState(Math.min(4, numTicks - 1));
  const [lots, setLots] = useState("10");
  const lotsB = lots !== "" && /^\d+$/.test(lots) ? BigInt(lots) : 0n;
  const price = minPrice + BigInt(tick) * priceStep;
  const micro = price * lotsB;
  const whole = micro / 1000000n;
  const frac = (micro % 1000000n).toString().padStart(6, "0").slice(0, 4);

  return (
    <div className="rounded-md border border-ink-700 bg-ink-900 p-5">
      <div className="mb-4 flex items-center justify-between gap-3">
        <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-muted">
          Place order
        </p>
        {stage && <span className="num text-[11px] text-accentText">{stage}</span>}
      </div>

      {disabled && disabledReason && (
        <p className="mb-4 rounded-sm border border-ink-600 bg-ink-950 px-3 py-2 text-xs text-muted">
          {disabledReason}
        </p>
      )}

      <div className="grid gap-5 sm:grid-cols-2">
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
              onChange={(e) => setTick(Number(e.target.value))}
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
              max={50}
              value={lots}
              onChange={(e) => setLots(e.target.value)}
              className="num mt-1 w-full rounded-sm border border-ink-600 bg-ink-950 px-3 py-2 text-sm text-paper"
            />
          </label>

          <button
            type="button"
            disabled={disabled || stage !== null || lotsB <= 0n}
            onClick={() => onSubmit(side, tick, lotsB)}
            className="w-full rounded-sm bg-accent px-4 py-2.5 text-sm font-bold text-onAccent transition-colors hover:bg-accent-glow disabled:cursor-not-allowed disabled:opacity-40"
          >
            {stage ?? `Submit ${side.toUpperCase()} ${lots || 0} lots`}
          </button>

          <p className="text-[11px] leading-relaxed text-muted">
            One order per wallet per session. Encryption runs in your browser
            (~15 s) before the transaction is sent.
          </p>
        </div>

        {/* dual preview */}
        <div className="grid content-start gap-3">
          <div className="rounded-sm border border-ink-600 bg-ink-950 p-4">
            <p className="text-[10px] uppercase tracking-wider text-muted">What you see</p>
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
              <Lock size={10} /> What the chain sees
            </p>
            <ul className="num mt-2 space-y-1 text-xs text-muted">
              <li>ebool · side → sealed handle</li>
              <li>euint8 · tick → sealed handle</li>
              <li>euint64 · size → sealed handle</li>
              <li className="text-accent-dim">+ inputProof (KMS signature)</li>
            </ul>
            <p className="mt-2 text-[10px] leading-relaxed text-muted">
              Encrypted in-browser · keyless relayer · proof bound to your wallet
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}