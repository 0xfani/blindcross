// Smoke test: validate the Zama relayer encryption path for bscTestnet (chain 97).
// Runs with an EPHEMERAL throwaway signer — no funds, no gas, nothing on-chain.
// Purpose: prove `sdk.encrypt` works keyless against https://relayer.testnet.zama.org
// BEFORE we spend anything on the real deploy.
import { ethers } from "ethers";
import { ZamaSDK, bscTestnet } from "@zama-fhe/sdk";
import { createConfig } from "@zama-fhe/sdk/ethers";
import { node } from "@zama-fhe/sdk/node";

const wallet = ethers.Wallet.createRandom(); // ephemeral; key is NEVER logged
const provider = new ethers.JsonRpcProvider(
  process.env.RPC_URL || "https://data-seed-prebsc-1-s1.bnbchain.org:8545",
);
const connected = wallet.connect(provider); // signer needs a provider for chain reads
console.log("chain:", bscTestnet.id, "| relayer:", bscTestnet.relayerUrl);
console.log("ephemeral address:", connected.address);

const config = createConfig({
  chains: [bscTestnet],
  signer: connected,
  relayers: { [bscTestnet.id]: node() },
});
const sdk = new ZamaSDK(config);

const t0 = Date.now();
const result = await sdk.encrypt({
  values: [{ type: "euint64", value: 123n }],
  contractAddress: "0x0000000000000000000000000000000000000001", // dummy router (binding only)
  userAddress: connected.address,
});
const ms = Date.now() - t0;

const handle = result.encryptedValues[0];
console.log("encrypted handle:", handle);
console.log("inputProof bytes:", (result.inputProof.length - 2) / 2);
console.log("encrypt round-trip:", ms, "ms");

if (!/^0x[0-9a-fA-F]{64}$/.test(handle)) throw new Error("bad handle format");
if (result.inputProof.length < 100) throw new Error("inputProof too short");
console.log("SMOKE OK: relayer encryption path works keyless on bscTestnet preset");