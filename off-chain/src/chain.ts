import {
  BlockfrostProvider,
  YaciProvider,
  customNetwork,
  type NetworkInput,
} from "@meshsdk/core";

const NETWORK_IDS = { preview: 0, preprod: 0, mainnet: 1 } as const;

export type PublicNetwork = keyof typeof NETWORK_IDS;
export type AppNetwork = PublicNetwork | "devnet";

/** Faucet de Preprod. Solo para devolver test ADA. No es la wallet ni el script. */
export const PREPROD_FAUCET_RETURN_ADDRESS =
  "addr_test1vzpwq95z3xyum8vqndgdd9mdnmafh3djcxnc6jemlgdmswcve6tkw";

/**
 * Public Shelley genesis of Preprod. Preview uses magic 2 and a later
 * system start. CIP-30 reports 0 for both, so the provider genesis is the check.
 */
export const PREPROD_NETWORK_MAGIC = 1;
export const PREPROD_SYSTEM_START = 1_654_041_600;

export type GenesisReader = {
  get(url: string): Promise<unknown>;
};

export type ChainProvider = BlockfrostProvider | YaciProvider;

export type ProviderConfig =
  | { kind: "yaci"; url: string; adminUrl?: string }
  | { kind: "blockfrost"; endpoint: string };

/**
 * Same-origin path. Vite adds the `project_id` header from BLOCKFROST_PROJECT_ID.
 * That variable is not prefixed with VITE_, so the browser bundle does not receive it.
 */
export const BLOCKFROST_PROXY_PATH = "/blockfrost";

/**
 * A local indexer and a public network are different chains. Refusing to
 * combine them keeps a devnet UTxO from being spent against preprod, or the
 * reverse. The endpoint itself has to name Preprod.
 */
function assertPreprodEndpoint(endpoint: string): void {
  if (endpoint === BLOCKFROST_PROXY_PATH) return;
  const lower = endpoint.toLowerCase();
  if (lower.startsWith("http://") || lower.startsWith("https://")) {
    let host = "";
    try {
      host = new URL(endpoint).host.toLowerCase();
    } catch {
      throw new Error("La URL del proveedor no es válida.");
    }
    if (
      host.includes("cardano-preview") ||
      host.includes("cardano-mainnet") ||
      host === "localhost" ||
      host.startsWith("127.0.0.1")
    ) {
      throw new Error("El proveedor tiene que ser de Cardano Preprod.");
    }
    if (!host.includes("cardano-preprod")) {
      throw new Error("La URL del proveedor tiene que ser de Preprod.");
    }
    return;
  }
  if (!lower.startsWith("preprod")) {
    throw new Error("El identificador de proyecto tiene que ser de Preprod.");
  }
}

export function providerFromPublicConfig(input: {
  network: AppNetwork;
  indexerUrl?: string;
  providerUrl?: string;
  projectId?: string;
}): ProviderConfig {
  const indexerUrl = (input.indexerUrl ?? "").trim();
  const providerUrl = (input.providerUrl ?? "").trim();
  const projectId = (input.projectId ?? "").trim();
  if (input.network !== "preprod") {
    throw new Error("CRONK solo usa Cardano Preprod. No se acepta preview, mainnet ni devnet.");
  }
  if (indexerUrl) {
    throw new Error(
      "Hay un INDEXER_URL y esta etapa solo usa Preprod. No se mezcla con un devnet.",
    );
  }
  if (providerUrl && projectId) {
    throw new Error("Indica el endpoint o el identificador del proyecto, no los dos.");
  }
  const endpoint = providerUrl || projectId;
  if (!endpoint) {
    throw new Error(
      "Falta el endpoint del proveedor o el identificador de proyecto para la red pública.",
    );
  }
  assertPreprodEndpoint(endpoint);
  return { kind: "blockfrost", endpoint };
}

export function networkIdOf(network: AppNetwork): 0 | 1 {
  if (network !== "preprod") {
    throw new Error("CRONK solo usa Cardano Preprod.");
  }
  return 0;
}

export function createProvider(config: ProviderConfig): ChainProvider {
  if (config.kind === "yaci") {
    return config.adminUrl
      ? new YaciProvider(config.url, config.adminUrl)
      : new YaciProvider(config.url);
  }
  // A URL selects Mesh's custom-endpoint mode. A project id selects Blockfrost.
  return new BlockfrostProvider(config.endpoint);
}

