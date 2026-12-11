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
