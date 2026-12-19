// Dump REAL demo seed data (sid 3 & 4) from e2e-report.json + live chain reads
// into frontend/src/lib/demo-data.json — powers no-wallet demo mode (#15),
// outsider view (#13) and fill receipts (#14). No fabrication: orders and
// clearing come from the E2E report; maker/tx parsed from report labels;
// block timestamps + session params read live from the RPC.
// Run from app/:  node scripts/dump-demo-seed.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ethers } from "ethers";

const report = JSON.parse(
  readFileSync(fileURLToPath(new URL("../e2e-report.json", import.meta.url)), "utf8"),
);
const RPC = report.rpc || "https://data-seed-prebsc-1-s1.bnbchain.org:8545";
const provider = new ethers.JsonRpcProvider(RPC);

// Report fn values: "SESSION" (lifecycle + orders + claims), setOperator, mint,
// shield, fund. The real function name lives INSIDE the label, e.g.
// "SESSION 1 submitOrder#0 BUY t5 10lots" / "SESSION 1 claimOrder#0 (BUY t5)".
async function timeOf(tx) {
  try {
    const rc = await provider.getTransactionReceipt(tx);
    if (!rc) return { blockNumber: null, timestamp: null };
    const blk = await provider.getBlock(rc.blockNumber);
    return { blockNumber: Number(rc.blockNumber), timestamp: blk ? Number(blk.timestamp) : null };
  } catch {
    return { blockNumber: null, timestamp: null };
  }
}

const sessionRows = report.transactions.filter((t) => t.fn === "SESSION");
const rows = [];
for (const t of sessionRows) rows.push({ ...t, ...(await timeOf(t.tx)) });
console.log(`fetched block timestamps for ${rows.length} SESSION txs`);

const sessionAbi = JSON.parse(
  readFileSync(fileURLToPath(new URL("../frontend/src/lib/BlindCrossSession.json", import.meta.url)), "utf8"),
);
const sessionContract = new ethers.Contract(report.session, sessionAbi, provider);

const parseOrderLabel = (s) => {
  const m = s.match(/submitOrder#(\d+)\s+(BUY|SELL)\s+t(\d+)\s+(\d+)lots/);
  return m ? { k: Number(m[1]), isBuy: m[2] === "BUY", tick: Number(m[3]), lots: Number(m[4]) } : null;
};
const parseClaimLabel = (s) => {
  const m = s.match(/claimOrder#(\d+)\s+\((BUY|SELL) t(\d+)\)/);
  return m ? { k: Number(m[1]), isBuy: m[2] === "BUY", tick: Number(m[3]) } : null;
};

const sessions = [];
for (const s of report.sessions) {
  const tag = s.label; // "SESSION 1" (= sid 3) / "SESSION 2" (= sid 4)
  const orders = s.orders.map((o) => ({
    isBuy: o.isBuy, tick: o.tick, lots: o.lots,
    maker: null, tx: null, gasUsed: null, blockNumber: null, timestamp: null,
  }));
  const claims = s.orders.map((o, k) => ({
    orderIndex: k, isBuy: o.isBuy, tick: o.tick, lots: o.lots,
    maker: null, tx: null, gasUsed: null, blockNumber: null, timestamp: null,
  }));
  const life = {};
  let ordersMapped = 0;
  let claimsMapped = 0;
  for (const r of rows) {
    if (!r.label.startsWith(tag + " ")) continue;
    const rest = r.label.slice(tag.length + 1);
    const rec = { tx: r.tx, from: r.from, gasUsed: r.gasUsed, blockNumber: r.blockNumber, timestamp: r.timestamp };
    const po = parseOrderLabel(rest);
    const pc = parseClaimLabel(rest);
    if (po) {
      const tgt = orders[po.k];
      if (tgt && tgt.isBuy === po.isBuy && tgt.tick === po.tick && tgt.lots === po.lots) {
        Object.assign(tgt, rec, { maker: r.from });
        ordersMapped++;
      } else {
        console.log(`MISMATCH order ${tag} #${po.k}: label=${JSON.stringify(po)} report=${JSON.stringify(s.orders[po.k])}`);
      }
    } else if (pc) {
      const tgt = claims[pc.k];
      if (tgt && tgt.isBuy === pc.isBuy && tgt.tick === pc.tick) {
        Object.assign(tgt, rec, { maker: r.from });
        claimsMapped++;
      } else {
        console.log(`MISMATCH claim ${tag} #${pc.k}: label=${JSON.stringify(pc)} report=${JSON.stringify(s.orders[pc.k])}`);
      }
    } else if (["openSession", "closeSession", "finalizeClearing", "sweepResidual"].includes(rest)) {
      life[rest] = rec;
    } else {
      console.log(`UNPARSED: "${r.label}"`);
    }
  }

  // live chain reads (14 fields; order confirmed from BlindCrossSession.sol:529)
  let chainInfo = null;
  try {
    const raw = await sessionContract.getSessionInfo(s.sid);
    chainInfo = raw.map((v) => (typeof v === "bigint" ? v.toString() : String(v)));
  } catch (e) {
    chainInfo = "ERROR " + (e?.message ?? e);
  }

  sessions.push({
    sid: s.sid, label: tag, orders, claims, life,
    expectedClearing: s.expectedClearing, contractClearing: s.contractClearing, chainInfo,
  });
  console.log(`${tag} (sid ${s.sid}): orders ${ordersMapped}/6 · claims ${claimsMapped}/6 · life=[${Object.keys(life).join(",")}]`);
  console.log(`chainInfo[${s.sid}]: ${JSON.stringify(chainInfo)}`);
}

const setOperators = report.transactions
  .filter((t) => t.fn === "setOperator")
  .map((t) => ({ label: t.label, tx: t.tx, from: t.from, gasUsed: t.gasUsed }));

const out = {
  source: "e2e-report.json (settlement run #5) + live RPC reads — REAL on-chain data, do not fabricate",
  e2eRunAt: report.timestamp ?? null,
  deployer: report.deployer ?? null,
  contracts: { session: report.session, acme: report.acme, cusdcMock: report.cusdcMock, usdcMock: report.usdcMock },
  market: { numTicks: 8, minPrice: "1000000", priceStep: "100000" },
  phaseNames: ["Open", "Closed", "Cleared", "Settled"],
  makers: report.makers,
  sessions,
  setOperators,
};
const dest = fileURLToPath(new URL("../frontend/src/lib/demo-data.json", import.meta.url));
writeFileSync(dest, JSON.stringify(out, null, 1));
console.log("WROTE frontend/src/lib/demo-data.json —", JSON.stringify(out).length, "compact bytes");
process.exit(0);