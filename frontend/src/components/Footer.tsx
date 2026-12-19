// Footer (BRIEF §6: Footer.design — dark typographic, not a grey strip).
// Addresses come from chain.ts (validated against deployments.json) and link
// to the real explorer. No fabricated numbers anywhere.
import { ACME_ADDR, CUSDC_MOCK, SESSION_ADDR, explorerAddr } from "../lib/chain";
import { fmtAddr } from "../lib/format";

function AddrRow({ label, addr }: { label: string; addr: string }) {
  return (
    <li className="flex items-baseline justify-between gap-3">
      <span className="text-muted">{label}</span>
      <a
        className="num text-accentText hover:underline"
        href={explorerAddr(addr)}
        target="_blank"
        rel="noreferrer"
      >
        {fmtAddr(addr)}
      </a>
    </li>
  );
}

export function Footer() {
  return (
    <footer className="border-t border-ink-700 bg-ink-900">
      <div className="mx-auto grid w-full max-w-6xl gap-8 px-5 py-12 sm:grid-cols-3">
        <div>
          <p className="text-sm font-bold tracking-[0.18em] text-paper">BLINDCROSS</p>
          <p className="mt-2 max-w-xs text-xs leading-relaxed text-muted">
            Sealed-book call auction with uniform-price clearing, built on Zama FHEVM
            for the BNB Privacy Hackathon — Confidential Onchain Finance track.
          </p>
        </div>
        <div className="text-xs">
          <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-muted">
            Contracts · BSC testnet 97
          </p>
          <ul className="mt-3 space-y-2">
            <AddrRow label="Session" addr={SESSION_ADDR} />
            <AddrRow label="ACME token" addr={ACME_ADDR} />
            <AddrRow label="cUSDCMock" addr={CUSDC_MOCK} />
          </ul>
        </div>
        <div className="text-xs">
          <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-muted">
            Status
          </p>
          <p className="mt-3 leading-relaxed text-muted">
            Testnet demo — cUSDCMock is a confidential mock (6 decimals), no real value
            moves. Measured gas: submitOrder 3.96–4.39M (n=12). Every tx hash and number
            on this page comes from real testnet transactions.
          </p>
        </div>
      </div>
      <div className="border-t border-ink-700 px-5 py-4">
        <p className="num mx-auto max-w-6xl text-[11px] text-muted">
          BlindCross · Zama FHEVM · BNB Smart Chain Testnet · demo data seeded from
          verified E2E runs
        </p>
      </div>
    </footer>
  );
}