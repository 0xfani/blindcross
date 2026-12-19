/** @type {import('tailwindcss').Config} */
// BlindCross design tokens — DIRECTIVE #4 (19 Des 2026).
// Single source of truth: CSS variables in src/index.css, one set per theme
// ([data-theme="dark"] default + [data-theme="light"]). Values are RGB
// triples so Tailwind opacity modifiers (bg-ink-800/60, border-accent/40)
// keep working via <alpha-value>. Palette authority: Zama Brand Kit —
// Zama Yellow #FFD209, #000000, #2D2D2D, #F4F4F4, #FFFFFF
// (zama.org/zama-brand-kit, accessed 19 Des 2026). No hardcoded hex in
// components; every color below resolves through a theme variable.
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        // Surface ramp — dark: charcoal #08090b→#2a3140 (kept, spec allows);
        // light: cream page + white cards (semantic names stay, values swap).
        ink: {
          950: "rgb(var(--c-bg) / <alpha-value>)", // page bg
          900: "rgb(var(--c-surface) / <alpha-value>)", // card
          850: "rgb(var(--c-surface-2) / <alpha-value>)", // raised surface
          800: "rgb(var(--c-surface-3) / <alpha-value>)", // alt card / inset
          700: "rgb(var(--c-border) / <alpha-value>)", // border
          600: "rgb(var(--c-border-strong) / <alpha-value>)", // strong border
        },
        // Primary text (dark #e8eaef bone · light #1A1A1A near-black).
        paper: "rgb(var(--c-text) / <alpha-value>)",
        // Secondary text (dark #8b93a3 7.4:1 · light #57534E 7.0:1 — AA both).
        muted: "rgb(var(--c-muted) / <alpha-value>)",
        accent: {
          // Zama Yellow #FFD209 — BOTH themes: clearing price, CTA, badges.
          DEFAULT: "rgb(var(--c-accent) / <alpha-value>)",
          // Kicker/proof text role: #B49207 dark (6.6:1) · #7A6503 light (5.3:1).
          dim: "rgb(var(--c-accent-dim) / <alpha-value>)",
          // Hover shade on solid yellow buttons (lighter, still AA vs ink text).
          glow: "rgb(var(--c-accent-glow) / <alpha-value>)",
        },
        // Accent-role TEXT: #FFD209 on dark (13.6:1) · #7A6503 on light (5.3:1).
        // Yellow text itself fails AA on cream (1.35:1), so light swaps role.
        accentText: "rgb(var(--c-accent-text) / <alpha-value>)",
        // Fixed dark ink for text on solid yellow — 13.6:1 dark / 12.0:1 light.
        onAccent: "rgb(var(--c-on-accent) / <alpha-value>)",
        // Bid green (dark #34d399 10.3:1 · light #047857 5.1:1 — AA both).
        buy: "rgb(var(--c-buy) / <alpha-value>)",
        // Ask red (dark #fb7185 7.3:1 · light #BE123C 5.9:1 — AA both).
        sell: "rgb(var(--c-sell) / <alpha-value>)",
      },
      fontFamily: {
        mono: ["JetBrains Mono", "SFMono-Regular", "ui-monospace", "Menlo", "monospace"],
        sans: ["Inter", "system-ui", "sans-serif"],
      },
      boxShadow: {
        // Glow follows Zama Yellow (was lime rgba(163,230,53,…)).
        glow: "0 0 0 1px rgb(var(--c-accent) / 0.25), 0 0 32px rgb(var(--c-accent) / 0.12)",
      },
    },
  },
  plugins: [],
};