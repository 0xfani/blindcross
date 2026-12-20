import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ethers as E } from "ethers";

import { runLifecycle } from "./lifecycle-deploy6.mjs";
const wallet = E.Wallet.createRandom();
const contracts = {
  blindCrossSession: E.getAddress("0x" + "11".repeat(20)),
  confidentialAssetToken: E.getAddress("0x" + "22".repeat(20)),
  cUSDCMock: "0xbD875FBC6048461f703691793049Da082CeF9e78",
};
const journal = `cache/release6-${contracts.blindCrossSession}.json`;
const read = () => JSON.parse(fs.readFileSync(journal, "utf8"));
function fixture(t) {
  const cwd = process.cwd();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "release6-"));
  process.chdir(dir);
  t.after(() => {
    process.chdir(cwd);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  fs.mkdirSync("cache");
  const transactions = [];
  const p = {
    send: async (method) => method === "eth_chainId" ? "0x61" : "1",
    getBalance: async () => 100000000n,
    getCode: async () => "0x01",
    getTransactionCount: async () => 7,
    getTransactionReceipt: async () => null,
    waitForTransaction: async () => null,
    getTransaction: async (hash) => transactions.find((tx) => tx.hash === hash),
    broadcastTransaction: async (raw) => {
      transactions.push(E.Transaction.from(raw));
      throw new Error("response lost");
    },
  };
  const w = wallet.connect(p);
  const abi = [
    "function owner() view returns(address)",
    "function MAX_CANCELS_PER_MAKER() view returns(uint256)",
    "function mint(address,uint256)",
    "function openSession(address,address,uint256,uint256,uint256,uint256)",
  ];
  p.call = async ({ to }) => to === contracts.blindCrossSession
    ? E.toBeHex(2, 32) : E.zeroPadValue(w.address, 32);
  p.estimateGas = async () => 100000n;
  const sdk = { encrypt: async () => ({ encryptedValues: [] }) };
  const art = () => ({ deployedBytecode: { object: "0x01" }, abi });
  return { p, transactions, run: () => runLifecycle({ contracts }, w, sdk, art) };
}

test("malformed or gapped journals cannot authorize another mint", async (t) => {
  const { run, transactions } = fixture(t);
  for (const rows of [[], { mintMaker: null }, { open: { hash: E.ZeroHash } }]) {
    fs.writeFileSync(journal, JSON.stringify({ contracts, transactions: rows }));
    await assert.rejects(run());
    assert.equal(transactions.length, 0);
  }
});

test("failed directory sync after rename prevents broadcast", async (t) => {
  const { run, transactions } = fixture(t);
  const sync = fs.fsyncSync;
  t.mock.method(fs, "fsyncSync", (fd) => {
    if (fs.fstatSync(fd).isDirectory()) throw new Error("sync failed");
    sync(fd);
  });
  await assert.rejects(run(), /sync failed/);
  assert.equal(read().transactions.mintMaker.nonce, 7);
  assert.equal(transactions.length, 0);
});

test("concurrent runners cannot both reserve the mint", async (t) => {
  const { run, transactions } = fixture(t);
  const results = await Promise.allSettled([run(), run()]);
  assert.equal(transactions.length, 1);
  assert.equal(results[1].reason.code, "JOURNAL_LOCKED");
});

test("lost RPC response leaves a hash and nonce, never raw bytes", async (t) => {
  const { run, transactions } = fixture(t);
  await assert.rejects(run(), /response lost/);
  assert.equal(transactions.length, 1);
  assert.deepEqual(read().transactions.mintMaker, { hash: transactions[0].hash, nonce: 7 });
  await assert.rejects(run());
  assert.equal(transactions.length, 1);
});

test("resume verifies the recorded nonce before allowing open", async (t) => {
  const { run, transactions, p } = fixture(t);
  await assert.rejects(run(), /response lost/);
  const [tx] = transactions;
  p.getTransactionReceipt = async () => ({ hash: tx.hash, from: tx.from, to: tx.to, status: 1, gasUsed: 100n, blockNumber: 1 });
  const data = read();
  data.transactions.mintMaker.nonce++;
  fs.writeFileSync(journal, JSON.stringify(data));
  await assert.rejects(run());
  assert.equal(transactions.length, 1);
  delete data.transactions.mintMaker.nonce;
  fs.writeFileSync(journal, JSON.stringify(data));
  await assert.rejects(run(), /response lost/);
  assert.equal(read().transactions.mintMaker.status, 1);
  assert.equal(read().transactions.open.hash, transactions[1].hash);
});
