/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        // Dark-premium surface ramp (no purple-blue gradients — see BRIEF §6).
        ink: {
          950: "#08090b",
          900: "#0c0e11",
          850: "#11141a",
          800: "#161a22",
          700: "#1f2530",
          600: "#2a3140",
        },
        paper: "#e8eaef",
        muted: "#8b93a3",
        // Single sharp accent — phosphor green, trading-terminal feel.
        accent: {
          DEFAULT: "#a3e635",
          dim: "#65a30d",
          glow: "#d3f26a",
        },
        buy: "#34d399",
        sell: "#fb7185",
      },
      fontFamily: {
        mono: ["JetBrains Mono", "SFMono-Regular", "ui-monospace", "Menlo", "monospace"],
        sans: ["Inter", "system-ui", "sans-serif"],
      },
      boxShadow: {
        glow: "0 0 0 1px rgba(163,230,53,0.25), 0 0 32px rgba(163,230,53,0.12)",
      },
    },
  },
  plugins: [],
};