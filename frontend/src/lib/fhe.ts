// FHE wiring (browser) — @zama-fhe/sdk web transport + ethers createConfig.
// Exact shapes verified in SPICK v2 (src/spick.ts): encrypt 14.9s, public
// decrypt of the 16 bucket handles 5.0s, chain 97.
//
// Pitfalls applied (fhevm-development skill):
// - signer MUST have a provider attached (createConfig throws otherwise)
// - handles+proof are bound to (contractAddress, userAddress): we always
//   encrypt against SESSION_ADDR with the CONNECTED wallet's address
// - ~10-15s per encrypted value: callers need an explicit pending state
// - bucket reveal uses the PUBLIC decrypt path (decryptPublicValues)
import { ethers } from "ethers";
import { ZamaSDK, bscTestnet } from "@zama-fhe/sdk";
import { createConfig } from "@zama-fhe/sdk/ethers";
import { web } from "@zama-fhe/sdk/web";
import sessionAbi from "./BlindCrossSession.json";
import { SESSION_ADDR, rpcProvider } from "./chain";

export function makeSdk(signer: ethers.Signer): ZamaSDK {
  return new ZamaSDK(
    createConfig({
      chains: [bscTestnet],
      signer,
      relayers: { [bscTestnet.id]: web() },
    }),
  );
}

export interface EncryptedOrder {
  handles: [`0x${string}`, `0x${string}`, `0x${string}`];
  inputProof: string;
}

function toHex(v: unknown): string {
  return typeof v === "string" ? v : ethers.hexlify(v as Uint8Array);
}

// Encrypt (isBuy, tick, lots) bound to (SESSION_ADDR, userAddress) — the
// proof is only valid for submitOrder submitted from that same wallet.
export async function encryptOrder(
  sdk: ZamaSDK,
  userAddress: string,
  isBuy: boolean,
  tick: number,
  lots: bigint,
): Promise<EncryptedOrder> {
  const enc = await sdk.encrypt({
    values: [
      { type: "ebool", value: isBuy },
      { type: "euint8", value: BigInt(tick) },
      { type: "euint64", value: lots },
    ],
    contractAddress: SESSION_ADDR,
    userAddress: userAddress as `0x${string}`,
  });
  return {
    handles: enc.encryptedValues as unknown as [
      `0x${string}`,
      `0x${string}`,
      `0x${string}`,
    ],
    inputProof: toHex(enc.inputProof),
  };
}

export interface DecryptedBuckets {
  handles: string[];
  buys: bigint[];
  sells: bigint[];
  clearValues: Record<string, bigint>;
  decryptionProof: string;
}

// Public decrypt of a session's bucket handles (8 ticks x buy/sell).
// No wallet rights needed — same path the E2E run used to verify clearing.
export async function decryptBuckets(sdk: ZamaSDK, sessionId: number): Promise<DecryptedBuckets> {
  const ro = new ethers.Contract(SESSION_ADDR, sessionAbi as any, rpcProvider);
  // Proof order omits uninitialized buckets. Only getBuckets preserves tick positions.
  const [handles, [buy, sell]] = await Promise.all([
    ro.bucketHandles(sessionId) as Promise<`0x${string}`[]>,
    ro.getBuckets(sessionId) as Promise<[string[], string[]]>,
  ]);
  const dec = (await sdk.decryption.decryptPublicValues(handles)) as {
    clearValues?: Record<string, unknown>;
    decryptionProof?: unknown;
  };
  const clearValues: Record<string, bigint> = {};
  for (const [k, v] of Object.entries(dec.clearValues ?? {})) {
    clearValues[k.toLowerCase()] = typeof v === "bigint" ? v : BigInt(String(v));
  }
  function value(handle: string): bigint {
    if (handle === ethers.ZeroHash) return 0n;
    const amount = clearValues[handle.toLowerCase()];
    if (amount === undefined) throw new Error(`Missing aggregate for ${handle}`);
    return amount;
  }
  return { handles, clearValues, buys: buy.map(value), sells: sell.map(value),
    decryptionProof: toHex(dec.decryptionProof) };
}

