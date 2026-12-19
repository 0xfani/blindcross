// Frontend port of the contract's computeClearing — VERBATIM from
// scripts/e2e-demo.mjs (the independent JS reimplementation that matched
// on-chain clearing for sid 3 & 4). packWords is ported too, for building
// the finalizeClearing payload from decrypted bucket values.
const DEN = 10000n; // == BlindCrossSession.BPS_DENOMINATOR

export interface ClearingResult {
  tStar: number;
  bpsBuy: bigint;
  bpsSell: bigint;
  volume: bigint;
  B: bigint;
  S: bigint;
  price: bigint;
}

export function computeClearing(
  numTicks: number,
  minPrice: bigint,
  priceStep: bigint,
  buys: Array<number | bigint | undefined>,
  sells: Array<number | bigint | undefined>,
): ClearingResult {
  const buyAbove = new Array(numTicks).fill(0n);
  const sellBelow = new Array(numTicks).fill(0n);
  let suf = 0n;
  for (let t = numTicks - 1; t >= 0; t--) {
    suf += BigInt(buys[t] || 0);
    buyAbove[t] = suf;
  }
  let pre = 0n;
  for (let t = 0; t < numTicks; t++) {
    pre += BigInt(sells[t] || 0);
    sellBelow[t] = pre;
  }
  let bestT = 0,
    bestV = 0n;
  for (let t = 0; t < numTicks; t++) {
    const v = buyAbove[t] < sellBelow[t] ? buyAbove[t] : sellBelow[t];
    if (v > bestV) {
      bestV = v;
      bestT = t;
    } else if (v === bestV && v !== 0n) {
      bestT = t; // tie -> highest tick
    }
  }
  const B = buyAbove[bestT],
    S = sellBelow[bestT];
  const bpsBuy = bestV === 0n ? 0n : B > bestV ? (bestV * DEN) / B : DEN;
  const bpsSell = bestV === 0n ? 0n : S > bestV ? (bestV * DEN) / S : DEN;
  return {
    tStar: bestT,
    bpsBuy,
    bpsSell,
    volume: bestV,
    B,
    S,
    price: minPrice + BigInt(bestT) * priceStep,
  };
}

// Concatenate cleared values (one 32-byte word per handle, in handle order)
// into the bytes payload finalizeClearing expects.
export function packWords(
  handles: string[],
  clearValues: Record<string, bigint | string | number>,
): string {
  let hex = "";
  for (const h of handles) {
    const v = clearValues[h.toLowerCase()] ?? clearValues[h];
    if (v === undefined) throw new Error("cleartext missing for handle " + h);
    hex += BigInt(v).toString(16).padStart(64, "0");
  }
  return "0x" + hex;
}