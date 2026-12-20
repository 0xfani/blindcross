// Shared UI atoms — design system BRIEF §6 + DIRECTIVE #4 (19 Des 2026):
// premium dark AND light themes (Zama Yellow #FFD209 accent, Zama Brand
// Kit), monospace for EVERY number, bento over card rows. All colors
// resolve through theme tokens (tailwind.config.js → CSS variables) —
// no hardcoded hex in components.
import type { ReactNode } from "react";
import { motion, useReducedMotion } from "motion/react";

export function Lock({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="4" y="10" width="16" height="10" rx="2" stroke="currentColor" strokeWidth="2" />
      <path d="M8 10V7a4 4 0 1 1 8 0v3" stroke="currentColor" strokeWidth="2" />
    </svg>
  );
}

export type Tone = "muted" | "buy" | "sell" | "accent";

const TONE_CLASS: Record<Tone, string> = {
  muted: "border-ink-600 text-muted",
  buy: "border-buy/40 text-buy",
  sell: "border-sell/40 text-sell",
  accent: "border-accent/50 text-accentText",
};

export function Badge({ children, tone = "muted" }: { children: ReactNode; tone?: Tone }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-sm border px-2 py-0.5 text-[11px] font-medium uppercase tracking-wider ${TONE_CLASS[tone]}`}
    >
      {children}
    </span>
  );
}

type BtnProps = {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  variant?: "primary" | "ghost" | "danger";
  className?: string;
};

const BTN_VARIANT: Record<string, string> = {
  // Solid yellow CTA: dark ink text passes AA on yellow in BOTH themes
  // (13.6:1 dark · 12.0:1 light). Ghost hover uses the AA text-role yellow.
  primary: "bg-accent text-onAccent hover:bg-accent-glow",
  ghost: "border border-ink-600 text-paper hover:border-accent/60 hover:text-accentText",
  danger: "border border-sell/50 text-sell hover:bg-sell/10",
};

export function Btn({ children, onClick, disabled, variant = "primary", className = "" }: BtnProps) {
  return (
    // Motion item 5: light spring on hover/tap — subtle, not bouncy.
    // <MotionConfig reducedMotion="user"> (main.tsx) neutralizes springs
    // when the OS asks for less motion.
    <motion.button
      type="button"
      onClick={onClick}
      disabled={disabled}
      whileHover={disabled ? undefined : { scale: 1.02 }}
      whileTap={disabled ? undefined : { scale: 0.97 }}
      transition={{ type: "spring", stiffness: 420, damping: 30 }}
      className={`inline-flex items-center justify-center gap-2 rounded-sm px-4 py-2 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${BTN_VARIANT[variant]} ${className}`}
    >
      {children}
    </motion.button>
  );
}

export function Section({
  id,
  kicker,
  title,
  lead,
  children,
  className = "",
}: {
  id?: string;
  kicker?: string;
  title?: string;
  lead?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section id={id} className={`mx-auto w-full max-w-6xl px-5 py-16 ${className}`}>
      {(kicker || title || lead) && (
        <header className="mb-10">
          {kicker && (
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.22em] text-accent-dim">
              {kicker}
            </p>
          )}
          {title && (
            <h2 className="text-2xl font-bold tracking-tight text-paper min-[960px]:text-3xl">{title}</h2>
          )}
          {lead && <p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted">{lead}</p>}
        </header>
      )}
      {children}
    </section>
  );
}

// Bento stat cell: label + mono value + optional sub-line.
export function Stat({
  label,
  value,
  sub,
  className = "",
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  className?: string;
}) {
  const reduce = useReducedMotion();
  return (
    // Motion items 3/5: cells rise in on first view with a subtle spring.
    // Value text stays static here (no odometer — only the clearing price
    // and volume roll, per DIRECTIVE #4 item 2).
    <motion.div
      initial={reduce ? undefined : { opacity: 0, y: 10 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-40px" }}
      transition={{ type: "spring", stiffness: 260, damping: 26 }}
      className={`rounded-md border border-ink-700 bg-ink-900 p-5 ${className}`}
    >
      <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-muted">{label}</p>
      <p className="num mt-2 text-2xl font-bold text-paper">{value}</p>
      {sub && <p className="mt-1 text-xs leading-relaxed text-muted">{sub}</p>}
    </motion.div>
  );
}