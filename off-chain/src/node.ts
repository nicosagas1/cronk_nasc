import { existsSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import { MeshWallet, YaciProvider } from "@meshsdk/core";

import {
  createProvider,
  isPublicNetwork,
  providerFromPublicConfig,
  resolveNetwork,
  type AppNetwork,
  type ChainProvider,
  type ProviderConfig,
} from "./chain.js";
import { EscrowContract } from "./contract.js";

export type { AppNetwork, ChainProvider, ProviderConfig };
export { createProvider, resolveNetwork, providerFromPublicConfig };

const demeterUrl = (network: "preview" | "preprod" | "mainnet", apiKey: string) =>
  `https://${apiKey}.cardano-${network}.blockfrost-m1.demeter.run/api/v0`;

export type EscrowEnv = {
  network: AppNetwork;
  networkId: 0 | 1;
  provider: ProviderConfig;
  mnemonic: string[];
};

export type EnvResult = { ok: true; env: EscrowEnv } | { ok: false; missing: string[] };

/**
 * Reads `../.env` for CARDANO_NETWORK and the connection seam, and a gitignored
 * `.env` / `.env.local` for MNEMONIC and DEMETER_API_KEY. Does not override
 * variables already present in the process.
 */
export function loadEnv(envFiles = ["../.env", ".env.local", ".env"]): EnvResult {
  for (const path of envFiles) {
    if (existsSync(path)) loadDotenv({ path, override: false });
  }

  const requested = (process.env.CARDANO_NETWORK ?? "preview").trim();
  const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
  const mnemonicRaw = process.env.MNEMONIC ?? "";
  const missing: string[] = [];

  let network: AppNetwork;
  if (indexerUrl) {
    network = "devnet";
    if (requested !== "preview" && requested !== "preprod" && requested !== "devnet") {
      missing.push(
        "CARDANO_NETWORK no puede ser mainnet mientras INDEXER_URL apunta a un devnet",
      );
    }
  } else if (isPublicNetwork(requested)) {
    network = requested;
  } else {
    network = "preview";
    missing.push("CARDANO_NETWORK (preview, preprod o mainnet)");
  }

  let provider: ProviderConfig;
  if (indexerUrl) {
    const adminUrl = (process.env.YACI_ADMIN_URL ?? "").trim();
    provider = { kind: "yaci", url: indexerUrl, adminUrl: adminUrl || undefined };
  } else {
    const apiKey = (process.env.DEMETER_API_KEY ?? "").trim();
    if (!apiKey) missing.push("DEMETER_API_KEY (o un devnet con INDEXER_URL)");
    const publicNetwork = isPublicNetwork(requested) ? requested : "preview";
    provider = { kind: "blockfrost", endpoint: demeterUrl(publicNetwork, apiKey) };
  }

  if (!mnemonicRaw.trim()) missing.push("MNEMONIC");
  if (missing.length > 0) return { ok: false, missing };

  return {
    ok: true,
    env: {
      network,
      networkId: network === "mainnet" ? 1 : 0,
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

/** Fund an address from the Yaci faucet. The amount is ADA, not lovelace. No-op off devnet. */
export async function topupOnDevnet(
  provider: ChainProvider,
  address: string,
  ada: string,
): Promise<boolean> {
  if (provider instanceof YaciProvider) {
    await provider.addressTopup(address, ada);
    return true;
  }
  return false;
}
