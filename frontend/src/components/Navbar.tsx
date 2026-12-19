// Sticky navbar (BRIEF §6: Navbar Gallery — sticky + session indicator).
// Theme toggle (DIRECTIVE #4): sun/moon button + persisted preference
// (lib/theme.ts → localStorage "bc-theme"; bootstrapped in index.html
// before first paint so there is no FOUC).
// Wallet connect #9 lives here: injected EIP-1193 (MetaMask & friends).
// Reown/WalletConnect deferred — needs a projectId (account), Fani's call.
import { useEffect, useState } from "react";
import { Badge, Btn } from "./ui";
import { connectWallet, injected, subscribeWallet, type WalletState } from "../lib/wallet";
import { getTheme, toggleTheme, type Theme } from "../lib/theme";
import { CHAIN_ID } from "../lib/chain";
import { fmtAddr } from "../lib/format";

export function Navbar({
  wallet,
  onWallet,
}: {
  wallet: WalletState | null;
  onWallet: (w: WalletState | null) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [hasInjection, setHasInjection] = useState(false);
  const [theme, setThemeState] = useState<Theme>(getTheme);

  function onToggleTheme() {
    setThemeState(toggleTheme());
  }

  useEffect(() => {
    setHasInjection(injected() !== null);
  }, []);

  // Keep UI honest on account/chain changes from the wallet.
  useEffect(() => {
    if (!wallet) return;
    return subscribeWallet(
      (accounts) => {
        if (accounts.length === 0) onWallet(null);
      },
      (chainId) => onWallet({ ...wallet, chainId }),
    );
  }, [wallet, onWallet]);

  async function connect() {
    setBusy(true);
    setErr(null);
    try {
      onWallet(await connectWallet());
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const wrongChain = wallet !== null && wallet.chainId !== CHAIN_ID;

  return (
    <nav className="sticky top-0 z-50 border-b border-ink-700 bg-ink-950/90 backdrop-blur">
      <div className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between gap-4 px-5">
        <a href="#top" className="flex items-baseline gap-2">
          <span className="text-sm font-bold tracking-[0.18em] text-paper">BLINDCROSS</span>
          <span className="hidden text-[11px] text-muted sm:inline">sealed auction book</span>
        </a>
        <div className="flex items-center gap-3">
          <a href="#how" className="hidden text-xs text-muted transition-colors hover:text-accentText sm:inline">
            How it works
          </a>
          <a href="#demo" className="hidden text-xs text-muted transition-colors hover:text-accentText sm:inline">
            Demo
          </a>
          <a href="#threat" className="hidden text-xs text-muted transition-colors hover:text-accentText sm:inline">
            Threat model
          </a>
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
            title={theme === "dark" ? "Light theme" : "Dark theme"}
            className="rounded-sm border border-ink-600 p-1.5 text-muted transition-colors hover:border-accent/60 hover:text-accentText"
          >
            {theme === "dark" ? (
              // Sun = switch-to-light affordance; moon = switch-to-dark.
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4l1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
              </svg>
            ) : (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
              </svg>
            )}
          </button>
          {wallet ? (
            <div className="flex items-center gap-2">
              {wrongChain && <Badge tone="sell">switch to chain {CHAIN_ID}</Badge>}
              {/* Wallet address chip: STATIC by hard rule — never animated
                  (DIRECTIVE #4 item 9: no motion on wallet addresses). */}
              <span className="num rounded-sm border border-ink-600 px-2 py-1 text-xs text-accentText">
                {fmtAddr(wallet.address)}
              </span>
              <Btn variant="ghost" onClick={() => onWallet(null)} className="px-2 py-1 text-xs">
                Disconnect
              </Btn>
            </div>
          ) : (
            <Btn onClick={connect} disabled={busy} className="px-3 py-1.5 text-xs">
              {busy ? "Connecting…" : hasInjection ? "Connect wallet" : "No wallet — try demo"}
            </Btn>
          )}
        </div>
      </div>
      {err && (
        <p className="border-t border-sell/30 bg-sell/10 px-5 py-1.5 text-center text-xs text-sell">
          {err}
        </p>
      )}
    </nav>
  );
}