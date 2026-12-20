import fs from "node:fs";
import { dirname } from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { ethers as E } from "ethers";
const read = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const write = (p, d) => {
  fs.writeFileSync(p + ".tmp", JSON.stringify(d, null, 2) + "\n", {
    mode: 0o600,
    flush: true,
  });
  fs.renameSync(p + ".tmp", p);
  const dir = fs.openSync(dirname(p), "r");
  try {
    fs.fsyncSync(dir);
  } finally {
    fs.closeSync(dir);
  }
};
const art = (n) => read(`out/${n}.sol/${n}.json`);
const A = "ConfidentialAssetToken",
  S = "BlindCrossSession";
const eq = (a, b) => a?.toLowerCase() === b?.toLowerCase();
const signer = async (dep, p) => {
  assert.equal(dep.chainId, 97);
  assert.equal(dep.rpc, "https://data-seed-prebsc-1-s1.bnbchain.org:8545");
  assert.equal(await p.send("eth_chainId", []), "0x61");
  const w = new E.Wallet(process.env.PRIVATE_KEY, p);
  delete process.env.PRIVATE_KEY;
  if (process.env.DEPLOYER_ADDRESS)
    assert(eq(w.address, process.env.DEPLOYER_ADDRESS));
  return w;
};
let step = "preflight";
function fail(e) {
  console.error("STOP", step, e.code || e.name);
  process.exit(1);
}
import { ZamaSDK, bscTestnet } from "@zama-fhe/sdk";
import { createConfig } from "@zama-fhe/sdk/ethers";
import { node } from "@zama-fhe/sdk/node";
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
async function main() {
  const dep = read("deployments.json");
  assert.equal(dep.deployment, 5);
  const p = new E.JsonRpcProvider(dep.rpc, 97, {
    staticNetwork: true,
    cacheTimeout: -1,
  });
  p.pollingInterval = 1200;
  const w = await signer(dep, p);
  const sdk = new ZamaSDK(
    createConfig({
      chains: [bscTestnet],
      signer: w,
      relayers: { [97]: node() },
    }),
  );
  await runLifecycle(dep, w, sdk, art);
}
export async function runLifecycle(dep, w, sdk, art) {
  const path = "cache/release5-" + dep.contracts.blindCrossSession + ".json";
  // flock shares the open file description with this process. Never unlink
  // the lock inode: closing the descriptor (including a crash) releases it.
  const fd = fs.openSync(path + ".lock", "a", 0o600);
  try {
    const lock = spawnSync("flock", ["-n", "3"], {
      stdio: ["ignore", "ignore", "ignore", fd], env: {},
    });
    if (lock.error) throw lock.error;
    if (lock.status !== 0)
      throw Object.assign(new Error("Cannot lock journal"), { code: "JOURNAL_LOCKED" });
    return await runLocked(path, dep, w, sdk, art);
  } finally {
    fs.closeSync(fd);
  }
}
async function runLocked(path, dep, w, sdk, art) {
  const p = w.provider;
  const r = fs.existsSync(path)
    ? read(path)
    : { contracts: dep.contracts, transactions: {} };
  assert.deepEqual(dep.contracts, r.contracts);
  // Only a contiguous prefix can be resumed; only its last row may be pending.
  const txs = r.transactions;
  assert(txs && typeof txs === "object" && !Array.isArray(txs));
  const labels = [
    "mintMaker", "open", "approveAsset", "approveCash", "submit", "cancel",
    "resubmit", "close", "finalize", "claim", "sweep",
  ];
  const count = Object.keys(txs).length;
  assert(count <= labels.length);
  for (const label of labels.slice(0, count)) {
    const row = txs[label];
    assert(row && E.isHexString(row.hash, 32));
    assert(row.status === 1 || (row.status === undefined && label === labels[count - 1]));
  }
  if (r.sessionId !== undefined) assert.equal(txs.open?.status, 1);
  if (r.orderB !== undefined) assert.equal(txs.resubmit?.status, 1);
  const {
    blindCrossSession: session,
    confidentialAssetToken: asset,
    cUSDCMock: cash,
  } = r.contracts;
  assert(eq(cash, "0xbD875FBC6048461f703691793049Da082CeF9e78"));
  assert(eq(await p.getCode(session), art(S).deployedBytecode.object));
  assert(eq(await p.getCode(asset), art(A).deployedBytecode.object));
  const ac = new E.Contract(asset, art(A).abi, w),
    c = new E.Contract(
      cash,
      [
        "function setOperator(address,uint48)",
        "function isOperator(address,address) view returns(bool)",
      ],
      w,
    ),
    book = new E.Contract(session, art(S).abi, w);
  assert.equal(await book.MAX_CANCELS_PER_MAKER(), 2n);
  assert(eq(await ac.owner(), w.address));
  const save = () => write(path, r);
  async function send(label, contract, fn, args, ev) {
    step = label;
    let row = txs[label];
    if (!row) {
      assert.equal(await p.send("eth_chainId", []), "0x61");
      const gasPrice = BigInt(await p.send("eth_gasPrice", []));
      assert(gasPrice <= 200000000n);
      const estimated = await contract[fn].estimateGas(...args);
      const gasLimit = (estimated * 13n) / 10n + 30000n;
      assert(gasLimit <= 16000000n);
      assert((await p.getBalance(w.address)) > gasPrice * gasLimit);
      const nonce = await p.getTransactionCount(w.address, "pending");
      const request = await contract[fn].populateTransaction(...args);
      const signed = await w.signTransaction({
        ...request, nonce, gasPrice, gasLimit, type: 0, chainId: 97,
      });
      // An interrupted send is ambiguous. Only reconcile this exact hash.
      txs[label] = row = { hash: E.keccak256(signed), nonce };
      save();
      const sent = await p.broadcastTransaction(signed);
      assert.equal(sent.hash, row.hash);
      console.log(label, "sent");
    }
    const rc =
      (await p.getTransactionReceipt(row.hash)) ??
      (await p.waitForTransaction(row.hash, 1, 90000));
    assert(
      rc &&
        rc.status === 1 &&
        eq(rc.to, contract.target) &&
        eq(rc.from, w.address),
    );
    const tx = await p.getTransaction(row.hash);
    assert.equal(rc.hash, row.hash);
    assert.equal(tx.hash, row.hash);
    assert(eq(tx.from, w.address) && eq(tx.to, contract.target));
    if (row.nonce !== undefined) assert.equal(tx.nonce, row.nonce);
    assert.equal(tx.chainId, 97n);
    assert.equal(contract.interface.parseTransaction(tx).name, fn);
    Object.assign(row, {
      block: rc.blockNumber,
      status: rc.status,
      gas: rc.gasUsed.toString(),
    });
    save();
    console.log(label, "OK", rc.blockNumber);
    if (ev) {
      const log = rc.logs
        .filter((l) => eq(l.address, session))
        .map((l) => book.interface.parseLog(l))
        .find((l) => l?.name === ev);
      assert(log);
      if (r.sessionId) assert.equal(Number(log.args[0]), r.sessionId);
      return log.args;
    }
  }
  const enc = async (tick) => {
    step = "encrypt";
    const o = await sdk.encrypt({
      values: [
        { type: "ebool", value: false },
        { type: "euint8", value: tick },
        { type: "euint64", value: 1 },
      ],
      contractAddress: session,
      userAddress: w.address,
    });
    return [...o.encryptedValues, o.inputProof];
  };
  if (r.orderB === undefined) {
    const first = txs.submit ? [] : await enc(2);
    const second = txs.resubmit ? [] : await enc(3);
    console.log("Input proofs available");
    await send("mintMaker", ac, "mint", [w.address, 1000000n]);
    const opened = await send(
      "open",
      book,
      "openSession",
      [asset, cash, 8, 1000000, 100000, 2],
      "SessionOpened",
    );
    r.sessionId = Number(opened[0]);
    save();
    const id = r.sessionId;
    const until = (await p.getBlock("latest")).timestamp + 600;
    await send("approveAsset", ac, "setOperator", [session, until]);
    await send("approveCash", c, "setOperator", [session, until]);
    assert(
      (await c.isOperator(w.address, session)) &&
        (await ac.isOperator(w.address, session)),
    );
    const order = await send(
      "submit",
      book,
      "submitOrder",
      [id, ...first],
      "OrderSubmitted",
    );
    r.orderA = Number(order[1]);
    assert(eq(order[2], w.address));
    save();
    const cancel = await send(
      "cancel",
      book,
      "cancelOrder",
      [id, r.orderA],
      "OrderCancelled",
    );
    assert.equal(cancel[1], order[1]);
    assert(eq(cancel[2], w.address));
    assert.equal(await book.cancelCount(id, w.address), 1n);
    assert((await book.getOrder(id, r.orderA)).cancelled);
    const next = await send(
      "resubmit",
      book,
      "submitOrder",
      [id, ...second],
      "OrderSubmitted",
    );
    assert(eq(next[2], w.address) && next[1] !== order[1]);
    r.orderB = Number(next[1]);
    save();
  }
  const id = r.sessionId;
  assert(Number.isInteger(r.orderB));
  step = "window";
  const info = await book.getSessionInfo(id);
  assert.equal(info.orderCount, 2n);
  assert(!(await book.getOrder(id, r.orderB)).cancelled);
  if (!txs.close) {
    const delta =
      Number(info.windowEnds) - (await p.getBlock("latest")).timestamp;
    assert(delta <= 125);
    console.log("Window remaining", delta);
    if (delta >= 0) await pause((delta + 2) * 1000);
  }
  await send("close", book, "closeSession", [id], "SessionClosed");
  if (!txs.finalize || !txs.finalize.status) {
    step = "public decryption";
    const handles = Array.from(await book.bucketHandles(id));
    const [buys, sells] = await book.getBuckets(id);
    let dec;
    for (let retry = 0; retry < 5; retry++) {
      try {
        dec = await sdk.decryption.decryptPublicValues(handles);
        break;
      } catch (e) {
        if (retry === 4) throw e;
        await pause(4000);
      }
    }
    const values = handles.map((h) =>
      BigInt(dec.clearValues[h.toLowerCase()] ?? dec.clearValues[h]),
    );
    const value = (h) =>
      h === E.ZeroHash
        ? 0n
        : BigInt(dec.clearValues[h.toLowerCase()] ?? dec.clearValues[h]);
    assert(
      buys.every((h) => value(h) === 0n) &&
        sells.every((h, i) => value(h) === (i === 3 ? 1n : 0n)),
      "aggregate mismatch",
    );
    r.aggregateCheck =
      "single replacement lot at sell tick 3, all other buckets zero";
    save();
    const packed = E.concat(values.map((x) => E.toBeHex(x, 32)));
    await send(
      "finalize",
      book,
      "finalizeClearing",
      [id, packed, dec.decryptionProof],
      "ClearingFinalized",
    );
  }
  if (!txs.claim || !txs.claim.status) {
    if (!txs.claim) assert.equal((await book.getSessionInfo(id)).phase, 2n);
    await send("claim", book, "claimOrder", [id, r.orderB], "OrderClaimed");
  }
  // Wait for the RPC to catch up without requiring historical state access.
  step = "confirm claim";
  await p.waitForTransaction(txs.claim.hash, 4, 30000);
  assert((await book.getOrder(id, r.orderB)).claimed);
  assert.equal((await book.getSessionInfo(id)).phase, 3n);
  await send("sweep", book, "sweepResidual", [id], "ResidualSwept");
  step = "repeat sweep";
  await p.waitForTransaction(txs.sweep.hash, 4, 30000);
  let reason;
  try {
    await book.sweepResidual.staticCall(id);
  } catch (e) {
    reason =
      e.revert?.name ?? (e.data && book.interface.parseError(e.data)?.name);
  }
  assert.equal(reason, "AlreadySwept");
  r.repeatSweep = reason;
  r.settled = true;
  save();
  console.log("PASS", id, reason);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().then(() => process.exit(0)).catch(fail);
