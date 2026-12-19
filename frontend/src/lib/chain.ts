// Live chain access for the demo app: read-only RPC provider, contract
// addresses and explorer links. Addresses come from deployments.json
// (synced into src/lib/ by scripts/extract-abi.mjs) — never hardcode them.
import { ethers } from "ethers";
import dep from "./deployments.json";

// deployments.json may keep addresses top-level or under "contracts" —
// accept either shape.
const d = dep as unknown as Record<string, unknown>;
const nested = d.contracts;
const c =
  nested && typeof nested === "object" ? (nested as Record<string, unknown>) : d;

function addr(key: string): `0x${string}` {
  const v = c[key] ?? d[key];
  if (typeof v !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(v)) {
    throw new Error(`deployments.json: missing/invalid address "${key}"`);
  }
  return v as `0x${string}`; // regex above guarantees the shape at runtime
}

export const RPC: string =
  (typeof d.rpc === "string" && d.rpc) || "https://data-seed-prebsc-1-s1.bnbchain.org:8545";
export const CHAIN_ID: number = Number(d.chainId ?? 97);
export const EXPLORER: string =
  (typeof d.explorer === "string" && d.explorer) || "https://testnet.bscscan.com";

export const SESSION_ADDR = addr("blindCrossSession");
export const ACME_ADDR = addr("confidentialAssetToken");
export const CUSDC_MOCK = addr("cUSDCMock");
export const USDC_MOCK = addr("usdcMock");

export const rpcProvider = new ethers.JsonRpcProvider(RPC);

export function explorerTx(hash: string): string {
  return `${EXPLORER}/tx/${hash}`;
}
export function explorerAddr(a: string): string {
  return `${EXPLORER}/address/${a}`;
}

// Phase enum — BlindCrossSession.sol:52 (Open, Closed, Cleared, Settled).
export const PHASE_NAMES = ["Open", "Closed", "Cleared", "Settled"] as const;
export function phaseName(p: number): string {
  return PHASE_NAMES[p] ?? `Phase ${p}`;
}