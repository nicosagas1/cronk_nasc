import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { nodePolyfills } from "vite-plugin-node-polyfills";

const root = path.dirname(fileURLToPath(import.meta.url));
const shim = (name: string) =>
  path.join(root, "node_modules/vite-plugin-node-polyfills/shims", name, "dist/index.js");

export default defineConfig({
  plugins: [
    react(),
    nodePolyfills({
      include: ["buffer", "crypto", "stream", "util"],
      globals: { Buffer: true, global: true, process: true },
    }),
  ],
  resolve: {
    alias: {
      "vite-plugin-node-polyfills/shims/buffer": shim("buffer"),
      "vite-plugin-node-polyfills/shims/global": shim("global"),
      "vite-plugin-node-polyfills/shims/process": shim("process"),
    },
    dedupe: [
      "@meshsdk/core",
      "@meshsdk/core-cst",
      "@meshsdk/common",
      "@meshsdk/transaction",
      "@meshsdk/wallet",
      "@meshsdk/provider",
    ],
  },
  server: { host: "127.0.0.1", port: 5173 },
  build: { target: "esnext" },
  optimizeDeps: {
    esbuildOptions: { target: "esnext" },
  },
});
