// Wallet-free public reads: sealed-state bucket handles (#10) and the claim
// scan (#14). getOrder exposes maker + claimed publicly; tick/size/deposit
// stay encrypted (BlindCrossSession.sol:569-578).
import { ethers } from "ethers";
import { SESSION_ADDR, rpcProvider } from "./chain";
import sessionAbi from "./BlindCrossSession.json";
import tokenAbi from "./ConfidentialAssetToken.json";

/** ERC-7984 confidential balance handle of `who` at `asset` (public read).
 *  bytes32(0) = never funded; a real handle = sealed balance — the amount
 *  itself needs the holder's own userDecrypt and is never exposed publicly. */
export async function readConfidentialBalance(asset: string, who: string): Promise<string> {
  const c = new ethers.Contract(asset, tokenAbi as any, rpcProvider);
  return (await c.confidentialBalanceOf(who)) as string;
}

export async function readBucketHandles(sessionId: number): Promise<string[]> {
  const c = new ethers.Contract(SESSION_ADDR, sessionAbi as any, rpcProvider);
  return (await c.bucketHandles(sessionId)) as string[];
}

export async function readOrder(
  sessionId: number,
  orderId: number,
): Promise<{ maker: string; claimed: boolean }> {
  const c = new ethers.Contract(SESSION_ADDR, sessionAbi as any, rpcProvider);
  const r = (await c.getOrder(sessionId, orderId)) as unknown[];
  return { maker: String(r[0]), claimed: Boolean(r[4]) };
}