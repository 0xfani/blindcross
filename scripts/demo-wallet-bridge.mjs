// BlindCross — demo-wallet bridge (LOCALHOST ONLY, 127.0.0.1:8546).
//
// Purpose: let the headless test page (and later Playwright video runs) use a
// WRITE-capable EIP-1193 wallet without the private key ever entering the page.
// The bridge holds the demo key server-side; the page's injected provider just
// fetch()es /rpc on localhost. Key is NEVER logged.
//
// Methods: eth_requestAccounts, eth_accounts, eth_chainId, net_version,
// wallet_switchEthereumChain, wallet_addEthereumChain, eth_sendTransaction
// (signs with demo key + broadcasts), eth_getTransactionReceipt, and generic
// JSON-RPC passthrough for reads (eth_call, eth_getBalance, eth_blockNumber,
// eth_gasPrice, eth_estimateGas, eth_getTransactionCount, eth_getCode, ...).
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { ethers } from "ethers";

const RPC = process.env.RPC_URL || "https://data-seed-prebsc-1-s1.bnbchain.org:8545";
const PORT = Number(process.env.BRIDGE_PORT || 8546);
const KEYFILE = "/home/boa/blindcross/.demo-wallet.key";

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

const server = createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  if (req.method === "OPTIONS") { res.writeHead(204); res.end(); return; }
  if (req.method === "GET" && req.url === "/addr") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ address: demo.address }));
    return;
  }
  if (req.method !== "POST" || !req.url.startsWith("/rpc")) { res.writeHead(404); res.end(); return; }
  let body = "";
  for await (const c of req) body += c;
  let reqJson;
  try { reqJson = JSON.parse(body); } catch {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ jsonrpc: "2.0", id: 0, error: { code: -32700, message: "parse error" } }));
    return;
  }
  const { method, params = [], id = 0 } = reqJson;
  const send = (obj) => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify(obj)); };
  const ok = (result) => send({ jsonrpc: "2.0", id, result });
  const fail = (code, message) => send({ jsonrpc: "2.0", id, error: { code, message } });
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
        const from = tx.from || demo.address;
        if (from.toLowerCase() !== demo.address.toLowerCase())
          return fail(4100, "bridge only serves the demo wallet");
        const value = tx.value !== undefined && tx.value !== null ? BigInt(tx.value) : 0n;
        const data = tx.data || "0x";
        const nonce = await provider.getTransactionCount(demo.address, "pending");
        let gasLimit;
        if (tx.gas ?? tx.gasLimit) gasLimit = BigInt(tx.gas ?? tx.gasLimit);
        else gasLimit = await provider.estimateGas({ from: demo.address, to: tx.to, data, value });
        const fee = await provider.getFeeData();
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
      case "eth_getTransactionReceipt":
      default:
        return ok(await rpcForward(method, params));
    }
  } catch (e) {
    console.log(`[bridge] ${method} error: ${e.message}`);
    return fail(e.rpcCode ?? -32603, String(e.message || e));
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`demo-wallet-bridge listening on 127.0.0.1:${PORT} for ${demo.address}`);
});