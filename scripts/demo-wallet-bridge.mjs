// BlindCross — demo-wallet bridge (LOCALHOST ONLY, 127.0.0.1:8546).
//
// Purpose: let the headless test page (and later Playwright video runs) use a
// WRITE-capable EIP-1193 wallet without the private key ever entering the page.
// The bridge holds the demo key server-side; the page's injected provider just
// POSTs /rpc on localhost with Authorization: Bearer <BRIDGE_TOKEN>.
// If unset, copy the one-time startup output. Never bundle tokens in the frontend.
// ALLOWED_ORIGINS and ALLOWED_TX_TO are comma-separated replacement lists.
// Native value is refused by default (cap BRIDGE_MAX_VALUE_WEI, default 0);
// a raised cap still requires the amount plus worst-case gas to fit the balance.
//
// Methods: eth_requestAccounts, eth_accounts, eth_chainId, net_version,
// wallet_switchEthereumChain, wallet_addEthereumChain, eth_sendTransaction
// (signs with demo key + broadcasts), eth_getTransactionReceipt, and generic
// JSON-RPC passthrough for reads (eth_call, eth_getBalance, eth_blockNumber,
// eth_gasPrice, eth_estimateGas, eth_getTransactionCount, eth_getCode, ...).
import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { ethers } from "ethers";

const RPC = process.env.RPC_URL || "https://data-seed-prebsc-1-s1.bnbchain.org:8545";
const configuredToken = process.env.BRIDGE_TOKEN?.trim();
const token = configuredToken || randomBytes(32).toString("hex");
const expected = Buffer.from(`Bearer ${token}`);
const PORT = Number(process.env.BRIDGE_PORT || 8546);
const KEYFILE = process.env.KEYFILE || "/home/boa/blindcross/.demo-wallet.key";
// The demo flow only makes zero-value contract calls; a larger cap is an
// explicit operator choice and stays bounded by the wallet balance check.
let MAX_VALUE_WEI;
try {
  MAX_VALUE_WEI = process.env.BRIDGE_MAX_VALUE_WEI === undefined ? 0n : BigInt(process.env.BRIDGE_MAX_VALUE_WEI);
  if (MAX_VALUE_WEI < 0n) throw new Error("negative cap");
} catch {
  console.error("BRIDGE_MAX_VALUE_WEI must be a non-negative decimal integer");
  process.exit(2);
}

// --- parse keyfile (token-based; JSON or "addr key" or labeled) ---
const raw = readFileSync(KEYFILE, "utf8").trim();
let demoAddress, demoKey;
if (raw.startsWith("{")) {
  const j = JSON.parse(raw);
  demoKey = j.privateKey;
  demoAddress = j.address;
} else {
  const toks = raw.split(/[\s,;]+/).filter(Boolean);
  demoAddress = toks.find((t) => /^0x[0-9a-fA-F]{40}$/.test(t));
  demoKey = toks.find((t) => /^0x[0-9a-fA-F]{64}$/.test(t));
}
if (!demoKey || !demoAddress) throw new Error("keyfile parse failed");

const provider = new ethers.JsonRpcProvider(RPC);
const demo = new ethers.Wallet(demoKey, provider);
if (demo.address.toLowerCase() !== demoAddress.toLowerCase())
  throw new Error("keyfile address mismatch — refusing to run");

const readMethods = new Set([
  "eth_call", "eth_estimateGas", "eth_blockNumber", "eth_feeHistory", "eth_gasPrice",
  "eth_maxPriorityFeePerGas", "eth_getBalance", "eth_getCode", "eth_getLogs",
  "eth_getBlockByHash", "eth_getBlockByNumber", "eth_getStorageAt", "eth_getProof",
  "eth_getTransactionByHash", "eth_getTransactionCount", "eth_getTransactionReceipt",
]);

