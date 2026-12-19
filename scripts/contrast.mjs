// WCAG AA contrast audit for BlindCross themes — DIRECTIVE #4 DoD:
// "Kontras AA dicatat di PROGRESS". Parses the --c-* triples straight from
// src/index.css so reported numbers can never drift from the live tokens.
// Run from app/:  node scripts/contrast.mjs
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../frontend/src/index.css", import.meta.url), "utf8");

function varsIn(text) {
  const v = {};
  for (const m of text.matchAll(/--c-([A-Za-z0-9-]+)\s*:\s*(\d+)\s+(\d+)\s+(\d+)\s*;/g)) {
    v[m[1].toLowerCase()] = [+m[2], +m[3], +m[4]];
  }
  return v;
}

const darkBlock = css.match(/:root\s*,\s*\[data-theme="dark"\]\s*\{([\s\S]*?)\n\}/);
const lightBlock = css.match(/\[data-theme="light"\]\s*\{([\s\S]*?)\n\}/);
if (!darkBlock || !lightBlock) {
  console.error("THEME BLOCKS NOT FOUND — check index.css structure");
  process.exit(1);
}
const dark = varsIn(darkBlock[1]);
const light = { ...dark, ...varsIn(lightBlock[1]) }; // light may override a subset

console.log("dark keys:", Object.keys(dark).sort().join(","));
console.log("light-only overrides:", Object.keys(varsIn(lightBlock[1])).join(",") || "(full copy)");

function lum([r, g, b]) {
  const f = (c) => {
    c /= 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function ratio(a, b) {
  const [l1, l2] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

const pick = (vars, names) => {
  for (const n of names) if (vars[n]) return vars[n];
  return null;
};

// [label, fgNames, bgNames, minRatio, kind]
// kind: "AA"=4.5 body text, "AAL"=3.0 large text, "UI"=3.0 components/icons
const PAIRS = [
  ["text/bg (body)", ["text"], ["bg"], 4.5, "AA"],
  ["text/surface (cards)", ["text"], ["surface"], 4.5, "AA"],
  ["muted/bg", ["muted"], ["bg"], 4.5, "AA"],
  ["muted/surface", ["muted"], ["surface"], 4.5, "AA"],
  ["accentText/bg", ["accenttext", "accent-text"], ["bg"], 4.5, "AA"],
  ["accentText/surface", ["accenttext", "accent-text"], ["surface"], 4.5, "AA"],
  ["onAccent/accent (dark ink on Zama yellow)", ["onaccent", "on-accent"], ["accent"], 4.5, "AA"],
  ["buy/bg", ["buy"], ["bg"], 4.5, "AA"],
  ["sell/bg", ["sell"], ["bg"], 4.5, "AA"],
  ["buy/surface", ["buy"], ["surface"], 4.5, "AA"],
  ["sell/surface", ["sell"], ["surface"], 4.5, "AA"],
  ["accentDim/surface (kickers)", ["accentdim", "accent-dim"], ["surface"], 4.5, "AA"],
  ["accentDim/bg (kickers)", ["accentdim", "accent-dim"], ["bg"], 4.5, "AA"],
  ["border-strong/bg (UI)", ["borderstrong", "border-strong"], ["bg"], 3.0, "UI"],
  ["accent/bg (decorative fill)", ["accent"], ["bg"], 3.0, "UI"],
];

for (const [themeName, vars] of [["DARK", dark], ["LIGHT", light]]) {
  console.log(`\n=== ${themeName} ===`);
  for (const [label, fgN, bgN, min, kind] of PAIRS) {
    const fg = pick(vars, fgN);
    const bg = pick(vars, bgN);
    if (!fg || !bg) {
      console.log(`  ${label.padEnd(42)} MISSING TOKEN`);
      continue;
    }
    const r = ratio(fg, bg);
    const verdict = r >= min ? (kind === "AA" && r >= 7 ? `AAA ${r.toFixed(2)}:1` : `PASS ${r.toFixed(2)}:1`) : `FAIL ${r.toFixed(2)}:1 (need ${min})`;
    console.log(`  ${label.padEnd(42)} ${verdict}`);
  }
}