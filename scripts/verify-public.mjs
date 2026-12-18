// Verifikasi END-TO-END di chain 97: baca handle agregat dari kontrak spike,
// decrypt PUBLIK via relayer Zama (tanpa wallet/izin apa pun), bandingkan ekspektasi.
// Bukti: submit encrypted -> FHE.add accumulation -> close -> siapa pun bisa verifikasi.
import { readFileSync } from "node:fs";
import { ethers } from "ethers";
import { ZamaSDK, bscTestnet } from "@zama-fhe/sdk";
import { createConfig } from "@zama-fhe/sdk/ethers";
import { node } from "@zama-fhe/sdk/node";

const RPC = "https://data-seed-prebsc-1-s1.bnbchain.org:8545";
const { spikeAccumulator: spike } = JSON.parse(readFileSync("deployments.json", "utf8"));
const artifact = JSON.parse(readFileSync("out/SpikeAccumulator.sol/SpikeAccumulator.json", "utf8"));

// ephemeral signer — public decryption must NOT need identity; this proves it.
const wallet = ethers.Wallet.createRandom().connect(new ethers.JsonRpcProvider(RPC));
console.log("verifier identity (ephemeral, no perms):", wallet.address);

const sdk = new ZamaSDK(
  createConfig({ chains: [bscTestnet], signer: wallet, relayers: { [bscTestnet.id]: node() } }),
);

const provider = new ethers.JsonRpcProvider(RPC);
const contract = new ethers.Contract(spike, artifact.abi, provider);
const numTicks = Number(await contract.numTicks());

// expected from the gas run: tick i got one order, side = i%2 (0=Buy,1=Sell), size from sizes[i]
const expected = { buy: { 0: 100, 2: 80, 4: 150, 6: 200 }, sell: { 1: 50, 3: 20, 5: 75, 7: 60 } };

const handles = [];
const labels = [];
for (let t = 0; t < numTicks; t++) {
  handles.push(await contract.buyBuckets(t));
  labels.push(`buy[${t}]`);
  handles.push(await contract.sellBuckets(t));
  labels.push(`sell[${t}]`);
}

console.log(`decrypting ${handles.length} handles publicly via relayer...`);
const t0 = Date.now();
let results;
try {
  results = await sdk.decryption.decryptPublicValues(handles);
} catch (e) {
  console.log("batch decrypt failed, falling back to one-by-one:", e.message?.slice(0, 120));
  results = [];
  for (const h of handles) {
    try {
      const r = await sdk.decryption.decryptPublicValues([h]);
      results.push(r);
    } catch (e2) {
      results.push({ error: e2.message?.slice(0, 80) });
    }
  }
}
console.log(`decrypt round-trip: ${Date.now() - t0} ms`);

// normalize + compare
let pass = 0, fail = 0, untouched = 0;
for (let i = 0; i < labels.length; i++) {
  const side = labels[i].startsWith("buy") ? "buy" : "sell";
  const tick = Number(labels[i].match(/\d+/)[0]);
  const exp = expected[side][tick] ?? 0;
  const handle = handles[i];
  if (handle === 0n || handle === "0x0000000000000000000000000000000000000000000000000000000000000000") {
    untouched++;
    const ok = exp === 0;
    if (ok) pass++; else fail++;
    console.log(`${labels[i].padEnd(9)} no handle (untouched bucket) — expected 0: ${ok ? "OK" : "MISMATCH"}`);
    continue;
  }
  const r = results[i];
  let got = null;
  if (r && typeof r === "object" && !r.error) {
    if (r.clearValues && typeof r.clearValues === "object" && !Array.isArray(r.clearValues)) {
      got = Object.values(r.clearValues)[0]; // map handle → cleartext
    } else {
      const v = r.clearValues ?? r.values ?? r.decryptedValues ?? r.value ?? r.result;
      got = Array.isArray(v) ? v[0] : v;
    }
    if (got === undefined) got = `(shape: ${Object.keys(r).join(",")})`;
  } else {
    got = (r && r.error) || String(r);
  }
  const match = String(got) === String(exp);
  if (match) pass++; else fail++;
  console.log(`${labels[i].padEnd(9)} expected=${String(exp).padEnd(4)} got=${got} ${match ? "OK" : "MISMATCH"}`);
}
console.log(`\nRESULT: ${pass}/${labels.length} buckets verified (${untouched} untouched, ${pass - untouched} decrypted)`);
console.log(fail === 0 ? "E2E VERIFY OK: public verification works on chain 97" : "SOME MISMATCHES — inspect above");