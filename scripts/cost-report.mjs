// Hitung biaya nyata spike di chain 97 (baca saldo + receipts, tidak menyentuh key).
import { ethers } from "ethers";
const provider = new ethers.JsonRpcProvider("https://data-seed-prebsc-1-s1.bnbchain.org:8545");
const addr = "0x54698C2FA2542899E4B78E89A1B13d81E50ddCC4";
const bal = await provider.getBalance(addr);
const faucetCredit = ethers.parseEther("0.3");
const spent = faucetCredit - bal;
console.log("saldo sekarang:", ethers.formatEther(bal), "tBNB");
console.log("total dibakar (deploy+8 order+close):", ethers.formatEther(spent), "tBNB");

const hashes = [
  "0xb9501cd861489c02d3035521cc7b0e011026e5821c29377a96ed10a2ec88244e", // deploy
  "0xfaa0687bce6af1376f3446dfe1b6963513ebedf9f693fc7064694b89e14e3637",
  "0x1e7d11a2e94a0381e1d5098eda2fd6558e4cf2b251bf35d680fda1323569668b",
  "0xacd331bc3db35e71f0ad706a1300dcfd45289de7a457e89373442c42063562fe",
  "0xc81e17b5297d4360cf0f578bcf2a6993bf1dfbfc14f6728bb89fee85b01148f7",
  "0xc960f559c5848da9693d938f598053312e82eebfd6088f58828f3530a053879b",
  "0xa31ff03a38d6a3b12381a645fa3da1bdf7a40d8f58bd2cd56b5f8202a47ec52c",
  "0x683506527dc0de94a5b36c3a7f00123abcf9640bfe18b52d3e5ab997f93437ac",
  "0x8d4e7d2ed46027e50480770e51be81007a91ff79f159ecb6fc6de97bacd06205",
  "0x1174b4ccdaafb217150a5121763b43ad916148e2f0ce4cd3dcb5c324fa56ce3d", // closeSession
];
let total = 0n;
const prices = [];
for (const h of hashes) {
  const r = await provider.getTransactionReceipt(h);
  total += r.gasUsed;
  prices.push(Number(r.gasPrice) / 1e9);
}
console.log("total gasUsed 10 tx:", total.toString());
console.log("gasPrice per tx (gwei):", prices.join(", "));
console.log("effective avg gas price:", (Number(spent) / Number(total)).toFixed(4), "gwei");
// ekstrapolasi biaya per order kalau-kalau mainnet price 0.1 / 1 gwei, BNB $650
const gasPerOrder = 331750n;
for (const gwei of [0.1, 1]) {
  const bnb = (Number(gasPerOrder) * gwei) / 1e9;
  console.log(`per order @ ${gwei} gwei: ${bnb.toFixed(6)} BNB ≈ $${(bnb * 650).toFixed(3)} (asumsi BNB $650)`);
}