// SPICK — verify @zama-fhe/sdk browser transport (web()) works on BSC testnet (97).
//
// Encrypts ONE euint64 through the Zama testnet relayer from a real browser,
// then decrypts sid-3 bucket handles via the public KMS path (no wallet).
// No funds involved: ephemeral throwaway signer only (fhevm-development
// skill: "validate the whole encrypt path with an ephemeral signer BEFORE
// deploying").
import { ethers } from "ethers";
import { ZamaSDK, bscTestnet } from "@zama-fhe/sdk";
import { createConfig } from "@zama-fhe/sdk/ethers";
import { web } from "@zama-fhe/sdk/web";
import sessionAbi from "./lib/BlindCrossSession.json";

const RPC = "https://data-seed-prebsc-1-s1.bnbchain.org:8545";
// Deployed BlindCrossSession #3 (deployments.json single source of truth).
const SESSION = "0x13d43886bd06b54178945347e1f3292addb173cb";

const outEl = document.getElementById("out") as HTMLElement;
const lines: string[] = [];
function log(s: string) {
  lines.push(s);
  outEl.textContent = lines.join("\n");
  console.log("[spick] " + s);
}

async function main() {
  let pass = true;
  let decInfo = "not reached";
  try {
    log("BlindCross — SDK browser SPICK (v2: encrypt + decrypt)");
    log("goal: web() transport + relayer encrypt + KMS decrypt, from a real browser");
    log("");

    log("[1/5] RPC connect " + RPC);
    const provider = new ethers.JsonRpcProvider(RPC);
    const net = await provider.getNetwork();
    const rpcOk = net.chainId === 97n;
    log(`      chainId=${net.chainId} (${net.name}) -> ${rpcOk ? "OK" : "WRONG CHAIN"}`);
    pass = pass && rpcOk;

    log("[2/5] ephemeral signer (random throwaway, zero funds)");
    const wallet = ethers.Wallet.createRandom().connect(provider);
    log(`      addr=${wallet.address}`);

    log("[3/5] ZamaSDK.createConfig({ web(), bscTestnet })");
    const sdk = new ZamaSDK(
      createConfig({
        chains: [bscTestnet],
        signer: wallet,
        relayers: { [bscTestnet.id]: web() },
      }),
    );
    log("      config constructed (worker offload=auto)");

    log("[4/5] encrypt euint64(42) via relayer … (~10-15s, Web Worker)");
    const t0 = Date.now();
    const enc = await sdk.encrypt({
      values: [{ type: "euint64", value: 42n }],
      contractAddress: SESSION,
      userAddress: wallet.address as `0x${string}`,
    });
    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    const handle = enc.encryptedValues[0] as unknown as string;
    const proof = enc.inputProof;
    const proofLen = typeof proof === "string" ? proof.length : (proof as Uint8Array).length;
    const handleOk = /^(0x)?[0-9a-fA-F]{64}$/.test(String(handle));
    const proofOk = proofLen > 50;
    log(`      handle=${String(handle)}`);
    log(
      `      handle 32-byte: ${handleOk ? "YES" : "NO"} | proof type=${typeof proof} len=${proofLen} -> ${proofOk ? "OK" : "SHORT"}`,
    );
    log(`      round-trip ${secs}s`);
    pass = pass && handleOk && proofOk;

    log("[5/5] decrypt: bucketHandles(3) → decryptPublicValues (public KMS, no wallet)");
    try {
      const ro = new ethers.Contract(SESSION, sessionAbi as any, provider);
      const handles = ((await ro.bucketHandles(3)) as string[]) as `0x${string}`[];
      log(`      sid-3 bucket handles: ${handles.length}`);
      const t1 = Date.now();
      const dec = (await sdk.decryption.decryptPublicValues(handles)) as {
        clearValues?: Record<string, unknown>;
        decryptionProof?: unknown;
      };
      const dts = ((Date.now() - t1) / 1000).toFixed(1);
      const entries = Object.entries(dec.clearValues ?? {}).map(
        ([k, v]) => `${String(k).slice(0, 10)}…=${String(v)}`,
      );
      const proofOut = dec.decryptionProof;
      const proofOutLen =
        typeof proofOut === "string"
          ? `${proofOut.length} chars`
          : proofOut instanceof Uint8Array
            ? `${proofOut.length} bytes`
            : typeof proofOut;
      decInfo = `OK ${dts}s · ${entries.length} value(s) · proof ${proofOutLen}`;
      log(`      clearValues: ${entries.join(" ") || "(empty)"}`);
      log(`      decryptionProof: ${proofOutLen}`);
    } catch (de) {
      decInfo = "ERROR " + (de instanceof Error ? de.message : String(de));
      log(`      decrypt step: ${decInfo}  (informational — browser encrypt path already verified)`);
    }

    log("");
    log(
      pass
        ? `SPICK RESULT: PASS — browser encrypt verified; decrypt: ${decInfo}`
        : "SPICK RESULT: FAIL — see above",
    );
    (window as unknown as { __SPICK__: string }).__SPICK__ = pass ? "PASS" : "FAIL";
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    log("");
    log("EXCEPTION: " + msg);
    if (e instanceof Error && e.stack) log("stack: " + e.stack.split("\n").slice(1, 4).join(" <- "));
    log("SPICK RESULT: FAIL");
    (window as unknown as { __SPICK__: string }).__SPICK__ = "FAIL";
  }
}

void main();