import {
  awaitTransactionConfirmation,
  core,
  guard,
  minCoin,
  output,
  resolveScriptHash,
  spend,
  TxBuilder,
  validity,
  type BuiltTx,
  type IFetcher,
  type ISubmitter,
  type NetworkInput,
  type TxWallet,
  type UTxO,
} from "@meshsdk/core";

import { bundledBlueprint } from "./blueprint.generated.js";
import { explainTxError } from "./errors.js";
import {
  RELEASE_LEAD_MS,
  REFUND_LAG_MS,
  assertCollectionCode,
  assertLockCoversMinimum,
  claimRedeemer,
  decodeEscrowDatumCbor,
  escrowDatum,
  parseParty,
  paymentCodeHash,
  refundRedeemer,
  releaseRedeemer,
  type DecodedEscrow,
  type EscrowTerms,
  type PaymentRule,
} from "./datum.js";

export const LANGUAGE_VERSION = "V3" as const;

/** POSIX milliseconds passed to Mesh. Mesh converts them to slots with the network clock. */
export function releaseValidUntil(deadline: number): number {
  return deadline;
}

/** Refund may start at the deadline millisecond. The upper bound is two hours later. */
export function refundWindow(deadline: number, now: number): { from: number; until: number } {
  return { from: deadline, until: Math.max(now, deadline) + 2 * 60 * 60 * 1000 };
}

export type Blueprint = {
  validators: { title: string; compiledCode: string; hash?: string; [key: string]: unknown }[];
  [key: string]: unknown;
};

export type EscrowProvider = IFetcher & ISubmitter;

export type EscrowContractInput = {
  provider: EscrowProvider;
  network: NetworkInput;
  /** 0 for preview, preprod and devnet. 1 for mainnet. Addresses are checked against it. */
  networkId: 0 | 1;
  wallet: TxWallet;
};

export type EscrowScript = {
  code: string;
  hash: string;
  address: string;
};

export type EscrowUtxo = DecodedEscrow & {
  utxo: UTxO;
  txHash: string;
  outputIndex: number;
};

export type SubmittedEscrowTx = {
  txHash: string;
  /** True only after the provider reports the transaction inside a block. */
  confirmed: boolean;
};

export { bundledBlueprint };

export function hasBundledBlueprint(): boolean {
  return bundledBlueprint !== null;
}

export function findValidator(blueprint: Blueprint, suffix: string): {
  compiledCode: string;
  hash?: string;
} {
  const validator = blueprint.validators.find(
    (v) => v.title === suffix || v.title.endsWith(`.${suffix}`),
  );
  if (!validator) {
    const known = blueprint.validators.map((v) => v.title).join(", ");
    throw new Error(
      `No está el validador "${suffix}" en el blueprint. Hay: ${known}`,
    );
  }
  return { compiledCode: validator.compiledCode, hash: validator.hash };
}

export function getBundledSpendValidator(): { compiledCode: string; hash?: string } {
  if (bundledBlueprint === null) {
    throw new Error(
      "Este build no incluye el blueprint. Compila on-chain (just build) y vuelve a compilar off-chain.",
    );
  }
  return findValidator(bundledBlueprint, "escrow.spend");
}

function lovelaceOf(utxo: UTxO): bigint {
  const coin = utxo.output.amount.find((asset) => asset.unit === "lovelace");
  return BigInt(coin?.quantity ?? "0");
}

/** Hash and enterprise address of the bundled spend validator. No network calls. */
export function escrowScript(networkId: 0 | 1): EscrowScript {
  const compiledCode = getBundledSpendValidator().compiledCode;
  const code = core.normalizePlutusScript(compiledCode, "DoubleCBOR");
  const hash = resolveScriptHash(code, LANGUAGE_VERSION);
  return {
    code: compiledCode,
    hash,
    address: core.scriptHashToBech32(hash, undefined, networkId, false),
  };
}

