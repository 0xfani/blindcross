// BlindCross DIRECTIVE #3 — wallet-mode lifecycle test (BSC testnet, chain 97).
//
// Demo wallet = PERSISTENT. Key file: /home/boa/blindcross/.demo-wallet.key
// (chmod 600, OUTSIDE the git repo). NEVER prints the key — address only.
//
// PHASES (env PHASE=***
//   fund : fund demo wallet only (0.05 tBNB + mint USDC + shield + ACME mint).
//          No session opened — the UI test (or PHASE=open) opens one right
//          before its 3-minute window.
//   open : funding guards + openSession (fallback if UI cannot open one).
//   life : full lifecycle on a NEW session: openSession -> setOperator x2 ->
//          submitOrder 1 BUY + 1 SELL -> wait window -> closeSession ->
//          decryptPublicValues -> finalizeClearing -> cross-check ->
//          claimOrder x2 -> state reads.
//
// Tx hashes append to wallet-lifecycle-txs.json IMMEDIATELY (crash-safe for
// long background runs). Final report: wallet-lifecycle-report.json.
import { readFileSync, existsSync, writeFileSync } from "node:fs";
import { ethers } from "ethers";
import { ZamaSDK, bscTestnet } from "@zama-fhe/sdk";
import { createConfig } from "@zama-fhe/sdk/ethers";
import { node } from "@zama-fhe/sdk/node";

const RPC = process.env.RPC_URL || "https://data-seed-prebsc-1-s1.bnbchain.org:8545";
const CUSDC_MOCK = "0xbD875FBC6048461f703691793049Da082CeF9e78";
const USDC_MOCK = "0xf468c93b4f9c5fc72698d0674b7c5c61ced124dc";
const deployment = JSON.parse(readFileSync(new URL("../deployments.json", import.meta.url), "utf8"));
if (deployment.chainId !== 97) throw new Error("Only BSC testnet is supported");
const SESSION_ADDR = deployment.contracts.blindCrossSession;
const ACME_ADDR = deployment.contracts.confidentialAssetToken;
const NUM_TICKS = 8;
const MIN_PRICE = 1_000_000n; // 1.00 cUSDC per lot (6 decimals)
const PRICE_STEP = 100_000n; // 0.10 per tick
const WINDOW_MIN = 3; // minutes — orders must land inside the window
const DEN = 10_000n;
const KEYFILE = process.env.KEYFILE || "/home/boa/blindcross/.demo-wallet.key";
const TXFILE = `wallet-lifecycle-txs-${SESSION_ADDR}.json`;
const PHASE = (process.env.PHASE || "fund").toLowerCase();
if (!["fund", "open", "life"].includes(PHASE)) throw new Error("PHASE must be fund|open|life");

