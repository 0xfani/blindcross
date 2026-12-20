import { useRef, useState } from "react";
import { Brand, Navbar } from "./components/Navbar";
import { Overview } from "./components/Overview";
import { Orders } from "./components/Orders";
import { useAuction, preset } from "./components/useAuction";
import { CHAIN_ID, phaseName } from "./lib/chain";
import { HowItWorks } from "./components/HowItWorks";
import { DemoSection } from "./components/DemoSection";
import { WalletSection, useFunds } from "./components/WalletSection";
import { ThreatModel } from "./components/ThreatModel";
import { Footer } from "./components/Footer";
import type { WalletState } from "./lib/wallet";

const tabs = ["Overview", "Orders", "Shield"] as const;
type Tab = typeof tabs[number];

export function App() {
  const [wallet, setWallet] = useState<WalletState | null>(null);
  const [activeTab, setActiveTab] = useState<Tab>("Overview");
  const [selectedTick, setSelectedTick] = useState(4);
  const dialog = useRef<HTMLDialogElement>(null);
  const [sandbox, setSandbox] = useState(false);
  function showDemo() {
    setSandbox(true);
    dialog.current?.showModal();
  }
  function navigate(tab: Tab) {
    setActiveTab(tab);
    window.scrollTo(0, 0);
  }
  const nav = <nav className="tabs" aria-label="Trading">
    {tabs.map(tab => <button key={tab} className="choice" aria-current={tab === activeTab ? "page" : undefined}
      onClick={() => navigate(tab)}>{tab}</button>)}
  </nav>;
  return (
    <div id="top">
      <div className="sticky top-0 z-40">
        <Navbar wallet={wallet} onWallet={next => { if (!next) setSelectedTick(4); setWallet(next); }} sandbox={showDemo} />
        <div className="mobile-only">{nav}</div>
      </div>
      <Workspace key={wallet?.address ?? "guest"} {...{ wallet, activeTab, selectedTick, setSelectedTick, navigate, nav, showDemo }} />
      <dialog ref={dialog} aria-label="Demo Controls" onClose={() => setSandbox(false)}
        className="m-auto max-h-[90dvh] w-[96vw] max-w-6xl overflow-hidden rounded-xl bg-ink-950 text-paper open:flex open:flex-col">
        <div className="sticky top-0 z-20 flex items-center justify-between border-b border-ink-700 bg-ink-900 px-4 py-2">
          <strong>Demo Controls</strong><button className="choice" onClick={() => dialog.current?.close()}>Close</button>
        </div>
        {sandbox && <div className="min-h-0 overflow-y-auto"><DemoSection /><HowItWorks /></div>}
      </dialog>
    </div>
  );
}

// Remount all wallet-scoped state (including local inputs) on disconnect.
function Workspace({ wallet, activeTab, selectedTick, setSelectedTick, navigate, nav, showDemo }: {
  wallet: WalletState | null; activeTab: Tab; selectedTick: number; setSelectedTick: (n: number) => void;
  navigate: (tab: Tab) => void; nav: React.ReactNode; showDemo: () => void;
}) {
  const wrongChain = wallet && wallet.chainId !== CHAIN_ID;
  const auction = useAuction(wrongChain ? null : wallet);
  const funds = useFunds(auction);
  const { info, sid, open, stage, error } = auction;
  const tick = Math.min(selectedTick, (info ?? preset).numTicks - 1);
  const shared = { auction, funds, tick, onTick: setSelectedTick };
  const status = info ? `#${sid} · ${info.phase === 0 && !open ? "Window ended" : phaseName(info.phase)}` : "None loaded";
  return <>
    <aside className="desktop-only fixed inset-y-0 left-0 z-50 w-56 overflow-auto border-r border-ink-700 bg-ink-900 pt-16">
      <div className="absolute inset-x-0 top-0 flex h-16 items-center border-b border-ink-700 px-4"><Brand /></div>
      <div className="flex min-h-full flex-col gap-6 p-4">
        {nav}
        <div className="rounded-lg bg-ink-950 p-4"><p className="kicker">Active session</p><p className="num mt-2 text-xs">{status}</p></div>
        <section className="mt-auto space-y-2 border-t border-ink-700 pt-5">
          <h2 className="font-semibold">Demo Controls</h2>
          <p className="text-xs text-muted">Replay recorded testnet auctions without a wallet.</p>
          <button className="choice border border-ink-700" onClick={showDemo}>Open sandbox ↗</button>
        </section>
      </div>
    </aside>
    <div className="workspace">
      <main className="mx-auto min-h-screen max-w-6xl space-y-5 px-4 py-6 min-[960px]:px-8">
        <p className="mobile-only num text-xs text-muted">Session · {status}</p>
        {wrongChain && <p role="alert">Switch to BSC Testnet ({CHAIN_ID}) and reconnect.</p>}
        {stage && <p role="status" className="text-sm text-accentText">{stage}</p>}
        {error && <p role="alert" className="text-sm text-sell">{error}</p>}
        {activeTab === "Overview" && <Overview key={sid} {...shared} onOrders={() => navigate("Orders")} />}
        {activeTab === "Orders" && <Orders key={sid} {...shared} onShield={() => navigate("Shield")} />}
        {activeTab === "Shield" && <>
          <h1 className="text-2xl font-bold">Shield</h1>
          <WalletSection auction={auction} funds={funds} />
          <details className="panel"><summary>Threat model & privacy limits</summary><ThreatModel /></details>
        </>}
      </main>
      <Footer />
    </div>
  </>;
}

export default App;