// App shell: Navbar (wallet #9) → Hero → HowItWorks (bento) → DemoSection
// (#10/#12/#13/#14/#15, no wallet) → WalletSection (#9–#12, #14 live) → Footer.
import { useState } from "react";
import { Navbar } from "./components/Navbar";
import { Hero } from "./components/Hero";
import { HowItWorks } from "./components/HowItWorks";
import { DemoSection } from "./components/DemoSection";
import { WalletSection } from "./components/WalletSection";
import { ThreatModel } from "./components/ThreatModel";
import { Footer } from "./components/Footer";
import type { WalletState } from "./lib/wallet";

export function App() {
  const [wallet, setWallet] = useState<WalletState | null>(null);
  return (
    <div className="min-h-screen bg-ink-950 text-paper">
      <Navbar wallet={wallet} onWallet={setWallet} />
      <main>
        <Hero />
        <HowItWorks />
        <DemoSection />
        <WalletSection wallet={wallet} />
        <ThreatModel />
      </main>
      <Footer />
    </div>
  );
}

export default App;