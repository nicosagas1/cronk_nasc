import {
  BlockfrostProvider,
  YaciProvider,
  customNetwork,
  type NetworkInput,
} from "@meshsdk/core";

const NETWORK_IDS = { preview: 0, preprod: 0, mainnet: 1 } as const;

export type PublicNetwork = keyof typeof NETWORK_IDS;
export type AppNetwork = PublicNetwork | "devnet";

export type ChainProvider = BlockfrostProvider | YaciProvider;

export type ProviderConfig =
  | { kind: "yaci"; url: string; adminUrl?: string }
  | { kind: "blockfrost"; endpoint: string };

/**
 * A local indexer and a public network are different chains. Refusing to
 * combine them keeps a devnet UTxO from being spent against preprod, or the
 * reverse.
 */
export function providerFromPublicConfig(input: {
  network: AppNetwork;
  indexerUrl?: string;
  providerUrl?: string;
  projectId?: string;
}): ProviderConfig {
  const indexerUrl = (input.indexerUrl ?? "").trim();
  const providerUrl = (input.providerUrl ?? "").trim();
  const projectId = (input.projectId ?? "").trim();
  if (indexerUrl && input.network !== "devnet") {
    throw new Error(
      "Hay un INDEXER_URL de devnet local y la red seleccionada no es devnet. " +
        "No se mezclan devnet, preview, preprod y mainnet.",
    );
  }
  if (input.network === "devnet") {
    if (!indexerUrl) {
      throw new Error("El devnet local necesita INDEXER_URL.");
    }
    return { kind: "yaci", url: indexerUrl };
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
  return { kind: "blockfrost", endpoint };
}

export function networkIdOf(network: AppNetwork): 0 | 1 {
  if (network === "mainnet") return 1;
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
export async function resolveNetwork(
  network: AppNetwork,
  provider: ChainProvider,
): Promise<NetworkInput> {
  if (network !== "devnet") return network;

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
