import { existsSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import { MeshWallet } from "@meshsdk/core";

import {
  createProvider,
  providerFromPublicConfig,
  resolveNetwork,
  type AppNetwork,
  type ChainProvider,
  type ProviderConfig,
} from "./chain.js";
import { EscrowContract } from "./contract.js";

export type { AppNetwork, ChainProvider, ProviderConfig };
export { createProvider, resolveNetwork, providerFromPublicConfig };

const demeterPreprodUrl = (apiKey: string) =>
  `https://${apiKey}.cardano-preprod.blockfrost-m1.demeter.run/api/v0`;

const DEFAULT_ENV_FILES = ["../.env", ".env.local", ".env", "../frontend/.env"];

/** Blockfrost project id, or a Demeter key. The browser never receives either one. */
export function blockfrostEndpointFromEnv(): { ok: true; endpoint: string } | { ok: false; message: string } {
  const projectId = (process.env.BLOCKFROST_PROJECT_ID ?? "").trim();
  const baseUrl = (process.env.BLOCKFROST_BASE_URL ?? "").trim();
  const demeter = (process.env.DEMETER_API_KEY ?? "").trim();
  if (projectId) {
    if (!projectId.toLowerCase().startsWith("preprod")) {
      return { ok: false, message: "BLOCKFROST_PROJECT_ID tiene que ser de Preprod" };
    }
    if (baseUrl) {
      let host = "";
      try {
        host = new URL(baseUrl).host.toLowerCase();
      } catch {
        return { ok: false, message: "BLOCKFROST_BASE_URL no es válida" };
      }
      if (host.includes("cardano-preview") || host.includes("cardano-mainnet") || host !== "cardano-preprod.blockfrost.io") {
        return { ok: false, message: "BLOCKFROST_BASE_URL tiene que ser la API de Blockfrost de Preprod" };
      }
    }
    return { ok: true, endpoint: projectId };
  }
  if (demeter) {
    if (demeter.includes("://") || demeter.toLowerCase().includes("koios")) {
      return { ok: false, message: "DEMETER_API_KEY es una clave de Preprod, no una URL" };
    }
    return { ok: true, endpoint: demeterPreprodUrl(demeter) };
  }
  return { ok: false, message: "BLOCKFROST_PROJECT_ID o DEMETER_API_KEY de un proyecto Blockfrost de preprod" };
}

export type EscrowEnv = {
  network: AppNetwork;
  networkId: 0 | 1;
  provider: ProviderConfig;
  mnemonic: string[];
};

export type EnvResult = { ok: true; env: EscrowEnv } | { ok: false; missing: string[] };

/**
 * Reads `../.env` for CARDANO_NETWORK, then gitignored env files, then
 * `frontend/.env` for BLOCKFROST_PROJECT_ID. Does not override variables already
 * present in the process. Only Preprod is accepted. A mnemonic is required to sign.
 */
export function loadEnv(envFiles = DEFAULT_ENV_FILES): EnvResult {
  for (const path of envFiles) {
    if (existsSync(path)) loadDotenv({ path, override: false });
  }

  const requested = (process.env.CARDANO_NETWORK ?? "preprod").trim();
  const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
  const mnemonicRaw = process.env.MNEMONIC ?? "";
  const missing: string[] = [];

  if (requested !== "preprod") {
    missing.push(
      `CARDANO_NETWORK=${requested || "(vacío)"} no se acepta. CRONK solo usa preprod`,
    );
  }
  if (indexerUrl) {
    missing.push(
      "INDEXER_URL tiene que quedar vacío. Esta etapa no usa devnet, preview ni mainnet",
    );
  }

  const endpoint = blockfrostEndpointFromEnv();
  if (!endpoint.ok) missing.push(endpoint.message);
  if (!mnemonicRaw.trim()) missing.push("MNEMONIC");
  if (missing.length > 0 || !endpoint.ok) return { ok: false, missing };

  const provider: ProviderConfig = {
    kind: "blockfrost",
    endpoint: endpoint.endpoint,
  };

  return {
    ok: true,
    env: {
      network: "preprod",
      networkId: 0,
      provider,
      mnemonic: mnemonicRaw.trim().split(/\s+/),
    },
  };
}

export async function createEscrowContractFromEnv(options: { env: EscrowEnv }): Promise<{
  contract: EscrowContract;
  wallet: MeshWallet;
  provider: ChainProvider;
}> {
  const { env } = options;
  const provider = createProvider(env.provider);
  const wallet = new MeshWallet({
    networkId: env.networkId,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words: env.mnemonic },
  });
  await wallet.init();
  const contract = new EscrowContract({
    provider,
    network: await resolveNetwork(env.network, provider),
    networkId: env.networkId,
    wallet,
  });
  return { contract, wallet, provider };
}
