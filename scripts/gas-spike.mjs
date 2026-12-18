// Gas spike runner: measures REAL BSC testnet gas for submitOrder + closeSession.
// Prereqs:
//   - SpikeAccumulator deployed (address in SPIKE_ADDRESS, or deployments.json)
//   - .env with PRIVATE_KEY of a funded test wallet (tBNB from faucet)
// Never prints the private key. Usage:
//   node scripts/gas-spike.mjs [numOrders]
import { readFileSync, existsSync, writeFileSync } from "node:fs";
import { ethers } from "ethers";
import { ZamaSDK, bscTestnet } from "@zama-fhe/sdk";
import { createConfig } from "@zama-fhe/sdk/ethers";
import { node } from "@zama-fhe/sdk/node";

const RPC = process.env.RPC_URL || "https://data-seed-prebsc-1-s1.bnbchain.org:8545";
const NUM_ORDERS = Math.min(Number(process.argv[2] || 8), 16);

// --- config / secrets -------------------------------------------------------
let pk = process.env.PRIVATE_KEY;
for (const f of [".env", "../.env"]) {
  if (!pk && existsSync(f)) {
    const env = readFileSync(f, "utf8");
    const m = env.match(/^\s*PRIVATE_KEY\s*=\s*["']?([^"'\r\n#]+)/m);
    if (m) pk = m[1].trim();
  }
}
if (!pk) throw new Error("PRIVATE_KEY missing (put it in app/.env — gitignored; never paste in chat)");

let spikeAddress = process.env.SPIKE_ADDRESS;
if (!spikeAddress && existsSync("deployments.json")) {
  spikeAddress = JSON.parse(readFileSync("deployments.json", "utf8")).spikeAccumulator;
}
if (!spikeAddress) throw new Error("SPIKE_ADDRESS missing (deploy first: forge script script/DeploySpike.s.sol)");

// --- ABI from forge artifact ------------------------------------------------
const artifact = JSON.parse(readFileSync("out/SpikeAccumulator.sol/SpikeAccumulator.json", "utf8"));
const abi = artifact.abi;

// --- providers --------------------------------------------------------------
const provider = new ethers.JsonRpcProvider(RPC);
const wallet = new ethers.Wallet(pk, provider);
console.log("deployer/submitter:", wallet.address);
console.log("chain:", bscTestnet.id, "| RPC:", RPC);
const bal = await provider.getBalance(wallet.address);
console.log("balance (tBNB):", ethers.formatEther(bal));
if (bal === 0n) throw new Error("wallet has no tBNB — fund via BNB Chain testnet faucet");

const sdk = new ZamaSDK(
  createConfig({ chains: [bscTestnet], signer: wallet, relayers: { [bscTestnet.id]: node() } }),
);
const spike = new ethers.Contract(spikeAddress, abi, wallet);

const numTicks = await spike.numTicks();
console.log("numTicks:", numTicks.toString(), "| spike:", spikeAddress);

// --- submit encrypted orders -------------------------------------------------
const sizes = [100n, 50n, 80n, 20n, 150n, 75n, 200n, 60n, 90n, 45n, 110n, 55n, 130n, 70n, 160n, 85n];
const gasRows = [];

for (let i = 0; i < NUM_ORDERS; i++) {
  const side = i % 2 === 0 ? 0 : 1; // 0=Buy 1=Sell
  const tick = i % Number(numTicks);
  const size = sizes[i];

  const enc = await sdk.encrypt({
    values: [{ type: "euint64", value: size }],
    contractAddress: spikeAddress,
    userAddress: wallet.address,
  });

  const tx = await spike.submitOrder(side, tick, enc.encryptedValues[0], enc.inputProof);
  const receipt = await tx.wait();
  gasRows.push({ fn: `submitOrder[${side === 0 ? "B" : "S"} t${tick}] size=${size}`, gas: receipt.gasUsed, status: receipt.status, tx: receipt.hash });
  console.log(`order ${i + 1}/${NUM_ORDERS}: side=${side === 0 ? "Buy" : "Sell"} tick=${tick} size=${size} gas=${receipt.gasUsed} tx=${receipt.hash}`);
}

// --- close session -----------------------------------------------------------
const txClose = await spike.closeSession();
const closeReceipt = await txClose.wait();
gasRows.push({ fn: "closeSession", gas: closeReceipt.gasUsed, status: closeReceipt.status, tx: closeReceipt.hash });
console.log(`closeSession: gas=${closeReceipt.gasUsed} tx=${closeReceipt.hash}`);

// --- verify on-chain state ----------------------------------------------------
const orderCount = await spike.orderCount();
const closed = await spike.closed();
console.log("orderCount:", orderCount.toString(), "| closed:", closed);

// --- report -------------------------------------------------------------------
console.log("\n=== GAS REPORT (BSC testnet, chain 97) ===");
for (const r of gasRows) console.log(`${r.fn.padEnd(28)} gas=${String(r.gas).padStart(7)} status=${r.status} ${r.tx}`);
const submits = gasRows.filter((r) => r.fn.startsWith("submitOrder"));
const avgSubmit = submits.reduce((a, r) => a + r.gas, 0n) / BigInt(submits.length);
console.log(`\navg submitOrder gas: ${avgSubmit}`);
console.log(`closeSession gas:    ${gasRows[gasRows.length - 1].gas} (numTicks=${numTicks})`);
console.log(`deploy tx (from deployments.json): ${JSON.parse(readFileSync("deployments.json", "utf8")).deployTx || "n/a"}`);

// persist measurement artifact
const out = {
  chain: "bsc-testnet-97",
  measuredAt: new Date().toISOString(),
  spikeAddress,
  numTicks: Number(numTicks),
  orders: NUM_ORDERS,
  rows: gasRows.map((r) => ({ ...r, gas: r.gas.toString() })),
  avgSubmitOrderGas: avgSubmit.toString(),
  closeSessionGas: gasRows[gasRows.length - 1].gas.toString(),
};
writeFileSync("gas-report.json", JSON.stringify(out, null, 2));
console.log("\nartifact written: gas-report.json");