async function rpcForward(method, params) {
  const r = await fetch(RPC, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const j = await r.json();
  if (j.error) throw Object.assign(new Error(j.error.message || "rpc error"), { rpcCode: j.error.code });
  return j.result;
}

const csv = value => value?.split(",").map(item => item.trim()).filter(Boolean);
const origins = new Set(csv(process.env.ALLOWED_ORIGINS) ?? [
  "http://localhost:5173", "http://127.0.0.1:5173",
  "http://localhost:4173", "http://127.0.0.1:4173",
]);
// Includes cUSDCMock and usdcMock, the frontend's CUSDC_MOCK and USDC_MOCK.
const { contracts } = JSON.parse(readFileSync(new URL("../deployments.json", import.meta.url), "utf8"));
const destinations = csv(process.env.ALLOWED_TX_TO) ?? Object.values(contracts);
const targets = new Set(destinations.map(address => ethers.getAddress(address).toLowerCase()));
// JSON-RPC bodies for this bridge are at most a few KB; cap to bound memory.
const MAX_BODY_BYTES = 64 * 1024;
const server = createServer(async (req, res) => {
  const { origin } = req.headers;
  res.setHeader("Vary", "Origin");
  if (origin !== undefined && !origins.has(origin)) {
    res.writeHead(403);
    return res.end();
  }
  if (origin) res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  if (req.method === "OPTIONS") { res.writeHead(204); res.end(); return; }
  if (req.method === "GET" && req.url === "/addr") {
    // Semi-public address, but only an allowed browser origin may read it.
    if (origin === undefined) { res.writeHead(403); return res.end(); }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ address: demo.address }));
    return;
  }
  if (req.method !== "POST" || req.url !== "/rpc") { res.writeHead(404); res.end(); return; }
  const supplied = Buffer.from(req.headers.authorization || "");
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    res.writeHead(401, { "WWW-Authenticate": "Bearer" });
    return res.end();
  }
  let body = "";
  let bodyBytes = 0;
  for await (const c of req) {
    bodyBytes += Buffer.byteLength(c);
    if (bodyBytes <= MAX_BODY_BYTES) body += c;
  }
  if (bodyBytes > MAX_BODY_BYTES) {
    res.writeHead(413, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ jsonrpc: "2.0", id: 0, error: { code: -32600, message: "request body too large" } }));
  }
  let reqJson;
  try { reqJson = JSON.parse(body); } catch {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ jsonrpc: "2.0", id: 0, error: { code: -32700, message: "parse error" } }));
    return;
  }
  const { method, params = [], id = 0 } = reqJson ?? {};
  const send = (obj) => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify(obj)); };
  const ok = (result) => send({ jsonrpc: "2.0", id, result });
  const fail = (code, message) => send({ jsonrpc: "2.0", id, error: { code, message } });
  if (typeof method !== "string" || !Array.isArray(params)) return fail(-32600, "invalid request");
  try {
    switch (method) {
      case "eth_requestAccounts":
      case "eth_accounts":
        return ok([demo.address]);
      case "eth_chainId":
        return ok("0x61");
      case "net_version":
        return ok("97");
      case "wallet_switchEthereumChain":
      case "wallet_addEthereumChain":
        return ok(null);
      case "eth_sendTransaction": {
        const tx = params[0] || {};
        if (typeof tx.to !== "string" || !targets.has(tx.to.toLowerCase()))
          return fail(4100, "transaction destination not allowed");
        const from = tx.from || demo.address;
        if (from.toLowerCase() !== demo.address.toLowerCase())
          return fail(4100, "bridge only serves the demo wallet");
        const value = tx.value !== undefined && tx.value !== null ? BigInt(tx.value) : 0n;
        if (value < 0n || value > MAX_VALUE_WEI)
          return fail(4100, `native value ${value} is outside the allowed range [0, ${MAX_VALUE_WEI}] (set BRIDGE_MAX_VALUE_WEI to raise it)`);
        const data = tx.data || "0x";
        const nonce = await provider.getTransactionCount(demo.address, "pending");
        let gasLimit;
        if (tx.gas ?? tx.gasLimit) gasLimit = BigInt(tx.gas ?? tx.gasLimit);
        else gasLimit = await provider.estimateGas({ from: demo.address, to: tx.to, data, value });
        const fee = await provider.getFeeData();
        // Never sign more native value than the wallet holds after worst-case gas.
        const worstCaseGas = gasLimit * (fee.maxFeePerGas ?? fee.gasPrice ?? 0n);
        const balance = await provider.getBalance(demo.address);
        if (value + worstCaseGas > balance)
          return fail(4100, `value ${value} plus worst-case gas ${worstCaseGas} exceeds wallet balance ${balance}`);
        const base = { to: tx.to, data, value, nonce, gasLimit, chainId: 97 };
        const txReq = fee.maxFeePerGas && fee.maxPriorityFeePerGas
          ? { ...base, maxFeePerGas: fee.maxFeePerGas, maxPriorityFeePerGas: fee.maxPriorityFeePerGas }
          : { ...base, gasPrice: fee.gasPrice };
        const signed = await demo.signTransaction(txReq);
        const resp = await provider.broadcastTransaction(signed);
        // ethers v6 returns a TransactionResponse OBJECT — EIP-1193 requires the hash STRING
        const hash = typeof resp === "string" ? resp : resp.hash;
        console.log(`[bridge] eth_sendTransaction -> ${hash} (from ${demo.address.slice(0, 10)}…)`);
        return ok(hash);
      }
      default:
        if (!readMethods.has(method)) return fail(-32601, "unsupported RPC method");
        return ok(await rpcForward(method, params));
    }
  } catch (e) {
    console.log(`[bridge] ${method} error: ${e.message}`);
    return fail(e.rpcCode ?? -32603, String(e.message || e));
  }
});

server.listen(PORT, "127.0.0.1", () => {
  if (!configuredToken) console.log(`BRIDGE_TOKEN=${token}`);
  console.log(`demo-wallet-bridge listening on 127.0.0.1:${server.address().port} for ${demo.address}`);
});