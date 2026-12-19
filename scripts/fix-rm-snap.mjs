// BUG-1 fix (coordinator verification, PROGRESS.md): snap motion entrance
// animations to their FINAL state under prefers-reduced-motion.
//
// Chosen approach = coordinator option 2 (JS-level): useReducedMotion() from
// motion/react; when the user prefers reduced motion we DROP the animation
// props entirely (initial / whileInView / spread CELL) so elements render at
// their natural, fully-visible state instead of being stuck at initial
// opacity:0 / scaleX:0. Data-bound values live in CSS `width` (untouched),
// so bars still show correct proportions.
//
// Idempotent: re-running makes no further changes (patterns no longer match).
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const DIR = join(here, "..", "frontend", "src", "components");

const FILES = {
  "HowItWorks.tsx": "HowItWorks",
  "ThreatModel.tsx": "ThreatModel",
  "Hero.tsx": "Hero",
  "Receipts.tsx": "TxList",
  "ClearingReveal.tsx": "ClearingReveal",
  "TickLadder.tsx": "TickLadder",
  "ui.tsx": "Stat",
};

let totalEdits = 0;
for (const [file, fn] of Object.entries(FILES)) {
  const path = join(DIR, file);
  let src = readFileSync(path, "utf8");
  const before = src;
  let edits = 0;

  // 1. import: add useReducedMotion (guarded).
  src = src.replace(
    /^import \{ (AnimatePresence, )?motion \} from "motion\/react";$/m,
    (m, ap) => {
      if (m.includes("useReducedMotion")) return m;
      edits++;
      return `import { ${ap ?? ""}motion, useReducedMotion } from "motion/react";`;
    }
  );

  // 2. insert `const reduce = useReducedMotion();` as first statement of the
  //    component body (scan forward for the line closing the param list).
  if (!src.includes("useReducedMotion()")) {
    const lines = src.split("\n");
    const idx = lines.findIndex((l) => l.includes(`export function ${fn}`));
    if (idx < 0) throw new Error(`${fn}: export function not found in ${file}`);
    let j = idx;
    while (j < lines.length && !/\)\s*\{\s*$/.test(lines[j])) j++;
    if (j >= lines.length) throw new Error(`${fn}: signature close not found`);
    lines.splice(j + 1, 0, "  const reduce = useReducedMotion();");
    src = lines.join("\n");
    edits++;
  }

  // 3. {...CELL(x)} -> {...(reduce ? {} : CELL(x))}
  src = src.replace(/\{\.\.\.CELL\(([^)]*)\)\}/g, (m, arg) => {
    edits++;
    return `{...(reduce ? {} : CELL(${arg}))}`;
  });

  // 4. initial={{...}} -> initial={reduce ? undefined : {...}}
  //    Requires `{{`, so AnimatePresence `initial={false}` is untouched.
  src = src.replace(/initial=\{\{([^}]*)\}\}/g, (m, inner) => {
    edits++;
    return `initial={reduce ? undefined : {${inner}}}`;
  });

  if (src !== before) {
    writeFileSync(path, src);
    totalEdits += edits;
    console.log(`${file}: ${edits} edits`);
  } else {
    console.log(`${file}: no change (already fixed?)`);
  }
}
console.log(`TOTAL=${totalEdits}`);