// Read-only release check. Run after forge build, from app/. No wallet required.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { Contract, JsonRpcProvider, getAddress } from "ethers";

const json = file => JSON.parse(readFileSync(file, "utf8"));
const deployment = json("deployments.json");
assert.equal(deployment.deployment, 5);
assert.equal(deployment.chainId, 97);
assert.deepEqual(deployment, json("frontend/src/lib/deployments.json"));
const { contracts, deployTx, verification } = deployment;
const sid = BigInt(verification.sessionId);
const session = getAddress(contracts.blindCrossSession);
const asset = getAddress(contracts.confidentialAssetToken);
const provider = new JsonRpcProvider(deployment.rpc, 97, { staticNetwork: true });
const artifact = name => json(`out/${name}.sol/${name}.json`);
const abi = artifact("BlindCrossSession").abi;
assert.deepEqual(json("frontend/src/lib/BlindCrossSession.json"), abi);
assert.deepEqual(json("frontend/src/lib/ConfidentialAssetToken.json"), artifact("ConfidentialAssetToken").abi);
const book = new Contract(session, abi, provider);
const readme = readFileSync("README.md", "utf8");
const events = {
  open: "SessionOpened", submit: "OrderSubmitted", cancel: "OrderCancelled",
  resubmit: "OrderSubmitted", close: "SessionClosed", finalize: "ClearingFinalized",
  claim: "OrderClaimed", sweep: "ResidualSwept",
};

async function verify() {
  assert.equal(await provider.send("eth_chainId", []), "0x61");
  for (const [address, name] of [[session, "BlindCrossSession"], [asset, "ConfidentialAssetToken"]]) {
    assert(readme.toLowerCase().includes(address.toLowerCase()));
    assert((await provider.getCode(address)).toLowerCase() === artifact(name).deployedBytecode.object.toLowerCase(), `${name} bytecode`);
  }
  const hashes = { ...deployTx, ...verification.transactions };
  let block = 0, position = -1, maker;
  const orders = {};
  const setup = { mintMaker: asset, approveAsset: asset, approveCash: getAddress(contracts.cUSDCMock) };
  const labels = ["confidentialAssetToken", "blindCrossSession", "mintMaker", "open", "approveAsset", "approveCash", ...Object.keys(events).slice(1)];
  assert.deepEqual(Object.keys(hashes).sort(), [...labels].sort());
  for (const key of labels) {
    const hex = hashes[key];
    assert(/^[a-f0-9]{64}$/.test(hex), key);
    assert(readme.includes(`https://testnet.bscscan.com/tx/${hex}`), `Missing README link: ${key}`);
    const rc = await provider.getTransactionReceipt(`0x${hex}`);
    assert(rc && rc.status === 1, key);
    const line = readme.split("\n").find(row => row.includes(`/tx/${hex}`));
    assert(line.includes(`\`${hex}\``) && line.includes(`txs?block=${rc.blockNumber})`), `Hash/block mismatch: ${key}`);
    assert(rc.blockNumber > block || (rc.blockNumber === block && rc.index > position), key);
    block = rc.blockNumber;
    position = rc.index;
    if (setup[key]) {
      assert.equal(rc.to, setup[key]);
      maker ??= rc.from;
      assert.equal(rc.from, maker);
      const tx = await provider.getTransaction(rc.hash);
      const call = new Contract(asset, artifact("ConfidentialAssetToken").abi, provider).interface.parseTransaction(tx);
      assert.equal(call.name, key === "mintMaker" ? "mint" : "setOperator");
      assert.equal(call.args[0], key === "mintMaker" ? maker : session);
    } else if (!events[key]) {
      assert.equal(rc.to, null);
      assert.equal(rc.contractAddress, getAddress(contracts[key]));
    } else {
      assert.equal(rc.to, session);
      maker ??= rc.from;
      assert.equal(rc.from, maker);
      const event = rc.logs.filter(log => log.address === session)
        .map(log => book.interface.parseLog(log)).find(e => e?.name === events[key]);
      assert(event && event.args[0] === sid, key);
      if (["submit", "resubmit", "cancel", "claim"].includes(key)) {
        orders[key] = event.args[1];
        if (key !== "claim") assert.equal(event.args[2], maker);
      }
    }
    console.log(key, block, "OK");
  }
  assert.equal(orders.submit, orders.cancel);
  assert.notEqual(orders.submit, orders.resubmit);
  assert.equal(orders.resubmit, orders.claim);
  assert.equal(await book.MAX_CANCELS_PER_MAKER(), 2n);
  assert.equal(await book.cancelCount(sid, maker), 1n);
  const info = await book.getSessionInfo(sid);
  assert.equal(info.phase, 3n);
  assert.equal(info.creator, maker);
  assert.equal(info.asset, asset);
  assert.equal(info.paymentToken, getAddress(contracts.cUSDCMock));
  assert.equal(info.orderCount, 2n);
  assert.equal(info.clearedVolume, 0n);
  const old = await book.getOrder(sid, orders.submit), next = await book.getOrder(sid, orders.resubmit);
  assert(old.cancelled && !old.claimed && !next.cancelled && next.claimed);
  await assert.rejects(book.sweepResidual.staticCall(sid, { from: maker }), e => e.revert?.name === "AlreadySwept");
  console.log("PASS: runtime bytecode, explorer references, receipts, session, quota and one-time sweep");
}
try { await verify(); } finally { provider.destroy(); }