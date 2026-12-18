// Eksperimen: satu sdk.encrypt multi-nilai (euint8 side + euint8 tick + euint64 size)
// → berapa handle & berapa inputProof? (pola Zaku: SATU proof untuk semua)
import { ethers } from "ethers";
import { ZamaSDK, bscTestnet } from "@zama-fhe/sdk";
import { createConfig } from "@zama-fhe/sdk/ethers";
import { node } from "@zama-fhe/sdk/node";

const RPC = process.env.RPC_URL || "https://data-seed-prebsc-1-s1.bnbchain.org:8545";
const CONTRACT = "0x8beaBbb507c5067b29b157d7782491acAe094E30"; // kontrak spike (binding target saja)

const wallet = ethers.Wallet.createRandom().connect(new ethers.JsonRpcProvider(RPC));
const sdk = new ZamaSDK(createConfig({
  chains: [bscTestnet],
  signer: wallet,
  relayers: { [bscTestnet.id]: node() },
}));

const t0 = Date.now();
const result = await sdk.encrypt({
  values: [
    { type: "euint8", value: 1n },   // side: 1=buy
    { type: "euint8", value: 3n },   // tick: 3
    { type: "euint64", value: 250n }, // size
  ],
  contractAddress: CONTRACT,
  userAddress: wallet.address,
});
console.log("elapsed(ms):", Date.now() - t0);
console.log("encryptedValues count:", result.encryptedValues.length);
console.log("inputProof type:", typeof result.inputProof, "| bytes:", (result.inputProof.length - 2) / 2);
result.encryptedValues.forEach((v, i) => console.log(`handle[${i}]:`, v));
console.log(result.encryptedValues.length === 3 ? "MULTI_ENCRYPT_OK: 3 handles, 1 proof" : "UNEXPECTED_SHAPE");