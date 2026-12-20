import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";

// Keep the supplied artwork intact, but serve a valid XML namespace.
const icon = readFileSync(new URL("./public/favicon.svg", import.meta.url), "utf8")
  .replace("[http://www.w3.org/2000/svg](http://www.w3.org/2000/svg)", "http://www.w3.org/2000/svg");

// BlindCross demo frontend. Dev server on :5173 (wallet-mode SDK talks to the
// Zama testnet relayer + BSC testnet RPC, both CORS-verified from the browser).
export default defineConfig({
  plugins: [react(), {
    name: "blindcross-icon",
    configureServer(server) {
      server.middlewares.use("/favicon.svg", (_req, res) => {
        res.setHeader("Content-Type", "image/svg+xml");
        res.end(icon);
      });
    },
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "favicon.svg", source: icon });
    },
  }],
  server: { port: 5173, host: true },
  build: { target: "es2020" },
});