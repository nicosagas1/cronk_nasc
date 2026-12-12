import * as blakeNamespace from "blakejs";

/**
 * Node ESM only exposes `blake2bHex` on the CommonJS default. Vite also
 * synthesizes a named export. Either one is the same blake2b-256.
 */
function blake2bHex(input: Uint8Array): string {
  const loaded = blakeNamespace as unknown as {
    blake2bHex?: (data: Uint8Array, key: undefined, outlen: number) => string;
    default?: { blake2bHex: (data: Uint8Array, key: undefined, outlen: number) => string };
  };
  const hash = loaded.blake2bHex ?? loaded.default?.blake2bHex;
  if (!hash) throw new Error("No se pudo cargar blake2b.");
  return hash(input, undefined, 32);
}
import {
  deserializeAddress,
  deserializeDatum,
  hexToString,
  mConStr0,
  mConStr1,
  mConStr2,
  mPubKeyAddress,
  mScriptAddress,
  pubKeyAddress,
  scriptAddress,
  serializeAddressObj,
  stringToHex,
} from "@meshsdk/core";

/** UTF-8 byte cap. Matches `max_condition_bytes` on-chain. */
export const MAX_CONDITION_BYTES = 128;

/**
 * Minimum collection-code length. Matches `min_code_bytes`. Sixteen random
 * bytes are 128 bits; the contract only checks the length.
 */
export const MIN_CODE_BYTES = 16;

/**
 * Floor the interface asks for before it even looks at protocol parameters.
 * The ledger minimum depends on the datum size and `coinsPerUtxoSize`, and
 * `createEscrow` refuses an amount below that calculated minimum.
 */
export const MIN_LOCK_LOVELACE = 2_000_000n;

/** Release is not offered in the last 90s: the tx must still land before the deadline. */
export const RELEASE_LEAD_MS = 90_000;

/**
 * Refund is not offered until 2 minutes after the deadline. Mesh turns `from`
 * into the first slot at or after that instant, and a node rejects a lower
 * bound that is still ahead of its tip.
 */
export const REFUND_LAG_MS = 120_000;

export type PartyKind = "key" | "script";

export type ParsedParty = {
  kind: PartyKind;
  hash: string;
  stakeHash?: string;
  stakeIsScript: boolean;
};

type MeshNode = {
  alternative?: number;
  constructor?: number;
  fields?: unknown[];
  bytes?: string;
  int?: number | bigint;
};

export function utf8Size(text: string): number {
  return new TextEncoder().encode(text).length;
}

export function assertCondition(condition: string, label = "La condición del acuerdo"): string {
  const text = condition.trim();
  if (text.length === 0) {
    throw new Error(`${label} es obligatoria.`);
  }
  const size = utf8Size(text);
  if (size > MAX_CONDITION_BYTES) {
    throw new Error(`${label} ocupa ${size} bytes y el máximo es ${MAX_CONDITION_BYTES}.`);
  }
  return text;
}

export function collectionCodeIssue(code: string): string | null {
  const size = utf8Size(code.trim());
  if (size >= MIN_CODE_BYTES && size <= MAX_CONDITION_BYTES) return null;
  return (
    `El código ocupa ${size} bytes. Hacen falta entre ${MIN_CODE_BYTES} y ${MAX_CONDITION_BYTES}. ` +
    "Generá uno aleatorio: una palabra corta se puede probar contra el hash. " +
    "Al cobrar, el código queda público en la transacción."
  );
}

export function assertCollectionCode(code: string): string {
  const issue = collectionCodeIssue(code);
  if (issue) throw new Error(issue);
  return code.trim();
}