/** Pending escrows at the script address. Chain UTxOs are the source; spent ones are gone. */
export async function listEscrows(
  provider: EscrowProvider,
  networkId: 0 | 1,
): Promise<EscrowUtxo[]> {
  const { address } = escrowScript(networkId);
  const utxos = await provider.fetchAddressUTxOs(address);
  const decoded: EscrowUtxo[] = [];
  for (const utxo of utxos) {
    const cbor = utxo.output.plutusData;
    if (!cbor) continue;
    try {
      const terms = decodeEscrowDatumCbor(cbor, networkId);
      if (terms.amount !== lovelaceOf(utxo)) continue;
      decoded.push({
        ...terms,
        utxo,
        txHash: utxo.input.txHash,
        outputIndex: utxo.input.outputIndex,
      });
    } catch {
      // A foreign UTxO at this address is ignored, not treated as an escrow.
    }
  }
  return decoded;
}

type OutputRecord = { address?: unknown; consumed_by_tx?: unknown };

/** How outputs of one transaction sit at the script address. Open UTxOs are handled earlier. */
export function interpretScriptOutputs(
  outputs: OutputRecord[],
  scriptAddress: string,
): "spent" | "unconfirmed" | "other" {
  const ours = outputs.filter((item) => item.address === scriptAddress);
  if (ours.length === 0) return "other";
  const spent = ours.every(
    (item) => typeof item.consumed_by_tx === "string" && item.consumed_by_tx.length > 0,
  );
  return spent ? "spent" : "unconfirmed";
}

export type EscrowLookup =
  | { status: "open"; escrow: EscrowUtxo; extra: number }
  | { status: "spent" }
  | { status: "unconfirmed" }
  | { status: "absent" }
  | { status: "other" };

/**
 * Rebuilds one agreement from the provider. An open result is a UTxO still at
 * the script. Anything else is information: it is not a transaction to sign.
 */
export async function lookupEscrow(
  provider: EscrowProvider & { get(url: string): Promise<unknown> },
  networkId: 0 | 1,
  txHash: string,
): Promise<EscrowLookup> {
  const hash = txHash.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(hash)) {
    throw new Error("El hash tiene que ser 64 caracteres hexadecimales.");
  }
  const open = (await listEscrows(provider, networkId)).filter((escrow) => escrow.txHash === hash);
  if (open.length > 0) {
    return { status: "open", escrow: open[0]!, extra: open.length - 1 };
  }
  let body: unknown;
  try {
    body = await provider.get(`txs/${hash}/utxos`);
  } catch (error) {
    if (isNotFound(error)) return { status: "absent" };
    throw new Error(explainTxError(error));
  }
  const outputs = readOutputs(body);
  const kind = interpretScriptOutputs(outputs, escrowScript(networkId).address);
  if (kind === "other") return { status: "other" };
  return { status: kind };
}

function readOutputs(body: unknown): OutputRecord[] {
  if (typeof body !== "object" || body === null || !("outputs" in body)) return [];
  const outputs = (body as { outputs?: unknown }).outputs;
  if (!Array.isArray(outputs)) return [];
  return outputs.filter((item): item is OutputRecord => typeof item === "object" && item !== null);
}

function isNotFound(error: unknown): boolean {
  if (typeof error === "object" && error !== null && "response" in error) {
    const status = (error as { response?: { status?: number } }).response?.status;
    if (status === 404) return true;
  }
  const message = error instanceof Error ? error.message : "";
  return /\b404\b|not found/i.test(message);
}

export class EscrowContract {
  private readonly provider: EscrowProvider;
  private readonly wallet: TxWallet;
  private readonly builder: TxBuilder;
  private readonly networkId: 0 | 1;
  private readonly compiledCode: string;

  constructor(input: EscrowContractInput) {
    this.provider = input.provider;
    this.wallet = input.wallet;
    this.networkId = input.networkId;
    this.builder = new TxBuilder({ network: input.network, provider: input.provider });
    this.compiledCode = getBundledSpendValidator().compiledCode;
  }

  getScript(): EscrowScript {
    return escrowScript(this.networkId);
  }

