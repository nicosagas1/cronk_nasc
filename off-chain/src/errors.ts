import { TxError } from "@meshsdk/core";

function detailOf(error: unknown): unknown {
  if (typeof error === "object" && error !== null && "details" in error) {
    return error.details;
  }
  return undefined;
}

function minCoinOf(details: unknown): bigint | undefined {
  if (typeof details === "object" && details !== null && "minCoin" in details) {
    const value = details.minCoin;
    if (typeof value === "bigint") return value;
  }
  return undefined;
}

/**
 * Spanish text for a build, a signature rejection or a confirmation wait.
 * A signed or submitted transaction is never described as confirmed.
 */
export function explainTxError(error: unknown): string {
  if (TxError.is(error)) {
    const details = detailOf(error);
    switch (error.code) {
      case "INSUFFICIENT_COLLATERAL":
        return "La wallet no tiene collateral suficiente. En la extensión hace falta un UTxO de ADA, sin otros tokens, marcado como collateral. No se envió la transacción.";
      case "INSUFFICIENT_FUNDS":
        return "No hay ADA suficiente para el importe, la comisión y el collateral. La transacción no se equilibró y no se envió.";
      case "OUTPUT_BELOW_MIN_COIN": {
        const min = minCoinOf(details);
        return min === undefined
          ? "El output queda por debajo del mínimo de ADA de la red. No se armó la transacción."
          : `El output queda por debajo del mínimo de ADA de la red. Hacen falta al menos ${min} lovelace. No se armó la transacción.`;
      }
      case "FEE_TOO_LOW":
        return "La comisión no cubre el mínimo de la red. No se envió la transacción.";
      case "EVALUATION_FAILED":
      case "EXUNITS_TOO_LOW":
      case "EXUNITS_EXCEEDED":
      case "EVALUATION_NOT_CONVERGED":
        return "El contrato rechazó la transacción al evaluarla. Los fondos no se movieron.";
      case "UTXO_NOT_FOUND":
        return "Ese UTxO ya no está disponible. Otra transacción pudo gastarlo, o el proveedor no lo ve. No se armó un gasto nuevo.";
      case "PROVIDER_FAILED":
      case "CANNOT_OBSERVE":
        return "El proveedor no respondió con los datos de la red. La operación no quedó confirmada. Se puede volver a consultar.";
      case "CONFIRM_TIMEOUT":
        return "Pasó el tiempo de espera y el proveedor no mostró la transacción en un bloque. No está confirmada. No la firmes otra vez si el hash ya se envió.";
      case "WALLET_FAILED":
        return "La wallet no pudo completar la operación. Si rechazaste la firma, no se envió nada.";
      case "TX_TOO_LARGE":
        return "La transacción no entra en el tamaño que admite la red. No se envió.";
      default:
        break;
    }
  }
  const message = error instanceof Error ? error.message : "La operación no se completó.";
  if (/declin|reject|refus|cancel|denied|aborted/i.test(message)) {
    return "La wallet rechazó la firma. No se envió la transacción y los fondos no se movieron.";
  }
  if (/timeout|timed out/i.test(message)) {
    return "Pasó el tiempo de espera y el proveedor no mostró la transacción en un bloque. No está confirmada.";
  }
  return message;
}
