/** Preprod-only Blockfrost gate. The project id never leaves the server process. */

const GET_ROOTS = new Set(["genesis", "blocks", "txs", "addresses", "epochs", "scripts", "network"]);
const POST_PATHS = new Set(["tx/submit", "utils/txs/evaluate", "utils/txs/evaluate/utxos"]);

export function readBlockfrostConfig(env) {
  const projectId = (env.BLOCKFROST_PROJECT_ID ?? "").trim();
  const baseUrl = (env.BLOCKFROST_BASE_URL ?? "").trim();
  if (!projectId) return { ok: false, message: "Falta BLOCKFROST_PROJECT_ID." };
  if (!projectId.toLowerCase().startsWith("preprod")) {
    return { ok: false, message: "BLOCKFROST_PROJECT_ID tiene que ser de Preprod. Mainnet y Preview quedan rechazadas." };
  }
  let url;
  try {
    url = new URL(baseUrl);
  } catch {
    return { ok: false, message: "BLOCKFROST_BASE_URL no es válida." };
  }
  if (url.host.toLowerCase() !== "cardano-preprod.blockfrost.io") {
    return { ok: false, message: "BLOCKFROST_BASE_URL tiene que ser https://cardano-preprod.blockfrost.io/api/v0." };
  }
  return {
    ok: true,
    hostname: url.hostname,
    pathname: url.pathname.replace(/\/$/, ""),
    projectId,
  };
}

export function allowProxyRequest(method, requestPath) {
  const path = requestPath.replace(/^\/blockfrost\/?/, "").replace(/^\//, "").split("?")[0];
  if (method === "GET" || method === "HEAD") return GET_ROOTS.has(path.split("/")[0]);
  if (method === "POST") return POST_PATHS.has(path);
  return false;
}

const ADDRESS_UTXOS = /^addresses\/[^/]+\/utxos$/;

/**
 * Blockfrost answers 404 when an address has never been used. That is an empty
 * UTxO set, not a missing route. Only the address UTxO list is rewritten.
 */
export function missingAddressUtxosBody(status, bodyText, requestPath) {
  if (status !== 404) return null;
  const path = String(requestPath)
    .replace(/^\/blockfrost\/?/, "")
    .replace(/^\//, "")
    .split("?")[0]
    .replace(/^api\/v0\//, "");
  if (!ADDRESS_UTXOS.test(path)) return null;
  let json;
  try {
    json = JSON.parse(bodyText);
  } catch {
    return null;
  }
  if (json.status_code !== 404 || json.error !== "Not Found") return null;
  if (json.message !== "The requested component has not been found.") return null;
  return "[]";
}
