import { Btn } from "./ui";

export function Hero({ onOrders }: { onOrders: () => void }) {
  return (
    <header className="panel flex flex-wrap items-center justify-between gap-5 bg-gradient-to-r from-accent/10 to-transparent">
      <div className="max-w-lg">
        <p className="kicker">ACME / cUSDCMock · BSC Testnet</p>
        <h1 className="my-2 text-3xl font-bold tracking-tight">Sealed orders. One clearing price.</h1>
        <p className="text-sm leading-relaxed text-muted">Your browser encrypts side, price and size. After the window closes, everyone can verify aggregate demand and supply.</p>
      </div>
      <Btn onClick={onOrders}>Go to Orders →</Btn>
    </header>
  );
}