/**
 * Public networks are known by name. A local devnet has its own slot clock:
 * POSIX time in the validator is the ledger's validity range, and Mesh converts
 * those milliseconds with this clock. The validator never sees slot numbers.
 */
function unixOf(value: unknown): number | null {
  if (typeof value === "number" && Number.isSafeInteger(value)) return value;
  if (typeof value === "string" && /^\d+$/.test(value)) {
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) ? parsed : null;
  }
  return null;
}

/**
 * Reads Blockfrost `GET /genesis`. A failed read is not Preprod: callers must
 * keep signatures disabled.
 */
export async function assertPreprodProvider(provider: GenesisReader): Promise<void> {
  let genesis: unknown;
  try {
    genesis = await provider.get("genesis");
  } catch (error) {
    const detail = error instanceof Error ? error.message.trim() : "";
    if (/BLOCKFROST_|clave de Blockfrost|project token|Forbidden/i.test(detail)) {
      throw new Error(
        `${detail} Sin el genesis de Preprod no se consultan datos ni se habilitan firmas.`,
      );
    }
    throw new Error(
      "El proveedor no respondió. Sin el genesis de Preprod no se consultan datos ni se habilitan firmas.",
    );
  }
  if (typeof genesis !== "object" || genesis === null) {
    throw new Error("El proveedor no devolvió el genesis de Preprod. Las firmas quedan apagadas.");
  }
  const body = genesis as { network_magic?: unknown; system_start?: unknown };
  const magic = unixOf(body.network_magic);
  const systemStart = unixOf(body.system_start);
  if (magic === null || systemStart === null) {
    throw new Error("El proveedor no devolvió el network magic de Preprod. Las firmas quedan apagadas.");
  }
  if (magic === 2) {
    throw new Error(
      "El proveedor respondió con el genesis de Preview. CIP-30 también anuncia 0 en esa red. Las firmas quedan apagadas.",
    );
  }
  if (magic === 764_824_073) {
    throw new Error("El proveedor respondió con el genesis de Mainnet. Las firmas quedan apagadas.");
  }
  if (magic !== PREPROD_NETWORK_MAGIC || systemStart !== PREPROD_SYSTEM_START) {
    throw new Error(
      `El genesis no es el de Preprod (network magic ${magic}). Las firmas quedan apagadas.`,
    );
  }
}

/** True only when the provider already shows the transaction inside a block. */
export async function providerSeesTransaction(provider: GenesisReader, txHash: string): Promise<boolean> {
  const hash = txHash.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(hash)) return false;
  try {
    const body = await provider.get(`txs/${hash}`);
    if (typeof body !== "object" || body === null) return false;
    const block = (body as { block?: unknown }).block;
    return typeof block === "string" && block.length > 0;
  } catch {
    return false;
  }
}

export async function resolveNetwork(
  network: AppNetwork,
  provider: ChainProvider,
): Promise<NetworkInput> {
  if (network === "preprod") {
    await assertPreprodProvider(provider);
    return network;
  }
  if (network !== "devnet") {
    throw new Error("CRONK solo usa Cardano Preprod.");
  }

  let slotLengthMs = 1000;
  let epochLength = 432000;
  let magic: number | undefined;
  try {
    const genesis = await provider.get("genesis");
    if (Number(genesis?.slot_length) > 0) slotLengthMs = Number(genesis.slot_length) * 1000;
    if (Number(genesis?.epoch_length) > 0) epochLength = Number(genesis.epoch_length);
    if (Number.isSafeInteger(genesis?.network_magic)) magic = genesis.network_magic;
  } catch {
    // Yaci Store has no genesis endpoint. One-second slots are the devnet default.
  }
  const block = await provider.get("blocks/latest");
  const slot = Number(block?.slot);
  const time = Number(block?.time);
  if (!Number.isFinite(slot) || !Number.isFinite(time)) {
    throw new Error("El devnet no devolvió un bloque reciente para calcular su reloj.");
  }
  return customNetwork({
    name: "devnet",
    magic,
    systemStart: time * 1000 - slot * slotLengthMs,
    slotLengthMs,
    epochLength,
  });
}

export function isPublicNetwork(value: string): value is PublicNetwork {
  return value in NETWORK_IDS;
}
