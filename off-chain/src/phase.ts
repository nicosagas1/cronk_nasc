import { TxError } from "@meshsdk/core";
import { explainTxError } from "./errors.js";

export type ChainPhase = "building" | "signing" | "submitted" | "confirmed" | "error";
export type EscrowTxKind = "create" | "release" | "claim" | "refund";

/** Copy for the interface. Confirmation is a separate sentence from signing or submit. */
export function phaseCopy(phase: ChainPhase, kind: EscrowTxKind): { title: string; detail: string } {
  if (phase === "error") {
    return {
      title: "Transacción fallida",
      detail: "Esta operación no quedó confirmada. Si no entró en un bloque, los fondos siguen donde estaban.",
    };
  }
  if (phase === "building") {
    return {
      title: "Preparando transacción",
      detail: "Todavía no se pidió la firma. Los fondos no se movieron.",
    };
  }
  if (phase === "signing") {
    return {
      title: "Esperando firma",
      detail: "La wallet tiene la transacción. Todavía no se envió y los fondos no se movieron.",
    };
  }
  if (phase === "submitted") {
    return {
      title: "Transacción enviada",
      detail: "El nodo la recibió. Aún no está en un bloque, así que no está bloqueada, liberada, cobrada ni reembolsada.",
    };
  }
  if (kind === "create") {
    return { title: "Confirmada en un bloque", detail: "El ADA quedó bloqueado en el contrato." };
  }
  if (kind === "release") {
    return { title: "Confirmada en un bloque", detail: "La liberación está en un bloque. El ADA fue al beneficiario." };
  }
  if (kind === "claim") {
    return { title: "Confirmada en un bloque", detail: "El cobro con código está en un bloque. El ADA fue al beneficiario." };
  }
  return { title: "Confirmada en un bloque", detail: "El reembolso está en un bloque. El ADA volvió al depositante." };
}

export type RecoveryState =
  | "wallet-off"
  | "provider-down"
  | "network-unverified"
  | "tx-rejected"
  | "tx-unconfirmed"
  | "utxo-spent"
  | "deadline"
  | "query-failed";

/** Titles for the desk. The detail that follows is the specific failure, when there is one. */
export function recoveryCopy(state: RecoveryState): { title: string; detail: string } {
  switch (state) {
    case "wallet-off":
      return {
        title: "Wallet desconectada",
        detail: "No hay una sesión CIP-30. Las firmas quedan apagadas.",
      };
    case "provider-down":
      return {
        title: "Proveedor sin conexión",
        detail: "No se pudo leer el genesis. Sin eso no se consulta el contrato y no se firma.",
      };
    case "network-unverified":
      return {
        title: "Red no verificada",
        detail: "El identificador CIP-30 no alcanza. El genesis del proveedor no es el de Preprod y las firmas quedan apagadas.",
      };
    case "tx-rejected":
      return {
        title: "Transacción rechazada",
        detail: "No se envió, o el contrato la rechazó al evaluarla. Los fondos no se movieron por esta operación.",
      };
    case "tx-unconfirmed":
      return {
        title: "Transacción enviada, sin confirmar",
        detail: "El hash ya salió hacia la red o sigue a la espera de un bloque. No está confirmada. No la firmes otra vez.",
      };
    case "utxo-spent":
      return {
        title: "UTxO ya gastado",
        detail: "Ese acuerdo ya no está en el contrato. Otra transacción pudo consumirlo.",
      };
    case "deadline":
      return {
        title: "Vencimiento alcanzado",
        detail: "Pasó la hora del datum. La liberación y el cobro con código ya no entran. El reembolso, si corresponde, es del depositante.",
      };
    case "query-failed":
      return {
        title: "Error al consultar el contrato",
        detail: "No se pudo leer la dirección del script. Se puede volver a consultar.",
      };
  }
}

/** Maps a build, a signature or a confirmation failure onto one recovery state. */
export function classifyFailure(error: unknown): { state: RecoveryState; message: string } {
  const message = explainTxError(error);
  if (/Preview|Mainnet|network magic|genesis no es el de Preprod|no devolvió el genesis|no devolvió el network magic/i.test(message)) {
    return { state: "network-unverified", message };
  }
  if (/no respondió|sin conexión|Falta el endpoint|BLOCKFROST_PROJECT_ID no está|ECONN|ENOTFOUND|network error|fetch failed/i.test(message)) {
    return { state: "provider-down", message };
  }
  if (/UTxO ya no|gastad/i.test(message)) return { state: "utxo-spent", message };
  if (/vencimiento|plazo venc/i.test(message)) return { state: "deadline", message };
  if (/sin confirmar|tiempo de espera|no está confirmada/i.test(message)) {
    return { state: "tx-unconfirmed", message };
  }
  if (/rechaz|declin|refus|cancel|denied|aborted/i.test(message)) {
    return { state: "tx-rejected", message };
  }
  if (TxError.is(error)) {
    switch (error.code) {
      case "UTXO_NOT_FOUND":
        return { state: "utxo-spent", message };
      case "CONFIRM_TIMEOUT":
        return { state: "tx-unconfirmed", message };
      case "PROVIDER_FAILED":
      case "CANNOT_OBSERVE":
        return { state: "provider-down", message };
      case "WALLET_FAILED":
      case "EVALUATION_FAILED":
      case "EXUNITS_TOO_LOW":
      case "EXUNITS_EXCEEDED":
      case "EVALUATION_NOT_CONVERGED":
        return { state: "tx-rejected", message };
      default:
        break;
    }
  }
  return { state: "query-failed", message };
}

/** Local history is not chain state. Pending entries stay pending until confirm() succeeds. */
export function localTxNote(
  tx: { confirmed: boolean; at: number; network?: string },
  now: number,
  currentNetwork?: string,
): string | null {
  if (tx.network && currentNetwork && tx.network !== currentNetwork) {
    return "Esta entrada es de otra red. No confirma un pago de la red actual.";
  }
  if (!tx.confirmed && now - tx.at >= 180_000) {
    return "Sigue sin verse en un bloque. No está confirmada. Si el hash ya se envió, no la firmes de nuevo: volvé a consultar al proveedor.";
  }
  if (!tx.confirmed) {
    return "Todavía sin confirmación en un bloque.";
  }
  return null;
}
