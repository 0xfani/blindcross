// scripts/inspect-report.mjs — dump e2e-report.json structure (compact) for #15 demo-data extraction.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const path = fileURLToPath(new URL("../e2e-report.json", import.meta.url));
const r = JSON.parse(readFileSync(path, "utf8"));
const out = [];
const KNOWN = ["network","rpc","timestamp","deployer","acme","session","cusdcMock","usdcMock","makers","sessions"];

out.push("TOP_KEYS: " + Object.keys(r).join(", "));
out.push("makers(" + (r.makers || []).length + "): " + JSON.stringify(r.makers));

for (const [i, s] of (r.sessions || []).entries()) {
  out.push(`SESSION[${i}] keys: ${Object.keys(s).join(", ")}`);
  for (const k of Object.keys(s)) {
    if (["label", "sid", "orders"].includes(k)) continue;
    out.push(`  ${k} = ${JSON.stringify(s[k])}`);
  }
  out.push(`  orders(${(s.orders || []).length}): ` + JSON.stringify(s.orders));
}

// Any other top-level fields (e.g. transactions, totals)
for (const k of Object.keys(r)) {
  if (KNOWN.includes(k)) continue;
  const v = r[k];
  if (Array.isArray(v)) {
    out.push(`TOP[${k}] (${v.length}): ` + JSON.stringify(v.slice(0, 4)) + (v.length > 4 ? ` ...(+${v.length - 4} more)` : ""));
  } else {
    out.push(`TOP[${k}] = ${JSON.stringify(v)}`);
  }
}
console.log(out.join("\n"));