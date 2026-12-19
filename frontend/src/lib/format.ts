// Display formatters. Every number in the UI renders through these (and the
// .num monospace class) so prices, lots and bps stay consistent everywhere.

export const MICRO = 1_000_000n; // cUSDCMock decimals = 6

export function fmtPrice(micro: bigint | number | string, decimals = 4): string {
  const v = Number(BigInt(micro)) / Number(MICRO);
  return v.toFixed(decimals);
}

export function fmtMicro(micro: bigint | number | string): string {
  return BigInt(micro).toLocaleString("en-US");
}

export function fmtBps(bps: bigint | number | string): string {
  return (Number(BigInt(bps)) / 100).toFixed(2) + "%";
}

export function fmtLots(n: bigint | number | string): string {
  return BigInt(n).toLocaleString("en-US");
}

export function fmtAddr(a: string | null | undefined, head = 6, tail = 4): string {
  if (!a) return "—";
  return a.length > head + tail + 2 ? `${a.slice(0, head + 2)}…${a.slice(-tail)}` : a;
}

export function explorerTx(h: string): string {
  return `https://testnet.bscscan.com/tx/${h}`;
}

export function explorerAddr(a: string): string {
  return `https://testnet.bscscan.com/address/${a}`;
}

export function fmtUtc(ts: number | null | undefined): string {
  if (!ts) return "—";
  return new Date(ts * 1000).toISOString().replace("T", " ").slice(0, 19) + " UTC";
}