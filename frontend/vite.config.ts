import path from "node:path";
import { fileURLToPath } from "node:url";
import type { IncomingMessage, ServerResponse } from "node:http";
import { defineConfig, loadEnv, type ProxyOptions } from "vite";
import react from "@vitejs/plugin-react";
import { nodePolyfills } from "vite-plugin-node-polyfills";
import { missingAddressUtxosBody } from "../server/blockfrost.mjs";

const root = path.dirname(fileURLToPath(import.meta.url));
const shim = (name: string) =>
  path.join(root, "node_modules/vite-plugin-node-polyfills/shims", name, "dist/index.js");

type BlockfrostUpstream =
  | { ok: true; origin: string; pathname: string; projectId: string }
  | { ok: false; message: string };

function blockfrostUpstream(env: Record<string, string>): BlockfrostUpstream {
  const projectId = (env.BLOCKFROST_PROJECT_ID ?? "").trim();
  const baseUrl = (env.BLOCKFROST_BASE_URL ?? "").trim();
  if (!projectId) {
    return { ok: false, message: "Falta el endpoint del proveedor. BLOCKFROST_PROJECT_ID no está en el servidor." };
  }
  if (!projectId.startsWith("preprod")) {
    return { ok: false, message: "BLOCKFROST_PROJECT_ID tiene que ser de Preprod. Mainnet y Preview quedan rechazadas." };
  }
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    return { ok: false, message: "BLOCKFROST_BASE_URL no es una URL válida." };
  }
  const host = url.host.toLowerCase();
  if (
    host.includes("cardano-preview") ||
    host.includes("cardano-mainnet") ||
    host === "localhost" ||
    host.startsWith("127.0.0.1") ||
    !host.includes("cardano-preprod")
  ) {
    return {
      ok: false,
      message: "BLOCKFROST_BASE_URL tiene que ser de Cardano Preprod. Preview y Mainnet quedan rechazadas.",
    };
  }
  return { ok: true, origin: url.origin, pathname: url.pathname.replace(/\/$/, ""), projectId };
}

function rejectProxy(message: string) {
  return (req: IncomingMessage, res: ServerResponse, next: (error?: unknown) => void) => {
    const path = req.url ?? "";
    if (!path.startsWith("/blockfrost")) {
      next();
      return;
    }
    res.statusCode = 503;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ message }));
  };
}

function blockfrostProxy(upstream: Extract<BlockfrostUpstream, { ok: true }>): ProxyOptions {
  return {
    target: upstream.origin,
    changeOrigin: true,
    secure: true,
    selfHandleResponse: true,
    rewrite: (requestPath) => `${upstream.pathname}${requestPath.replace(/^\/blockfrost/, "")}`,
    headers: { project_id: upstream.projectId },
    configure: (proxy) => {
      proxy.on("proxyReq", (proxyReq) => {
        proxyReq.setHeader("accept-encoding", "identity");
        proxyReq.setHeader("project_id", upstream.projectId);
      });
      proxy.on("proxyRes", (proxyRes, req, res) => {
        const chunks: Buffer[] = [];
        proxyRes.on("data", (chunk: Buffer) => chunks.push(chunk));
        proxyRes.on("end", () => {
          const response = res as ServerResponse;
          if (response.headersSent || typeof response.writeHead !== "function") return;
          const body = Buffer.concat(chunks);
          const status = proxyRes.statusCode ?? 502;
          const requestPath = req.url ?? "";
          const empty = missingAddressUtxosBody(status, body.toString("utf8"), requestPath);
          if (empty !== null) {
            response.writeHead(200, {
              "content-type": "application/json; charset=utf-8",
              "content-length": Buffer.byteLength(empty),
            });
            response.end(empty);
            return;
          }
          const headers = { ...proxyRes.headers };
          delete headers["transfer-encoding"];
          headers["content-length"] = String(body.length);
          response.writeHead(status, headers);
          response.end(body);
        });
      });
      proxy.on("error", (_error, _req, res) => {
        const response = res as ServerResponse;
        if (response.headersSent || typeof response.writeHead !== "function") return;
        response.writeHead(502, { "content-type": "application/json" });
        response.end(JSON.stringify({ message: "El proveedor no respondió." }));
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, root, "");
  const upstream = blockfrostUpstream(env);
  const proxy = upstream.ok ? { "/blockfrost": blockfrostProxy(upstream) } : undefined;
  return {
  plugins: [
    {
      name: "blockfrost-preprod-guard",
      configureServer(server) {
        if (!upstream.ok) server.middlewares.use(rejectProxy(upstream.message));
      },
      configurePreviewServer(server) {
        if (!upstream.ok) server.middlewares.use(rejectProxy(upstream.message));
      },
    },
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
  server: { host: "127.0.0.1", port: 5173, proxy },
  preview: { host: "127.0.0.1", port: 4173, proxy },
  build: { target: "esnext" },
  optimizeDeps: {
    esbuildOptions: { target: "esnext" },
  },
  };
});