  /**
   * Lock lovelace at the escrow script. Returns the unsigned transaction.
   * Call `sign`, then `submit`, then `confirm` — submit is not confirmation.
   */
  createEscrow = async (input: {
    beneficiary: string;
    lovelace: bigint;
    deadline: number;
    rule: PaymentRule;
  }): Promise<BuiltTx> => {
    parseParty(input.beneficiary);
    if (!Number.isSafeInteger(input.deadline) || input.deadline <= Date.now() + RELEASE_LEAD_MS) {
      throw new Error(
        "El vencimiento tiene que quedar al menos un minuto y medio en el futuro.",
      );
    }
    const depositor = await this.wallet.getChangeAddress();
    parseParty(depositor);
    const { address } = this.getScript();
    const terms: EscrowTerms = {
      depositor,
      beneficiary: input.beneficiary.trim(),
      amount: input.lovelace,
      deadline: input.deadline,
      rule: input.rule,
    };
    const escrowOutput = output({
      address,
      value: { lovelace: input.lovelace },
      datum: { type: "inline", data: escrowDatum(terms) },
      label: "escrow",
    });
    assertLockCoversMinimum(input.lovelace, await this.ledgerMinimum(escrowOutput));
    return this.finish(this.builder.build([escrowOutput], { payer: this.wallet }));
  };

  release = async (escrow: EscrowUtxo): Promise<BuiltTx> => {
    if (escrow.rule.kind !== "approval") {
      throw new Error("Este pago se cobra con el código, no con la firma del pagador.");
    }
    this.assertSpendable(escrow, "release");
    return this.finish(
      this.builder.build(
        [
          spend.plutus({
            utxo: escrow.utxo,
            script: { code: this.compiledCode, version: LANGUAGE_VERSION },
            redeemer: { data: releaseRedeemer() },
            label: "escrow",
          }),
          output({
            address: escrow.beneficiary,
            value: { lovelace: escrow.amount },
            label: "beneficiary",
          }),
          validity({ until: releaseValidUntil(escrow.deadline) }),
          guard.pubKey({ address: escrow.depositor }),
        ],
        { payer: this.wallet },
      ),
    );
  };

  claim = async (escrow: EscrowUtxo, code: string): Promise<BuiltTx> => {
    if (escrow.rule.kind !== "code") {
      throw new Error("Este pago lo libera la firma del pagador, no un código.");
    }
    this.assertSpendable(escrow, "release");
    const text = assertCollectionCode(code);
    if (paymentCodeHash(text) !== escrow.rule.codeHash) {
      throw new Error("El código no coincide con el hash guardado en el contrato.");
    }
    return this.finish(this.builder.build(
      [
        spend.plutus({
          utxo: escrow.utxo,
          script: { code: this.compiledCode, version: LANGUAGE_VERSION },
          redeemer: { data: claimRedeemer(text) },
          label: "escrow",
        }),
        output({
          address: escrow.beneficiary,
          value: { lovelace: escrow.amount },
          label: "beneficiary",
        }),
        validity({ until: releaseValidUntil(escrow.deadline) }),
      ],
      { payer: this.wallet },
    ),
    );
  };

  refund = async (escrow: EscrowUtxo): Promise<BuiltTx> => {
    this.assertSpendable(escrow, "refund");
    const window = refundWindow(escrow.deadline, Date.now());
    return this.finish(this.builder.build(
      [
        spend.plutus({
          utxo: escrow.utxo,
          script: { code: this.compiledCode, version: LANGUAGE_VERSION },
          redeemer: { data: refundRedeemer() },
          label: "escrow",
        }),
        output({
          address: escrow.depositor,
          value: { lovelace: escrow.amount },
          label: "depositor",
        }),
        validity(window),
        guard.pubKey({ address: escrow.depositor }),
      ],
      { payer: this.wallet },
    ),
    );
  };

  /**
   * Resolves when the transaction is in a block. A resolved submit only means
   * the node accepted the bytes. A timeout leaves the transaction unconfirmed.
   */
  confirm = async (txHash: string): Promise<void> => {
    try {
      await awaitTransactionConfirmation(this.provider, txHash, {
        timeoutMs: 180_000,
        pollMs: 3_000,
      });
    } catch (error) {
      throw new Error(explainTxError(error));
    }
  };