/** 16 random bytes, shown as 32 hex characters. That string is the preimage. */
export function generateCollectionCode(): string {
  const bytes = new Uint8Array(MIN_CODE_BYTES);
  crypto.getRandomValues(bytes);
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** blake2b-256 of the UTF-8 code. Same digest the Aiken validator recomputes. */
export function paymentCodeHash(code: string): string {
  return blake2bHex(new TextEncoder().encode(code));
}

export type PaymentRule =
  | { kind: "approval"; detail: string }
  | { kind: "code"; codeHash: string };

export function approvalRule(detail: string): PaymentRule {
  return { kind: "approval", detail: assertCondition(detail) };
}

export function codeRule(code: string): PaymentRule {
  const text = assertCollectionCode(code);
  return { kind: "code", codeHash: paymentCodeHash(text) };
}

export function assertLockAmount(lovelace: bigint): void {
  if (lovelace < MIN_LOCK_LOVELACE) {
    throw new Error(
      `El piso de la interfaz es ${MIN_LOCK_LOVELACE} lovelace (2 ADA). El mínimo del ledger se calcula aparte, con el datum y los parámetros de la red.`,
    );
  }
}

/** Refuse an amount below the interface floor or below the ledger minimum for this output. */
export function assertLockCoversMinimum(lovelace: bigint, ledgerMinimum: bigint): void {
  if (ledgerMinimum <= 0n) {
    throw new Error("El mínimo de ADA calculado no es válido. No se armó la transacción.");
  }
  const required = ledgerMinimum > MIN_LOCK_LOVELACE ? ledgerMinimum : MIN_LOCK_LOVELACE;
  if (lovelace < required) {
    throw new Error(
      `Este output necesita al menos ${required} lovelace. El ledger pide ${ledgerMinimum} por el tamaño del datum. El piso de la interfaz es ${MIN_LOCK_LOVELACE}.`,
    );
  }
}

export function parseParty(bech32: string): ParsedParty {
  let parsed: ReturnType<typeof deserializeAddress>;
  try {
    parsed = deserializeAddress(bech32.trim());
  } catch {
    throw new Error("La dirección no es una dirección Shelley válida.");
  }
  const stakeHash = parsed.stakeScriptCredentialHash || parsed.stakeCredentialHash;
  const stakeIsScript = Boolean(parsed.stakeScriptCredentialHash);
  if (parsed.pubKeyHash) {
    return {
      kind: "key",
      hash: parsed.pubKeyHash,
      stakeHash: stakeHash || undefined,
      stakeIsScript,
    };
  }
  if (parsed.scriptHash) {
    return {
      kind: "script",
      hash: parsed.scriptHash,
      stakeHash: stakeHash || undefined,
      stakeIsScript,
    };
  }
  throw new Error(
    "La dirección no tiene una credencial de pago Shelley. Las direcciones Byron no sirven.",
  );
}

export function partyToData(party: ParsedParty) {
  if (party.kind === "key") {
    return mPubKeyAddress(party.hash, party.stakeHash, party.stakeIsScript);
  }
  return mScriptAddress(party.hash, party.stakeHash, party.stakeIsScript);
}

export function partyToBech32(party: ParsedParty, networkId: 0 | 1): string {
  if (party.kind === "key") {
    return serializeAddressObj(
      pubKeyAddress(party.hash, party.stakeHash, party.stakeIsScript),
      networkId,
    );
  }
  return serializeAddressObj(
    scriptAddress(party.hash, party.stakeHash, party.stakeIsScript),
    networkId,
  );
}

export type EscrowTerms = {
  depositor: string;
  beneficiary: string;
  amount: bigint;
  deadline: number;
  rule: PaymentRule;
};

/**
 * Inline datum, constructor 0, in Mesh data (alternative/fields, raw integers
 * and hex byte strings). That is the form `output()` and `serializeData` encode.
 * Field order matches `EscrowDatum`.
 */
function ruleToData(rule: PaymentRule) {
  if (rule.kind === "approval") {
    return mConStr0([stringToHex(assertCondition(rule.detail))]);
  }
  if (!/^[0-9a-f]{64}$/.test(rule.codeHash)) {
    throw new Error("El hash del código de cobro tiene que ser blake2b-256 en hexadecimal.");
  }
  return mConStr1([rule.codeHash]);
}

export function escrowDatum(terms: EscrowTerms) {
  if (!Number.isSafeInteger(terms.deadline) || terms.deadline <= 0) {
    throw new Error("El vencimiento tiene que ser un instante POSIX en milisegundos.");
  }
  if (terms.amount <= 0n) {
    throw new Error("El importe bloqueado tiene que ser mayor que cero.");
  }
  return mConStr0([
    partyToData(parseParty(terms.depositor)),
    partyToData(parseParty(terms.beneficiary)),
    terms.amount,
    terms.deadline,
    ruleToData(terms.rule),
  ]);
}

export function releaseRedeemer() {
  return mConStr0([]);
}

export function claimRedeemer(code: string) {
  return mConStr1([stringToHex(assertCollectionCode(code))]);
}

export function refundRedeemer() {
  return mConStr2([]);
}

export type DecodedEscrow = EscrowTerms & {
  depositorParty: ParsedParty;
  beneficiaryParty: ParsedParty;
};

function nodeOf(value: unknown): MeshNode {
  if (typeof value !== "object" || value === null) {
    throw new Error("El datum del escrow no tiene la forma esperada.");
  }
  return value as MeshNode;
}

function asIndex(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isInteger(value)) return value;
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "string" && /^-?\d+$/.test(value)) return Number(value);
  return undefined;
}