/** ERC-7984 operator approval — BlindCrossSession.submitOrder reverts
 *  OperatorNotApproved unless the maker approved the session contract as
 *  operator on BOTH tokens (BlindCrossSession.sol:192-193). One-time per
 *  wallet per token; mirrors the proven E2E step: setOperator(session,
 *  uint48 max). Returns the tx hashes it sent (empty = already approved). */
export async function ensureOperator(
  signer: ethers.Signer,
  asset: string,
  payment: string,
): Promise<string[]> {
  const frag = [
    "function isOperator(address,address) view returns (bool)",
    "function setOperator(address,uint48)",
  ];
  const me = await signer.getAddress();
  const sent: string[] = [];
  for (const token of [asset, payment]) {
    const c = new ethers.Contract(token, frag as any, signer);
    const ok = (await (c as any).isOperator(me, SESSION_ADDR)) as boolean;
    if (!ok) {
      // Maximum expiry is for testnet only; production approvals should be time-limited.
      const tx = await (c as any).setOperator(SESSION_ADDR, 2n ** 48n - 1n);
      const rc = await tx.wait();
      if (!rc || rc.status !== 1) throw new Error(`setOperator reverted: ${tx.hash}`);
      sent.push(tx.hash);
    }
  }
  return sent;
}

export interface TxResult {
  hash: string;
  gasUsed: string | null;
  status: number;
}

// Send a session write through the user's wallet and BLOCK until mined with
// a status check (skill: an early receipt read can race and read as null).
async function sendAndWait(
  signer: ethers.Signer,
  fn: string,
  args: unknown[],
): Promise<TxResult> {
  const c = new ethers.Contract(SESSION_ADDR, sessionAbi as any, signer);
  const method = (
    c as unknown as Record<string, (...a: unknown[]) => Promise<ethers.TransactionResponse>>
  )[fn];
  const tx = await method.call(c, ...args);
  const rc = await tx.wait();
  if (!rc) throw new Error(`Tx ${tx.hash} — no receipt`);
  if (rc.status !== 1) throw new Error(`Tx ${tx.hash} reverted (status ${rc.status})`);
  return { hash: tx.hash, gasUsed: rc.gasUsed?.toString() ?? null, status: rc.status };
}

export const submitOrderTx = (signer: ethers.Signer, sid: number, enc: EncryptedOrder) =>
  sendAndWait(signer, "submitOrder", [
    sid,
    enc.handles[0],
    enc.handles[1],
    enc.handles[2],
    enc.inputProof,
  ]);

export const closeSessionTx = (signer: ethers.Signer, sid: number) =>
  sendAndWait(signer, "closeSession", [sid]);

export const finalizeClearingTx = (
  signer: ethers.Signer,
  sid: number,
  packed: string,
  proof: string,
) => sendAndWait(signer, "finalizeClearing", [sid, packed, proof]);

export const claimOrderTx = (signer: ethers.Signer, sid: number, idx: number) =>
  sendAndWait(signer, "claimOrder", [sid, idx]);

// openSession returns the new sid — sendAndWait can't carry return values,
// so parse the SessionOpened event from the receipt (BlindCrossSession.sol:169).
export async function openSessionTx(
  signer: ethers.Signer,
  asset: string,
  payment: string,
  numTicks: number,
  minPrice: bigint,
  priceStep: bigint,
  windowMinutes: number,
): Promise<TxResult & { sid: number }> {
  const c = new ethers.Contract(SESSION_ADDR, sessionAbi as any, signer);
  const tx = await (c as any).openSession(
    asset,
    payment,
    numTicks,
    minPrice,
    priceStep,
    windowMinutes,
  );
  const rc = await tx.wait();
  if (!rc) throw new Error(`Tx ${tx.hash} — no receipt`);
  if (rc.status !== 1) throw new Error(`Tx ${tx.hash} reverted (status ${rc.status})`);
  let sid = -1;
  for (const log of rc.logs ?? []) {
    try {
      const p = (c.interface as any).parseLog(log);
      if (p && p.name === "SessionOpened") {
        sid = Number(p.args.sessionId ?? p.args[0]);
        break;
      }
    } catch {
      /* log from another contract — skip */
    }
  }
  return { hash: tx.hash, gasUsed: rc.gasUsed?.toString() ?? null, status: rc.status, sid };
}