  list = (): Promise<EscrowUtxo[]> => listEscrows(this.provider, this.networkId);

  private async finish(pending: Promise<BuiltTx>): Promise<BuiltTx> {
    try {
      return await pending;
    } catch (error) {
      throw new Error(explainTxError(error));
    }
  }

  private async ledgerMinimum(part: ReturnType<typeof output>): Promise<bigint> {
    if (!this.provider.fetchLatestBlock) {
      throw new Error(
        "Este proveedor no informa el bloque actual. Sin ese dato no se calcula el mínimo de ADA y no se arma la transacción.",
      );
    }
    try {
      const block = await this.provider.fetchLatestBlock();
      const params = await this.provider.fetchProtocolParameters(block.epoch);
      if (!Number.isInteger(params.coinsPerUtxoSize) || params.coinsPerUtxoSize <= 0) {
        throw new Error("El proveedor no devolvió coinsPerUtxoSize. No se supone un mínimo de 2 ADA.");
      }
      return minCoin(part, { coinsPerUtxoSize: params.coinsPerUtxoSize });
    } catch (error) {
      if (error instanceof Error && /coinsPerUtxoSize|bloque actual/.test(error.message)) throw error;
      throw new Error(explainTxError(error));
    }
  }

  private assertSpendable(escrow: EscrowUtxo, action: "release" | "refund"): void {
    const now = Date.now();
    if (action === "release" && now >= escrow.deadline - RELEASE_LEAD_MS) {
      throw new Error(
        "La liberación solo puede enviarse con margen antes del vencimiento.",
      );
    }
    if (action === "refund" && now < escrow.deadline + REFUND_LAG_MS) {
      throw new Error(
        "El reembolso se habilita dos minutos después del vencimiento, para que el rango de validez ya esté en el pasado del nodo.",
      );
    }
    if (escrow.depositorParty.kind !== "key") {
      throw new Error(
        "Esta versión de la aplicación solo firma depositantes de clave. Un depositante script exige el patrón withdraw-0.",
      );
    }
  }
}

export function sameParty(left: string, right: string): boolean {
  try {
    const a = parseParty(left);
    const b = parseParty(right);
    return a.kind === b.kind && a.hash === b.hash;
  } catch {
    return false;
  }
}

export function describeAction(escrow: DecodedEscrow, walletAddress: string | undefined, now = Date.now()): {
  release: boolean;
  claim: boolean;
  refund: boolean;
  note: string;
} {
  const none = { release: false, claim: false, refund: false };
  if (!walletAddress) {
    return { ...none, note: "Conecta una wallet para cobrar o reembolsar." };
  }
  const isDepositor = sameParty(walletAddress, escrow.depositor);
  if (escrow.depositorParty.kind !== "key") {
    return { ...none, note: "El depositante es un script. Esta interfaz no arma el withdraw-0." };
  }
  if (now < escrow.deadline - RELEASE_LEAD_MS) {
    if (escrow.rule.kind === "code") {
      return {
        ...none,
        claim: true,
        note: "Quien tenga el código puede cobrar antes del vencimiento. El ADA sale solo hacia el beneficiario.",
      };
    }
    if (!isDepositor) {
      return { ...none, note: "Este pago lo libera la wallet del pagador, antes del vencimiento." };
    }
    return {
      ...none,
      release: true,
      note: "Puedes liberar el importe al beneficiario. El reembolso se abre después del vencimiento.",
    };
  }
  if (now < escrow.deadline + REFUND_LAG_MS) {
    return {
      ...none,
      note: "El vencimiento está demasiado cerca, o acaba de pasar. Espera a que el reembolso quede dentro del reloj de la red.",
    };
  }
  if (!isDepositor) {
    return { ...none, note: "El plazo venció. Solo el pagador puede recuperar el importe." };
  }
  return {
    ...none,
    refund: true,
    note: "El plazo venció. Puedes recuperar el importe en la dirección del pagador.",
  };
}