function alternativeOf(value: unknown): number {
  const node = nodeOf(value);
  const index = asIndex(node.alternative) ?? asIndex(node.constructor);
  if (index === undefined) {
    throw new Error("El datum del escrow no es un constructor Plutus.");
  }
  return index;
}

function fieldsOf(value: unknown): unknown[] {
  const fields = nodeOf(value).fields;
  if (!Array.isArray(fields)) {
    throw new Error("El datum del escrow no tiene campos.");
  }
  return fields;
}

function readBytes(value: unknown): string {
  if (typeof value === "string") return value;
  const node = nodeOf(value);
  if (typeof node.bytes === "string") return node.bytes;
  throw new Error("Se esperaba un hash en el datum.");
}

function readInt(value: unknown): bigint {
  const direct = asIndex(value);
  if (typeof value === "bigint") return value;
  if (direct !== undefined && (typeof value === "number" || typeof value === "string")) {
    return BigInt(value);
  }
  const node = nodeOf(value);
  if (typeof node.int === "bigint") return node.int;
  if (typeof node.int === "number" || typeof node.int === "string") return BigInt(node.int);
  throw new Error("Se esperaba un entero en el datum.");
}

function partyFromData(value: unknown): ParsedParty {
  const fields = fieldsOf(value);
  const payment = fields[0];
  const stake = fields[1];
  const paymentAlt = alternativeOf(payment);
  const paymentFields = fieldsOf(payment);
  const hash = readBytes(paymentFields[0]);
  const kind: PartyKind = paymentAlt === 0 ? "key" : "script";
  const stakeAlt = alternativeOf(stake);
  if (stakeAlt === 1) {
    return { kind, hash, stakeIsScript: false };
  }
  const inline = fieldsOf(stake)[0];
  if (inline === undefined || alternativeOf(inline) !== 0) {
    throw new Error("CRONK solo admite direcciones con stake inline, no punteros.");
  }
  const credential = fieldsOf(inline)[0];
  const stakeIsScript = alternativeOf(credential) === 1;
  const stakeHash = readBytes(fieldsOf(credential)[0]);
  return { kind, hash, stakeHash, stakeIsScript };
}

export function decodeEscrowDatum(raw: unknown, networkId: 0 | 1): DecodedEscrow {
  if (alternativeOf(raw) !== 0) {
    throw new Error("El datum no es un EscrowDatum.");
  }
  const fields = fieldsOf(raw);
  if (fields.length !== 5) {
    throw new Error("El datum del escrow no tiene los cinco campos esperados.");
  }
  const depositorParty = partyFromData(fields[0]);
  const beneficiaryParty = partyFromData(fields[1]);
  const amount = readInt(fields[2]);
  const deadline = Number(readInt(fields[3]));
  const ruleIndex = alternativeOf(fields[4]);
  const ruleBytes = readBytes(fieldsOf(fields[4])[0]);
  const rule: PaymentRule =
    ruleIndex === 0
      ? { kind: "approval", detail: hexToString(ruleBytes) }
      : ruleIndex === 1
        ? { kind: "code", codeHash: ruleBytes }
        : (() => {
            throw new Error("La regla de pago del datum no es aprobación ni código.");
          })();
  return {
    depositor: partyToBech32(depositorParty, networkId),
    beneficiary: partyToBech32(beneficiaryParty, networkId),
    depositorParty,
    beneficiaryParty,
    amount,
    deadline,
    rule,
  };
}

/** Decode the inline datum CBOR carried by a script UTxO. */
export function decodeEscrowDatumCbor(cbor: string, networkId: 0 | 1): DecodedEscrow {
  return decodeEscrowDatum(deserializeDatum(cbor), networkId);
}
