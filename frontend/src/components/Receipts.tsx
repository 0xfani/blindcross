// #13 "Outsider view" toggle + #14 fill receipts / tx ledger.
// Outsider view = exactly what an explorer shows: address, timing, tx hash,
// gas — amounts stay sealed (BRIEF #13: "juri melihat persis apa yang
// terlihat di explorer").
import { type ReactNode } from "react";
import { Lock } from "./ui";
import { explorerTx } from "../lib/chain";
import { fmtAddr, fmtUtc } from "../lib/format";

export function ViewToggle({
  insider,
  onChange,
}: {
  insider: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="inline-flex rounded-sm border border-ink-600 p-0.5 text-xs">
      <button
        type="button"
        onClick={() => onChange(false)}
        className={`rounded-sm px-3 py-1 font-semibold transition-colors ${
          !insider ? "bg-accent text-ink-950" : "text-muted hover:text-paper"
        }`}
      >
        Outsider view
      </button>
      <button
        type="button"
        onClick={() => onChange(true)}
        className={`rounded-sm px-3 py-1 font-semibold transition-colors ${
          insider ? "bg-accent text-ink-950" : "text-muted hover:text-paper"
        }`}
      >
        Participant view
      </button>
    </div>
  );
}

export interface TxRow {
  label: string;
  tx: string;
  from?: string | null;
  gasUsed?: string | null;
  timestamp?: number | null;
  detail?: ReactNode; // participant-only amounts — hidden in outsider view
}

export function TxList({ rows, insider }: { rows: TxRow[]; insider: boolean }) {
  if (rows.length === 0) {
    return (
      <p className="rounded-md border border-ink-700 bg-ink-900 px-4 py-3 text-xs text-muted">
        No transactions yet.
      </p>
    );
  }
  return (
    <ul className="divide-y divide-ink-700 rounded-md border border-ink-700 bg-ink-900">
      {rows.map((r, i) => (
        <li
          key={r.tx + r.label + i}
          className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-3"
        >
          <span className="w-44 shrink-0 text-xs font-semibold text-paper">{r.label}</span>
          {r.from && <span className="num text-xs text-muted">{fmtAddr(r.from)}</span>}
          {r.detail !== undefined &&
            (insider ? (
              r.detail
            ) : (
              <span className="flex items-center gap-1 text-[11px] text-muted">
                <Lock size={10} /> sealed
              </span>
            ))}
          <span className="num ml-auto text-[11px] text-muted">
            {r.timestamp != null ? fmtUtc(r.timestamp) : "—"}
            {r.gasUsed ? ` · gas ${Number(r.gasUsed).toLocaleString("en-US")}` : ""}
          </span>
          <a
            className="num text-xs text-accent hover:underline"
            href={explorerTx(r.tx)}
            target="_blank"
            rel="noreferrer"
          >
            {r.tx.slice(0, 10)}…{r.tx.slice(-6)}
          </a>
        </li>
      ))}
    </ul>
  );
}

// #14 proof bundle — the verifiable material (handles, inputProof,
// decryptionProof) in mono, expandable. Wallet mode fills these from the
// live SDK; demo mode shows the recorded tx material.
export function ProofBundle({
  title,
  items,
}: {
  title: string;
  items: { label: string; value: string }[];
}) {
  return (
    <details className="rounded-md border border-ink-700 bg-ink-900 px-4 py-3 text-xs">
      <summary className="cursor-pointer font-semibold text-paper">{title}</summary>
      <div className="mt-3 space-y-3">
        {items.map((it) => (
          <div key={it.label}>
            <p className="text-[10px] uppercase tracking-wider text-muted">{it.label}</p>
            <p className="num mt-1 max-h-24 overflow-auto break-all rounded-sm bg-ink-950 p-2 text-[10px] leading-relaxed text-accent-dim">
              {it.value}
            </p>
          </div>
        ))}
      </div>
    </details>
  );
}