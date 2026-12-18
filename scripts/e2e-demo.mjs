// BlindCross E2E demo — BSC testnet (chain 97).
//
// Two sessions x six encrypted orders (3 buy + 3 sell), uniform-price
// clearing via KMS-verified public decryption, ERC-7984 settlement,
// dust sweep. Every tx hash + gas is recorded to e2e-report.json.
// Clearing results are cross-checked against an independent JS
// reimplementation of computeClearing (no trust in the contract).
//
// Prereq: forge script script/DeployBlindCross.s.sol --rpc-url <chain97> --broadcast
// Never prints private keys. Maker wallets are ephemeral (in-memory only).
import { readFileSync, existsSync, writeFileSync } from "node:fs";
import { ethers } from "ethers";
import { ZamaSDK, bscTestnet } from "@zama-fhe/sdk";
import { createConfig } from "@zama-fhe/sdk/ethers";
import { node } from "@zama-fhe/sdk/node";

const RPC = process.env.RPC_URL || "https://data-seed-prebsc-1-s1.bnbchain.org:8545";
const CUSDC_MOCK = "0xbD875FBC6048461f703691793049Da082CeF9e78";
const USDC_MOCK = "0xf468c93b4f9c5fc72698d0674b7c5c61ced124dc";
const NUM_TICKS = 8;
const MIN_PRICE = 1_000_000n; // 1.00 cUSDC per lot (6 decimals)
const PRICE_STEP = 100_000n; // 0.10 per tick
const WINDOW_MIN = 3; // minutes — orders must land inside the window
const DEN = 10_000n;

