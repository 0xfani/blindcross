// #13 "Outsider view" toggle + #14 fill receipts / tx ledger.
// Outsider view = exactly what an explorer shows: address, timing, tx hash,
// gas — amounts stay sealed (BRIEF #13: "juri melihat persis apa yang
// terlihat di explorer").
// Motion (DIRECTIVE #4): shared-element pill on the view toggle (items
// 4/7), 45 ms stagger on list rows (item 3), 150 ms crossfade when sealed
// amounts swap to revealed detail (item 6). Addresses/hashes themselves are
// never animated (item 9) — rows only fade/rise as a unit.
import { type ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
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
      {(
        [
          { v: false, label: "Outsider view" },
          { v: true, label: "Participant view" },
        ] as const
      ).map(({ v, label }) => (
        <button
          key={label}
          type="button"
          onClick={() => onChange(v)}
          aria-pressed={insider === v}
          className={`relative rounded-sm px-3 py-1 font-semibold transition-colors ${
            insider === v ? "text-onAccent" : "text-muted hover:text-paper"
          }`}
        >
          {/* Shared-element pill slides between options (item 7); labels
              keep their size — no layout jump (item 4). */}
          {insider === v && (
            <motion.span
              layoutId="vt-pill"
              className="absolute inset-0 rounded-sm bg-accent"
              transition={{ type: "spring", stiffness: 500, damping: 38 }}
            />
          )}
          <span className="relative">{label}</span>
        </button>
      ))}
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
  const reduce = useReducedMotion();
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
        // Item 3: rows rise in with a 45 ms stagger (spec band 40–60 ms,
        // capped so long lists never wait). Row-level motion only — the
        // hash and address inside stay static text (item 9 hard rule).
        <motion.li
          key={r.tx + r.label + i}
          initial={reduce ? undefined : { opacity: 0, y: 6 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: "-20px" }}
          transition={{ duration: 0.3, ease: "easeOut", delay: Math.min(i, 8) * 0.045 }}
          className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-3"
        >
          <span className="w-44 shrink-0 text-xs font-semibold text-paper">{r.label}</span>
          {r.from && <span className="num text-xs text-muted">{fmtAddr(r.from)}</span>}
          {/* Item 6: sealed badge ⇄ revealed detail crossfades in 150 ms —
              short exit, mode="wait" keeps the row height stable. */}
          <AnimatePresence mode="wait" initial={false}>
            {r.detail !== undefined &&
              (insider ? (
                <motion.span
                  key="detail"
                  initial={reduce ? undefined : { opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.15 }}
                >
                  {r.detail}
                </motion.span>
              ) : (
                <motion.span
                  key="sealed"
                  initial={reduce ? undefined : { opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.15 }}
                  className="flex items-center gap-1 text-[11px] text-muted"
                >
                  <Lock size={10} /> sealed
                </motion.span>
              ))}
          </AnimatePresence>
          <span className="num ml-auto text-[11px] text-muted">
            {r.timestamp != null ? fmtUtc(r.timestamp) : "—"}
            {r.gasUsed ? ` · gas ${Number(r.gasUsed).toLocaleString("en-US")}` : ""}
          </span>
          <a
            className="num text-xs text-accentText hover:underline"
            href={explorerTx(r.tx)}
            target="_blank"
            rel="noreferrer"
          >
            {r.tx.slice(0, 10)}…{r.tx.slice(-6)}
          </a>
        </motion.li>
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