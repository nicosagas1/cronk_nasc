/**
 * Serves the built interface and forwards /blockfrost to Cardano Preprod.
 * This process does not hold a mnemonic and does not sign transactions.
 */
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { allowProxyRequest, missingAddressUtxosBody, readBlockfrostConfig } from "./blockfrost.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.resolve(here, "../frontend/dist");
const MAX_BODY = 2_000_000;

function loadEnvFile(file) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq < 0) continue;
    const key = trimmed.slice(0, eq).trim();
    if (process.env[key] === undefined) process.env[key] = trimmed.slice(eq + 1).trim();
  }
}

loadEnvFile(path.resolve(here, "../frontend/.env"));

const upstream = readBlockfrostConfig(process.env);

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "content-length": Buffer.byteLength(payload) });
  res.end(payload);
}

function log(method, requestPath, status) {
  console.log(`${method} ${requestPath.split("?")[0]} ${status}`);
}

function proxy(req, res) {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  if (!upstream.ok) {
    log(req.method ?? "GET", url.pathname, 503);
    sendJson(res, 503, { message: upstream.message });
    return;
  }
  if (!allowProxyRequest(req.method ?? "GET", url.pathname)) {
    log(req.method ?? "GET", url.pathname, 404);
    sendJson(res, 404, { message: "Ese camino de Blockfrost no está permitido." });
    return;
  }
  const targetPath = `${upstream.pathname}${url.pathname.replace(/^\/blockfrost/, "")}${url.search}`;
  const headers = {
    project_id: upstream.projectId,
    accept: req.headers.accept ?? "application/json",
    "accept-encoding": "identity",
  };
  if ((req.method ?? "GET") !== "GET" && (req.method ?? "GET") !== "HEAD") {
    headers["content-type"] = req.headers["content-type"] ?? "application/cbor";
  }
  const out = https.request(
    { hostname: upstream.hostname, method: req.method, path: targetPath, headers, timeout: 20_000 },
    (incoming) => {
      const status = incoming.statusCode ?? 502;
      const chunks = [];
      incoming.on("data", (chunk) => chunks.push(chunk));
      incoming.on("end", () => {
        const body = Buffer.concat(chunks);
        const empty = missingAddressUtxosBody(status, body.toString("utf8"), url.pathname);
        if (empty !== null) {
          log(req.method ?? "GET", url.pathname, 200);
          sendJson(res, 200, []);
          return;
        }
        log(req.method ?? "GET", url.pathname, status);
        res.writeHead(status, { "content-type": incoming.headers["content-type"] ?? "application/json" });
        res.end(body);
      });
    },
  );
  out.on("timeout", () => {
    out.destroy();
    if (!res.headersSent) {
      log(req.method ?? "GET", url.pathname, 504);
      sendJson(res, 504, { message: "El proveedor no respondió." });
    }
  });
  out.on("error", () => {
    if (!res.headersSent) {
      log(req.method ?? "GET", url.pathname, 502);
      sendJson(res, 502, { message: "El proveedor no respondió." });
    }
  });
  if ((req.method ?? "GET") === "GET" || (req.method ?? "GET") === "HEAD") {
    out.end();
    return;
  }
  const chunks = [];
  let size = 0;
  req.on("data", (chunk) => {
    size += chunk.length;
    if (size > MAX_BODY) {
      req.destroy();
      out.destroy();
      if (!res.headersSent) sendJson(res, 413, { message: "La transacción firmada supera el tamaño admitido." });
      return;
    }
    chunks.push(chunk);
  });
  req.on("end", () => out.end(Buffer.concat(chunks)));
  req.on("error", () => out.destroy());
}

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".json": "application/json",
};

function serveStatic(req, res) {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  const requested = url.pathname === "/" ? "/index.html" : decodeURIComponent(url.pathname);
  const file = path.resolve(dist, `.${requested}`);
  const inside = file.startsWith(dist + path.sep) || file === path.join(dist, "index.html");
  const target = inside && existsSync(file) && statSync(file).isFile() ? file : path.join(dist, "index.html");
  if (!existsSync(target)) {
    sendJson(res, 503, { message: "La interfaz no está compilada. Ejecutá npm run build en frontend." });
    return;
  }
  res.writeHead(200, { "content-type": TYPES[path.extname(target)] ?? "application/octet-stream" });
  createReadStream(target).pipe(res);
}

const port = Number(process.env.PORT ?? 8787);
http
  .createServer((req, res) => {
    const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    if (pathname === "/health") {
      sendJson(res, upstream.ok ? 200 : 503, { ok: upstream.ok, network: "preprod" });
      return;
    }
    if (pathname === "/blockfrost" || pathname.startsWith("/blockfrost/")) {
      proxy(req, res);
      return;
    }
    if ((req.method ?? "GET") !== "GET" && (req.method ?? "GET") !== "HEAD") {
      sendJson(res, 405, { message: "Este servidor no firma ni guarda semillas." });
      return;
    }
    serveStatic(req, res);
  })
  .listen(port, "0.0.0.0", () => {
    console.log(`CRONK escuchando en ${port}. Red: preprod. El proceso no firma transacciones.`);
  });
