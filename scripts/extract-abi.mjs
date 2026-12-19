// Extract contract ABIs from Foundry artifacts into frontend/src/lib/ so the
// demo app can import them directly (tsconfig resolveJsonModule: true).
// Run from app/:  node scripts/extract-abi.mjs
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const libDir = fileURLToPath(new URL("../frontend/src/lib/", import.meta.url));
mkdirSync(libDir, { recursive: true });

function extract(artifactRel, outName) {
  const art = JSON.parse(
    readFileSync(fileURLToPath(new URL("../" + artifactRel, import.meta.url)), "utf8"),
  );
  const abi = art.abi;
  writeFileSync(libDir + outName, JSON.stringify(abi));
  const fns = abi.filter((x) => x.type === "function").map((x) => x.name);
  console.log(`${outName}: ${abi.length} fragments, ${fns.length} fns`);
  console.log("  " + fns.join(", "));
  for (const name of ["bucketHandles", "getSessionInfo", "submitOrder", "openSession", "closeSession", "finalizeClearing", "claimOrder"]) {
    const f = abi.find((x) => x.type === "function" && x.name === name);
    if (f) {
      console.log(
        `  SIG ${name}(${f.inputs.map((i) => i.type).join(",")}) -> (${f.outputs.map((o) => o.type).join(",")}) [${f.stateMutability}]`,
      );
    }
  }
}

extract("out/BlindCrossSession.sol/BlindCrossSession.json", "BlindCrossSession.json");
extract("out/ConfidentialAssetToken.sol/ConfidentialAssetToken.json", "ConfidentialAssetToken.json");

// Sync deployments.json -> frontend/src/lib/ so the app never hardcodes
// addresses (deployments.json stays the single source of truth).
writeFileSync(libDir + "deployments.json", readFileSync(fileURLToPath(new URL("../deployments.json", import.meta.url)), "utf8"));
console.log("deployments.json -> frontend/src/lib/deployments.json (copied)");