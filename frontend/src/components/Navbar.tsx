// Sticky navbar (BRIEF §6: Navbar Gallery — sticky + session indicator).
// Theme toggle (DIRECTIVE #4): sun/moon button + persisted preference
// (lib/theme.ts → localStorage "bc-theme"; bootstrapped in index.html
// before first paint so there is no FOUC).
// Wallet connect #9 lives here: injected EIP-1193 (MetaMask & friends).
// Reown/WalletConnect deferred — needs a projectId (account), Fani's call.
import { useEffect, useState } from "react";
import { Btn } from "./ui";
import { connectWallet, injected, subscribeWallet, type WalletState } from "../lib/wallet";
import { getTheme, toggleTheme, type Theme } from "../lib/theme";
import { fmtAddr } from "../lib/format";

export function Brand() {
  return (
    <a href="#top" className="flex items-center gap-1.5 min-[960px]:gap-3">
      <img src="/favicon.svg" width="24" height="24" alt="" className="shrink-0" />
      <span className="font-bold tracking-tight">Blind<span className="text-accentText">Cross</span></span>
    </a>
  );
}

export function Navbar({
  wallet,
  onWallet,
  sandbox,
}: {
  sandbox: () => void;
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
        if (accounts[0]?.toLowerCase() !== wallet.address.toLowerCase()) onWallet(null);
      },
      () => onWallet(null),
    );
  }, [wallet, onWallet]);

  async function connect() {
    setBusy(true);
    setErr(null);
    try {
      onWallet(await connectWallet());
    } catch {
      setErr(hasInjection ? "Connection failed. Check your wallet and retry." : "Install an injected wallet or try the sandbox.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <header className="border-b border-ink-700 bg-ink-900">
      <div className="flex h-16 items-center justify-between gap-1 px-3 min-[960px]:pl-64 min-[960px]:pr-7">
        <div className="mobile-only"><Brand /></div>
        <span className="desktop-only text-xs text-muted">BSC Testnet · 97</span>
        <div className="flex items-center gap-2 text-xs">
          <button className="mobile-only py-3 font-semibold text-accentText" onClick={sandbox}>Sandbox</button>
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
              {/* Wallet address chip: STATIC by hard rule — never animated
                  (DIRECTIVE #4 item 9: no motion on wallet addresses). */}
              <span className="desktop-only num text-accentText">
                {fmtAddr(wallet.address)}
              </span>
              <Btn variant="ghost" onClick={() => onWallet(null)} className="!px-2 !text-xs">
                Disconnect
              </Btn>
            </div>
          ) : (
            <Btn onClick={connect} disabled={busy} className="!px-2 !text-xs">
              {busy ? "Connecting…" : "Connect wallet"}
            </Btn>
          )}
        </div>
      </div>
      {err && (
        <p className="border-t border-sell/30 bg-sell/10 px-5 py-1.5 text-center text-xs text-sell">
          {err}
        </p>
      )}
    </header>
  );
}