// ---------------------------------------------------------------- deployer
let pk = process.env.PRIVATE_KEY;
for (const f of [".env", "../.env"]) {
  if (!pk && existsSync(f)) {
    const m = readFileSync(f, "utf8").match(/^\s*PRIVATE_KEY\s*=\s*["']?([^"'\r\n#]+)/m);
    if (m) pk = m[1].trim();
  }
}
if (!pk) throw new Error("PRIVATE_KEY not found (env or .env)");
const provider = new ethers.JsonRpcProvider(RPC);
const deployer = new ethers.Wallet(pk, provider);
console.log("deployer :", deployer.address);
console.log("balance  :", ethers.formatEther(await provider.getBalance(deployer.address)), "tBNB");

// ------------------------------------------------- deployed stack addresses
const run = JSON.parse(readFileSync("broadcast/DeployBlindCross.s.sol/97/run-latest.json", "utf8"));
const addrOf = (name) => {
  const t = run.transactions.find((t) => t.contractName === name);
  if (!t?.contractAddress) throw new Error(`not deployed: ${name} — run forge script first`);
  return t.contractAddress;
};
const acmeAddr = addrOf("ConfidentialAssetToken");
const sessionAddr = addrOf("BlindCrossSession");
console.log("ACME     :", acmeAddr);
console.log("session  :", sessionAddr);

const abiOf = (p) => JSON.parse(readFileSync(p, "utf8")).abi;
const session = new ethers.Contract(sessionAddr, abiOf("out/BlindCrossSession.sol/BlindCrossSession.json"), deployer);
const acme = new ethers.Contract(acmeAddr, abiOf("out/ConfidentialAssetToken.sol/ConfidentialAssetToken.json"), deployer);
const usdc = new ethers.Contract(USDC_MOCK, ["function mint(address,uint256)", "function approve(address,uint256)"], deployer);
const cusdc = new ethers.Contract(CUSDC_MOCK, ["function wrap(address,uint256)", "function setOperator(address,uint48)"], deployer);

const sdkFor = (wallet) =>
  new ZamaSDK(createConfig({ chains: [bscTestnet], signer: wallet, relayers: { [bscTestnet.id]: node() } }));

// ---------------------------------------------------------------- helpers
const rows = []; // gas/tx report rows
async function tracked(label, fn) {
  const tx = await fn;
  const rc = await tx.wait();
  if (rc.status !== 1) throw new Error(`${label} REVERTED: tx ${rc.hash}`);
  rows.push({ label, fn: label.split(" ")[0], tx: rc.hash, gasUsed: rc.gasUsed?.toString(), status: rc.status, from: tx.from });
  console.log(`  ✓ ${label}  gas=${rc.gasUsed}  tx=${rc.hash}`);
  return rc;
}

// Independent JS reimplementation of the contract's computeClearing.
function computeClearing(numTicks, minPrice, priceStep, buys, sells) {
  const buyAbove = new Array(numTicks).fill(0n);
  const sellBelow = new Array(numTicks).fill(0n);
  let suf = 0n;
  for (let t = numTicks - 1; t >= 0; t--) { suf += BigInt(buys[t] || 0); buyAbove[t] = suf; }
  let pre = 0n;
  for (let t = 0; t < numTicks; t++) { pre += BigInt(sells[t] || 0); sellBelow[t] = pre; }
  let bestT = 0, bestV = 0n;
  for (let t = 0; t < numTicks; t++) {
    const v = buyAbove[t] < sellBelow[t] ? buyAbove[t] : sellBelow[t];
    if (v > bestV) { bestV = v; bestT = t; }
    else if (v === bestV && v !== 0n) { bestT = t; } // tie -> highest tick
  }
  const B = buyAbove[bestT], S = sellBelow[bestT];
  const bpsBuy = bestV === 0n ? 0n : B > bestV ? (bestV * DEN) / B : DEN;
  const bpsSell = bestV === 0n ? 0n : S > bestV ? (bestV * DEN) / S : DEN;
  return { tStar: bestT, bpsBuy, bpsSell, volume: bestV, B, S, price: minPrice + BigInt(bestT) * priceStep };
}

function packWords(handles, clearValues) {
  let hex = "";
  for (const h of handles) {
    const v = clearValues[h.toLowerCase()] ?? clearValues[h];
    if (v === undefined) throw new Error("cleartext missing for handle " + h);
    hex += BigInt(v).toString(16).padStart(64, "0");
  }
  return "0x" + hex;
}

async function runSession(label, orders) {
  console.log(`\n================ ${label} ================`);
  // open session (learn id via staticCall, then send)
  const openArgs = [acmeAddr, CUSDC_MOCK, NUM_TICKS, MIN_PRICE, PRICE_STEP, WINDOW_MIN];
  const sid = await session.openSession.staticCall(...openArgs);
  await tracked(`${label} openSession`, session.openSession(...openArgs));
  const sidNum = Number(sid);

  // submit encrypted orders (one per maker: side/tick/size in ONE inputProof)
  for (const [i, o] of orders.entries()) {
    const m = makers[i];
    const sdk = sdkFor(m.wallet);
    const enc = await sdk.encrypt({
      values: [
        { type: "ebool", value: o.isBuy },
        { type: "euint8", value: o.tick },
        { type: "euint64", value: o.lots },
      ],
      contractAddress: sessionAddr,
      userAddress: m.address,
    });
    const sess = session.connect(m.wallet);
    await tracked(`${label} submitOrder#${i} ${o.isBuy ? "BUY" : "SELL"} t${o.tick} ${o.lots}lots`,
      sess.submitOrder(sidNum, enc.encryptedValues[0], enc.encryptedValues[1], enc.encryptedValues[2], enc.inputProof));
  }

  // wait out the window, then close (permissionless)
  const info0 = await session.getSessionInfo(sidNum);
  const windowEnds = Number(info0[7]);
  const waitMs = Math.max(0, windowEnds * 1000 + 20_000 - Date.now());
  console.log(`  … waiting ${(waitMs / 1000).toFixed(0)}s for window to end`);
  await new Promise((r) => setTimeout(r, waitMs));
  await tracked(`${label} closeSession`, session.closeSession(sidNum));

  // public decryption of bucket handles -> KMS-verified finalize
  const handles = await session.bucketHandles(sidNum);
  console.log(`  … decrypting ${handles.length} bucket handles (batch)`);
  const dec = await sdkFor(deployer).decryption.decryptPublicValues(handles);
  const packed = packWords(handles, dec.clearValues);
  await tracked(`${label} finalizeClearing`, session.finalizeClearing(sidNum, packed, dec.decryptionProof));

  // cross-check published clearing vs independent recomputation
  const buys = new Array(NUM_TICKS).fill(0), sells = new Array(NUM_TICKS).fill(0);
  for (const o of orders) (o.isBuy ? buys : sells)[o.tick] += o.lots;
  const exp = computeClearing(NUM_TICKS, MIN_PRICE, PRICE_STEP, buys, sells);
  const info = await session.getSessionInfo(sidNum);
  const got = { tStar: Number(info[8]), price: info[9], bpsBuy: info[10], bpsSell: info[11], volume: info[12] };
  console.log(`  clearing: expected t*=${exp.tStar} price=${exp.price} bpsB=${exp.bpsBuy} bpsS=${exp.bpsSell} vol=${exp.volume}`);
  console.log(`  clearing: contract t*=${got.tStar} price=${got.price} bpsB=${got.bpsBuy} bpsS=${got.bpsSell} vol=${got.volume}`);
  if (got.tStar !== exp.tStar || got.price !== exp.price || got.bpsBuy !== exp.bpsBuy ||
      got.bpsSell !== exp.bpsSell || got.volume !== exp.volume)
    throw new Error(`${label}: CLEARING MISMATCH — contract != independent recomputation`);
  console.log(`  ✓ clearing matches independent recomputation`);

  // settlement: every maker claims their order
  for (const [i, o] of orders.entries()) {
    const sess = session.connect(makers[i].wallet);
    await tracked(`${label} claimOrder#${i} (${o.isBuy ? "BUY" : "SELL"} t${o.tick})`, sess.claimOrder(sidNum, i));
  }

  // creator reclaims dust buffer
  await tracked(`${label} sweepResidual`, session.sweepResidual(sidNum));
  return { sid: sidNum, expected: exp, got };
}

// ---------------------------------------------------------------- makers
const makers = [];
for (let i = 0; i < 6; i++) {
  const w = ethers.Wallet.createRandom().connect(provider);
  makers.push({ wallet: w, address: w.address, key: w.privateKey });
}

// ------------------------------------------------- funding & setup (once)
console.log("\n---- funding 6 ephemeral makers ----");
for (const m of makers) await tracked(`fund maker ${m.address}`, deployer.sendTransaction({ to: m.address, value: ethers.parseEther("0.003") }));

for (const m of makers) {
  // cash leg: public-mint USDCMock, then SHIELD into confidential cUSDCMock.
  // NOTE: raw cUSDCMock.wrap(address,uint256) does NOT mint a confidential
  // balance (verified on-chain 18 Des: confidentialBalanceOf stays 0x0 even
  // for the holder). WrappedToken.shield() orchestrates the correct ERC-165
  // path (approveAndWrap here, ERC-1363 not supported) and DOES mint it
  // (verified: non-zero handle). This was the E2E CLEARING-MISMATCH root cause.
  await tracked(`mint USDC ${m.address}`, usdc.mint(m.address, 50_000_000n));
  const sdkM = sdkFor(m.wallet);
  const wrapped = sdkM.createWrappedToken(CUSDC_MOCK);
  const shieldRes = await wrapped.shield(50_000_000n);
  const shieldTx = shieldRes.txHash ?? shieldRes.hash;
  if (!shieldTx) throw new Error("shield: SDK returned no txHash");
  // The SDK can return before the tx is mined; a raw getTransactionReceipt
  // races and yields null -> false "shield REVERTED". waitForTransaction
  // blocks until mined. (The wrap really succeeds on-chain: status=1 +
  // confidentialBalanceOf non-zero, verified 18 Des maker 0x31575F06.)
  const shieldRc = await provider.waitForTransaction(shieldTx);
  if (!shieldRc || shieldRc.status !== 1) throw new Error(`shield REVERTED: ${shieldTx}`);
  rows.push({ label: `shield -> cUSDC ${m.address}`, fn: "shield", tx: shieldTx, gasUsed: shieldRc.gasUsed?.toString(), status: shieldRc.status, from: m.address });
  console.log(`  ✓ shield -> cUSDC ${m.address}  gas=${shieldRc.gasUsed}  tx=${shieldTx}`);
  // operator approvals: session may pull BOTH tokens (contract requires both)
  const cusdcM = cusdc.connect(m.wallet);
  await tracked(`setOperator ACME ${m.address}`, acme.connect(m.wallet).setOperator(sessionAddr, 2n ** 48n - 1n));
  await tracked(`setOperator cUSDC ${m.address}`, cusdcM.setOperator(sessionAddr, 2n ** 48n - 1n));
  sdkM.terminate?.();
}
// asset leg: sellers need ACME escrow (minted by deployer = ACME owner)
const sellers = [1, 3, 5];
for (const i of sellers) await tracked(`mint ACME seller#${i}`, acme.mint(makers[i].address, 25_000_000n)); // 25 lots

// ---------------------------------------------------------------- sessions
// Session 1: dust = 1 lot (buy side oversubscribed, floor division on sells).
const orders1 = [
  { isBuy: true, tick: 5, lots: 10 },
  { isBuy: false, tick: 4, lots: 8 },
  { isBuy: true, tick: 3, lots: 6 },
  { isBuy: false, tick: 6, lots: 12 },
  { isBuy: true, tick: 6, lots: 4 },
  { isBuy: false, tick: 2, lots: 10 },
];
// Session 2: dust = 0 (sell side constrained, fills 100%).
const orders2 = [
  { isBuy: true, tick: 4, lots: 12 },
  { isBuy: false, tick: 3, lots: 10 },
  { isBuy: true, tick: 6, lots: 8 },
  { isBuy: false, tick: 5, lots: 6 },
  { isBuy: true, tick: 2, lots: 15 },
  { isBuy: false, tick: 7, lots: 4 },
];

const s1 = await runSession("SESSION 1", orders1);
const s2 = await runSession("SESSION 2", orders2);

// ---------------------------------------------------------------- report
const report = {
  network: "BSC testnet (97)",
  rpc: RPC,
  timestamp: new Date().toISOString(),
  deployer: deployer.address,
  acme: acmeAddr,
  session: sessionAddr,
  cusdcMock: CUSDC_MOCK,
  usdcMock: USDC_MOCK,
  makers: makers.map((m) => m.address),
  sessions: [
    { label: "SESSION 1", sid: s1.sid, orders: orders1, expectedClearing: s1.expected, contractClearing: s1.got },
    { label: "SESSION 2", sid: s2.sid, orders: orders2, expectedClearing: s2.expected, contractClearing: s2.got },
  ],
  transactions: rows,
};
writeFileSync("e2e-report.json", JSON.stringify(report, (k, v) => typeof v === "bigint" ? v.toString() : v, 2));

const totalGas = rows.reduce((a, r) => a + BigInt(r.gasUsed || 0), 0n);
console.log("\n================ SUMMARY ================");
console.log(`txs: ${rows.length} | total gas: ${totalGas} | report: e2e-report.json`);
for (const s of report.sessions)
  console.log(`${s.label}: sid=${s.sid} t*=${s.contractClearing.tStar} price=${s.contractClearing.price} vol=${s.contractClearing.volume} ✓`);
console.log("E2E OK");
// Force exit: the ethers provider keeps an open polling timer, so the event
// loop never drains on its own and the process would hang after "E2E OK".
process.exit(0);