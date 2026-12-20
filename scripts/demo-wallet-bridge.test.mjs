import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";
import { Wallet } from "ethers";

const script = fileURLToPath(new URL("./demo-wallet-bridge.mjs", import.meta.url));
const token = "dummy-test-only";
async function start(t, overrides = {}) {
  // Never launch an older bridge that would read the operator's default key.
  assert.ok(readFileSync(script, "utf8").includes("process.env.KEYFILE"), "KEYFILE override required");
  const wallet = Wallet.createRandom();
  const dir = mkdtempSync(join(tmpdir(), "bridge-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const keyfile = join(dir, "dummy");
  writeFileSync(keyfile, `${wallet.address} ${wallet.privateKey}`, { mode: 0o600 });
  const child = spawn(process.execPath, [script], {
    env: { KEYFILE: keyfile, BRIDGE_PORT: "0", BRIDGE_TOKEN: token,
      RPC_URL: "http://127.0.0.1:1", ...overrides }, stdio: ["ignore", "pipe", "ignore"], timeout: 10000,
  });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const exit = once(child, "exit");
      child.kill();
      await exit;
    }
  });
  const lines = [];
  for await (const line of createInterface({ input: child.stdout })) {
    lines.push(line);
    const match = line.match(/listening on (127\.0\.0\.1:\d+)/);
    if (match) {
      const url = `http://${match[1]}`;
      const rpc = (headers = {}, payload = { method: "eth_accounts" }) =>
        fetch(`${url}/rpc`, { method: "POST", headers, body: JSON.stringify(payload) });
      return { url, rpc, lines, address: wallet.address };
    }
  }
  assert.fail("bridge did not start");
}

test("KEYFILE selects the disposable wallet on a loopback port", async (t) => {
  const { url, address } = await start(t);
  assert.deepEqual(await (await fetch(`${url}/addr`)).json(), { address });
});
const auth = { Authorization: `Bearer ${token}` };
test("POST /rpc requires the configured bearer token even for reads", async (t) => {
  const { rpc, lines } = await start(t);
  assert.ok(!lines.join("").includes(token));
  assert.equal((await rpc()).status, 401);
  assert.equal((await rpc({ Authorization: "Bearer wrong" })).status, 401);
  assert.equal((await rpc(auth)).status, 200);
});
test("without BRIDGE_TOKEN each startup announces one fresh usable token", async (t) => {
  const seen = new Set();
  for (let i = 0; i < 2; i++) {
    const { lines, rpc } = await start(t, { BRIDGE_TOKEN: "" });
    const matches = lines.filter(line => /^BRIDGE_TOKEN=[a-f0-9]{64}$/.test(line));
    assert.equal(matches.length, 1);
    seen.add(matches[0]);
    const generated = matches[0].split("=")[1];
    assert.equal((await rpc({ Authorization: `Bearer ${generated}` })).status, 200);
  }
  assert.equal(seen.size, 2);
});
test("only local Vite origins can preflight and POST by default", async (t) => {
  const { rpc, url } = await start(t);
  for (const Origin of ["null", "http://localhost:5173.evil.test", "https://evil.test"]) {
    const response = await rpc({ ...auth, Origin }, { method: "eth_sendTransaction" });
    assert.equal(response.status, 403);
    assert.equal(response.headers.get("access-control-allow-origin"), null);
  }
  for (const host of ["localhost", "127.0.0.1"]) {
    for (const port of [5173, 4173]) {
      const Origin = `http://${host}:${port}`;
      const preflight = await fetch(`${url}/rpc`, { method: "OPTIONS", headers: { Origin } });
      assert.equal(preflight.status, 204);
      assert.match(preflight.headers.get("access-control-allow-headers"), /authorization/i);
      assert.equal((await rpc({ ...auth, Origin })).headers.get("access-control-allow-origin"), Origin);
    }
  }
});

test("ALLOWED_ORIGINS replaces rather than extends defaults", async (t) => {
  const { rpc } = await start(t, { ALLOWED_ORIGINS: "https://first.test, https://custom.test" });
  assert.equal((await rpc({ ...auth, Origin: "https://custom.test" })).status, 200);
  assert.equal((await rpc({ ...auth, Origin: "http://localhost:5173" })).status, 403);
});

const { contracts } = JSON.parse(readFileSync(new URL("../deployments.json", import.meta.url)));
const other = "0x1111111111111111111111111111111111111111";
// Invalid value stops even permitted destinations before any provider call or signing.
async function checkTarget(rpc, to) {
  const response = await rpc(auth, { method: "eth_sendTransaction", params: [{ to, value: "invalid" }] });
  return (await response.json()).error.code;
}

test("only deployed contracts including both mocks pass the destination guard", async (t) => {
  const { rpc } = await start(t);
  for (const to of [undefined, null, other, "bad", [contracts.usdcMock]]) {
    assert.equal(await checkTarget(rpc, to), 4100);
  }
  for (const to of Object.values(contracts)) {
    assert.equal(await checkTarget(rpc, to.toLowerCase()), -32603);
  }
});

test("ALLOWED_TX_TO replaces default destinations", async (t) => {
  const { rpc } = await start(t, { ALLOWED_TX_TO: `${contracts.usdcMock}, ${other}` });
  assert.equal(await checkTarget(rpc, other), -32603);
  assert.equal(await checkTarget(rpc, contracts.blindCrossSession), 4100);
});

test("passthrough cannot relay unguarded write methods", async (t) => {
  const { rpc } = await start(t);
  for (const method of ["eth_sendRawTransaction", "personal_sendTransaction", "wallet_sendCalls"]) {
    const response = await rpc(auth, { method });
    assert.equal((await response.json()).error.code, -32601);
  }
});

test("invalid JSON-RPC envelopes do not terminate the bridge", async (t) => {
  const { rpc } = await start(t);
  for (const payload of [null, [], { method: 1 }]) {
    assert.equal((await (await rpc(auth, payload)).json()).error.code, -32600);
  }
  assert.equal((await (await rpc(auth, { method: "eth_chainId" })).json()).result, "0x61");
});
