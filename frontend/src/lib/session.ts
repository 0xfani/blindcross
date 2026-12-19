// Read-only chain helpers (no wallet needed): live session params/phase and
// bucket handles. Field indices come from CI (demo.ts), confirmed against
// BlindCrossSession.sol:529-547.
import { ethers } from "ethers";
import sessionAbi from "./BlindCrossSession.json";
import { rpcProvider, SESSION_ADDR } from "./chain";
import { CI } from "./demo";

export interface SessionInfo {
  phase: number;
  creator: string;
  asset: string;
  paymentToken: string;
  numTicks: number;
  minPrice: bigint;
  priceStep: bigint;
  windowEnds: number;
  clearingTick: number;
  clearingPrice: bigint;
  fillBpsBuy: bigint;
  fillBpsSell: bigint;
  clearedVolume: bigint;
  orderCount: number;
}

function readOnly() {
  return new ethers.Contract(SESSION_ADDR, sessionAbi as any, rpcProvider);
}

export async function readSessionInfo(sessionId: number): Promise<SessionInfo> {
  const r = await readOnly().getSessionInfo(sessionId);
  return {
    phase: Number(r[CI.phase]),
    creator: String(r[CI.creator]),
    asset: String(r[CI.asset]),
    paymentToken: String(r[CI.paymentToken]),
    numTicks: Number(r[CI.numTicks]),
    minPrice: BigInt(r[CI.minPrice]),
    priceStep: BigInt(r[CI.priceStep]),
    windowEnds: Number(BigInt(r[CI.windowEnds])),
    clearingTick: Number(r[CI.clearingTick]),
    clearingPrice: BigInt(r[CI.clearingPrice]),
    fillBpsBuy: BigInt(r[CI.fillBpsBuy]),
    fillBpsSell: BigInt(r[CI.fillBpsSell]),
    clearedVolume: BigInt(r[CI.clearedVolume]),
    orderCount: Number(r[CI.orderCount]),
  };
}

export async function readBucketHandles(sessionId: number): Promise<string[]> {
  return (await readOnly().bucketHandles(sessionId)) as string[];
}