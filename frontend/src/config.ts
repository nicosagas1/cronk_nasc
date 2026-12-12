import {
  BLOCKFROST_PROXY_PATH,
  escrowScript,
  networkIdOf,
  providerFromPublicConfig,
  type AppNetwork,
  type EscrowScript,
  type ProviderConfig,
} from "cronk-off-chain";

export type ChainSetup =
  | { ok: true; network: AppNetwork; networkId: 0 | 1; provider: ProviderConfig; script: EscrowScript }
  | { ok: false; network: AppNetwork; networkId: 0 | 1; message: string; script?: EscrowScript };

const PREPROD = "preprod" as const;

export function loadChainSetup(): ChainSetup {
  const requested = (import.meta.env.VITE_CARDANO_NETWORK ?? PREPROD).trim();
  const network = PREPROD;
  const networkId = networkIdOf(network);
  if (requested !== PREPROD) {
    return {
      ok: false,
      network,
      networkId,
      message: `VITE_CARDANO_NETWORK=${requested} no se acepta. CRONK solo usa Preprod.`,
    };
  }
  const indexerUrl = (import.meta.env.VITE_INDEXER_URL ?? "").trim();
  if (indexerUrl) {
    return {
      ok: false,
      network,
      networkId,
      message: "VITE_INDEXER_URL no se usa. Esta etapa solo consulta Preprod.",
    };
  }
  const leakedKey = (import.meta.env.VITE_PROJECT_ID ?? "").trim();
  if (leakedKey) {
    return {
      ok: false,
      network,
      networkId,
      message:
        "VITE_PROJECT_ID expondría la clave en el navegador. Sacala de ahí. La clave va en BLOCKFROST_PROJECT_ID, que solo lee el servidor.",
    };
  }
  let script: EscrowScript | undefined;
  try {
    script = escrowScript(networkId);
  } catch {
    script = undefined;
  }
  try {
    const providerUrl = (import.meta.env.VITE_PROVIDER_URL ?? "").trim();
    if (providerUrl !== BLOCKFROST_PROXY_PATH) {
      return {
        ok: false,
        network,
        networkId,
        script,
        message:
          "La interfaz consulta por /blockfrost. La URL y la clave de Blockfrost las lee el servidor, no el navegador.",
      };
    }
    const provider = providerFromPublicConfig({
      network,
      indexerUrl,
      providerUrl,
    });
    if (!script) {
      return {
        ok: false,
        network,
        networkId,
        message: "El blueprint del contrato no está empaquetado. Compila on-chain y off-chain.",
      };
    }
    return { ok: true, network, networkId, provider, script };
  } catch (error) {
    return {
      ok: false,
      network,
      networkId,
      script,
      message: error instanceof Error ? error.message : "La red no está configurada.",
    };
  }
}

export function lovelaceToAda(lovelace: bigint): string {
  const whole = lovelace / 1_000_000n;
  const frac = (lovelace % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return frac.length > 0 ? `${whole}.${frac}` : whole.toString();
}

export function adaToLovelace(text: string): bigint | null {
  const normalized = text.trim().replace(",", ".");
  const match = /^(\d+)(?:\.(\d{1,6}))?$/.exec(normalized);
  if (!match) return null;
  const whole = BigInt(match[1] ?? "0");
  const frac = (match[2] ?? "").padEnd(6, "0");
  const value = whole * 1_000_000n + BigInt(frac || "0");
  return value > 0n ? value : null;
}

export function shortAddress(address: string): string {
  if (address.length < 18) return address;
  return `${address.slice(0, 12)}…${address.slice(-6)}`;
}

export function formatWhen(ms: number): string {
  return new Intl.DateTimeFormat("es", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(ms));
}