// ---------------------------------------------------------------- keys
let pk = process.env.PRIVATE_KEY;
for (const f of [".env", "../.env"]) {
  if (!pk && existsSync(f)) {
    const m = readFileSync(f, "utf8").match(/^\s*PRIVATE_KEY\s*=\s*["']?([^"'\r\n#]+)/m);
    if (m) pk = m[1].trim();
  }
}
if (!pk) throw new Error("deployer key missing - check env or .env file");

if (!existsSync(KEYFILE)) throw new Error("demo wallet keyfile missing: " + KEYFILE);
const raw = readFileSync(KEYFILE, "utf8").trim();
let demoAddress, demoKey;
if (raw.startsWith("{")) {
  const j = JSON.parse(raw);
  demoKey = j.privateKey;
  demoAddress = j.address;
} else {
  // Token-based: works for "addr key", labeled output, any separators.
  const toks = raw.split(/[\s,;]+/).filter(Boolean);
  demoAddress = toks.find((t) => /^0x[0-9a-fA-F]{40}$/.test(t));
  demoKey = toks.find((t) => /^0x[0-9a-fA-F]{64}$/.test(t));
}
if (!demoKey || !demoAddress) throw new Error("keyfile parse failed (no 40-hex addr / 64-hex key found)");

const provider = new ethers.JsonRpcProvider(RPC);
if ((await provider.getNetwork()).chainId !== 97n) throw new Error("Wrong RPC chain");
const deployer = new ethers.Wallet(pk, provider);
const demo = new ethers.Wallet(demoKey, provider);
if (demo.address.toLowerCase() !== demoAddress.toLowerCase())
  throw new Error("keyfile address mismatch — refusing to run");
console.log(`PHASE=${PHASE}`);
console.log("deployer :", deployer.address);
console.log("demo     :", demo.address);
console.log("deployer bal:", ethers.formatEther(await provider.getBalance(deployer.address)), "tBNB");

// ---------------------------------------------------------------- contracts
const abiOf = (p) => JSON.parse(readFileSync(p, "utf8")).abi;
const session = new ethers.Contract(SESSION_ADDR, abiOf("out/BlindCrossSession.sol/BlindCrossSession.json"), deployer);
const acme = new ethers.Contract(ACME_ADDR, abiOf("out/ConfidentialAssetToken.sol/ConfidentialAssetToken.json"), deployer);
const usdc = new ethers.Contract(USDC_MOCK, ["function mint(address,uint256)"], deployer);
const cusdc = new ethers.Contract(CUSDC_MOCK, [
  "function setOperator(address,uint48)",
  "function confidentialBalanceOf(address) view returns (bytes32)",
], deployer);
const acmeView = new ethers.Contract(ACME_ADDR, ["function confidentialBalanceOf(address) view returns (bytes32)"], deployer);

const sdkFor = (wallet) =>
  new ZamaSDK(createConfig({ chains: [bscTestnet], signer: wallet, relayers: { [bscTestnet.id]: node() } }));

// ---------------------------------------------------------------- tx log
function loadTxs() {
  try { return JSON.parse(readFileSync(TXFILE, "utf8")); } catch { return []; }
}
const txLog = loadTxs();
const saveTxs = () => writeFileSync(TXFILE, JSON.stringify(txLog, null, 2));
const rows = [];
async function tracked(label, fn) {
  const tx = await fn;
  const rc = await tx.wait();
  const row = { label, tx: rc.hash, gasUsed: rc.gasUsed?.toString(), status: rc.status, from: tx.from, at: new Date().toISOString() };
  if (rc.status !== 1) {
    row.failed = true;
    txLog.push(row); saveTxs();
    throw new Error(`${label} REVERTED: tx ${rc.hash}`);
  }
  txLog.push(row); saveTxs();
  rows.push(row);
  console.log(`  ✓ ${label}  gas=${rc.gasUsed}  tx=${rc.hash}`);
  return rc;
}

// Independent JS reimplementation of the contract's computeClearing (e2e pattern).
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
    else if (v === bestV && v !== 0n) { bestT = t; }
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

const openArgs = [ACME_ADDR, CUSDC_MOCK, NUM_TICKS, MIN_PRICE, PRICE_STEP, WINDOW_MIN];

// ---------------------------------------------------------------- funding
console.log("\n---- funding demo wallet (DoD steps 2-3) ----");
const demoBal = await provider.getBalance(demo.address);
if (demoBal < ethers.parseEther("0.04")) {
  await tracked("fund demo 0.05 tBNB", deployer.sendTransaction({ to: demo.address, value: ethers.parseEther("0.05") }));
} else {
  console.log("  • demo has gas already, skip transfer");
}

const cusdcBal0 = await cusdc.confidentialBalanceOf(demo.address);
if (cusdcBal0 === ethers.ZeroHash) {
  await tracked(`mint USDC ${demo.address}`, usdc.mint(demo.address, 50_000_000n));
  const sdkD = sdkFor(demo);
  const wrapped = sdkD.createWrappedToken(CUSDC_MOCK);
  const shieldRes = await wrapped.shield(50_000_000n);
  const shieldTx = shieldRes.txHash ?? shieldRes.hash;
  if (!shieldTx) throw new Error("shield: SDK returned no txHash");
  const shieldRc = await provider.waitForTransaction(shieldTx);
  if (!shieldRc || shieldRc.status !== 1) throw new Error(`shield REVERTED: ${shieldTx}`);
  const row = { label: `shield -> cUSDC ${demo.address}`, tx: shieldTx, gasUsed: shieldRc.gasUsed?.toString(), status: shieldRc.status, from: demo.address, at: new Date().toISOString() };
  txLog.push(row); saveTxs(); rows.push(row);
  console.log(`  ✓ shield -> cUSDC  gas=${shieldRc.gasUsed}  tx=${shieldTx}`);
  sdkD.terminate?.();
} else {
  console.log("  • cUSDC already sealed:", cusdcBal0.slice(0, 12) + "…");
}

const acmeBal0 = await acmeView.confidentialBalanceOf(demo.address);
if (acmeBal0 === ethers.ZeroHash) {
  await tracked(`mint ACME ${demo.address}`, acme.mint(demo.address, 25_000_000n));
} else {
  console.log("  • ACME already funded");
}

// ---------------------------------------------------------------- phases
if (PHASE === "fund") {
  writeFileSync("wallet-lifecycle-report.json", JSON.stringify({
    phase: "fund", timestamp: new Date().toISOString(), demoWallet: demo.address,
    balances: {
      tBNB: (await provider.getBalance(demo.address)).toString(),
      cusdcHandle: await cusdc.confidentialBalanceOf(demo.address),
      acmeHandle: await acmeView.confidentialBalanceOf(demo.address),
    },
    txs: txLog, status: "OK",
  }, null, 2));
  console.log("\nPHASE=fund done. REPORT -> wallet-lifecycle-report.json");
  process.exit(0);
}

console.log("\n---- wallet-mode lifecycle (DoD step 4) ----");
// SID env > 0 = reuse an existing session (skip openSession/operator/orders —
// contract rule AlreadyOrdered(): one order per wallet per session)
const REUSE = Number(process.env.SID || 0);
const sid = REUSE ? BigInt(REUSE) : await session.openSession.staticCall(...openArgs);
if (!REUSE) await tracked("openSession", session.openSession(...openArgs));
const sidNum = Number(sid);
console.log("  sid =", sidNum, REUSE ? "(REUSE)" : "(new)");
if (PHASE === "open") {
  writeFileSync("wallet-lifecycle-report.json", JSON.stringify({
    phase: "open", timestamp: new Date().toISOString(), sid: sidNum, demoWallet: demo.address,
    windowEnds: Number((await session.getSessionInfo(sidNum))[7]), txs: txLog, status: "OK",
  }, null, 2));
  console.log(`\nPHASE=open done. SID=${sidNum}. REPORT -> wallet-lifecycle-report.json`);
  process.exit(0);
}

// PHASE=life — full lifecycle on the session (new, or REUSE via SID env)
// REUSE case (sid 8): order#0 BUY t5 10lots already on-chain (tx 0x0b3b48fe…);
// a 2nd order from the same wallet reverts AlreadyOrdered() = 0x70f129b4.
const orders = REUSE
  ? [{ isBuy: true, tick: 5, lots: 10 }]
  : [
      { isBuy: true, tick: 5, lots: 10 },
      { isBuy: false, tick: 4, lots: 8 },
    ];

// operator approvals (rule #8): session contract may pull BOTH tokens
if (!REUSE) {
  await tracked("setOperator ACME (demo)", acme.connect(demo).setOperator(SESSION_ADDR, 2n ** 48n - 1n));
  await tracked("setOperator cUSDC (demo)", cusdc.connect(demo).setOperator(SESSION_ADDR, 2n ** 48n - 1n));
}

// submit encrypted orders from the demo wallet (skipped on REUSE — already on-chain)
for (const [i, o] of (REUSE ? [] : orders).entries()) {
  const sdkD = sdkFor(demo);
  const enc = await sdkD.encrypt({
    values: [
      { type: "ebool", value: o.isBuy },
      { type: "euint8", value: o.tick },
      { type: "euint64", value: o.lots },
    ],
    contractAddress: SESSION_ADDR,
    userAddress: demo.address,
  });
  const sess = session.connect(demo);
  await tracked(`submitOrder#${i} ${o.isBuy ? "BUY" : "SELL"} t${o.tick} ${o.lots}lots`,
    sess.submitOrder(sidNum, enc.encryptedValues[0], enc.encryptedValues[1], enc.encryptedValues[2], enc.inputProof));
  sdkD.terminate?.();
}

// wait out the window, then close (permissionless)
const info0 = await session.getSessionInfo(sidNum);
const windowEnds = Number(info0[7]);
const waitMs = Math.max(0, windowEnds * 1000 + 20_000 - Date.now());
console.log(`  … waiting ${(waitMs / 1000).toFixed(0)}s for window to end`);
await new Promise((r) => setTimeout(r, waitMs));
await tracked("closeSession", session.closeSession(sidNum));

// public decryption of bucket handles -> KMS-verified finalize
const handles = await session.bucketHandles(sidNum);
console.log(`  … decrypting ${handles.length} bucket handles (batch)`);
const sdkDec = sdkFor(deployer);
const dec = await sdkDec.decryption.decryptPublicValues(handles);
const packed = packWords(handles, dec.clearValues);
await tracked("finalizeClearing", session.finalizeClearing(sidNum, packed, dec.decryptionProof));
sdkDec.terminate?.();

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
  throw new Error("CLEARING MISMATCH — contract != independent recomputation");
console.log("  ✓ clearing matches independent recomputation");

// settlement: demo wallet claims both orders
for (const [i, o] of orders.entries()) {
  const sess = session.connect(demo);
  await tracked(`claimOrder#${i} (${o.isBuy ? "BUY" : "SELL"} t${o.tick})`, sess.claimOrder(sidNum, i));
}

// state reads: confidential balances after settlement (skill rule: state != log)
const cusdcAfter = await cusdc.confidentialBalanceOf(demo.address);
const acmeAfter = await acmeView.confidentialBalanceOf(demo.address);
const demoBalAfter = await provider.getBalance(demo.address);
console.log("demo cUSDC sealed handle :", cusdcAfter.slice(0, 14) + "…", cusdcAfter === ethers.ZeroHash ? "(ZERO)" : "(non-zero ✓)");
console.log("demo ACME  sealed handle :", acmeAfter.slice(0, 14) + "…", acmeAfter === ethers.ZeroHash ? "(ZERO)" : "(non-zero)");
console.log("demo tBNB after          :", ethers.formatEther(demoBalAfter));

// ---------------------------------------------------------------- report
writeFileSync("wallet-lifecycle-report.json", JSON.stringify({
  network: "BSC testnet (97)",
  rpc: RPC,
  phase: "life",
  timestamp: new Date().toISOString(),
  deployer: deployer.address,
  demoWallet: demo.address,
  acme: ACME_ADDR,
  session: SESSION_ADDR,
  cusdcMock: CUSDC_MOCK,
  sid: sidNum,
  orders,
  clearingExpected: { tStar: exp.tStar, price: exp.price.toString(), bpsBuy: exp.bpsBuy.toString(), bpsSell: exp.bpsSell.toString(), volume: exp.volume.toString() },
  clearingContract: { tStar: got.tStar, price: got.price.toString(), bpsBuy: got.bpsBuy.toString(), bpsSell: got.bpsSell.toString(), volume: got.volume.toString() },
  balancesAfter: { cusdcHandle: cusdcAfter, acmeHandle: acmeAfter, tBNB: demoBalAfter.toString() },
  txs: txLog,
  status: "OK",
}, null, 2));
console.log("\nREPORT -> wallet-lifecycle-report.json  status=OK");
process.exit(0);