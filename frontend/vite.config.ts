import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// BlindCross demo frontend. Dev server on :5173 (wallet-mode SDK talks to the
// Zama testnet relayer + BSC testnet RPC, both CORS-verified from the browser).
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, host: true },
  build: { target: "es2020" },
});