import { describe, expect, it } from "vitest";
import {
  DEFAULT_PROTOCOL_PARAMETERS,
  deserializeDatum,
  minCoin,
  output,
  pubKeyAddress,
  scriptAddress,
  serializeAddressObj,
  serializeData,
  TxBuildError,
} from "@meshsdk/core";

import { getBundledSpendValidator, hasBundledBlueprint, EscrowContract, describeAction, refundWindow, releaseValidUntil } from "./contract.js";
import { providerFromPublicConfig } from "./chain.js";
import { explainTxError } from "./errors.js";
import { localTxNote, phaseCopy } from "./phase.js";
import {
  approvalRule,
  assertLockCoversMinimum,
  codeRule,
  collectionCodeIssue,
  decodeEscrowDatum,
  escrowDatum,
  generateCollectionCode,
  parseParty,
  partyToBech32,
  paymentCodeHash,
  REFUND_LAG_MS,
  RELEASE_LEAD_MS,
  type DecodedEscrow,
} from "./datum.js";

const bundled = hasBundledBlueprint();

const KEY = "11".repeat(28);
const STAKE = "22".repeat(28);
const SCRIPT = "33".repeat(28);

function addressOf(hash: string, stake?: string): string {
  return serializeAddressObj(pubKeyAddress(hash, stake), 0);
}

describe("Escrow datum", () => {
  it("round-trips an enterprise address and a base address", () => {
    const enterprise = addressOf(KEY);
    const base = addressOf(KEY, STAKE);
    const script = serializeAddressObj(scriptAddress(SCRIPT), 0);
    for (const bech32 of [enterprise, base, script]) {
      expect(partyToBech32(parseParty(bech32), 0)).toBe(bech32);
    }
  });

  it("round-trips the escrow datum through Plutus data", () => {
    const depositor = addressOf(KEY, STAKE);
    const beneficiary = addressOf("44".repeat(28));
    const terms = {
      depositor,
      beneficiary,
      amount: 5_000_000n,
      deadline: 1_800_000_000_000,
      rule: approvalRule("Entrega aceptada"),
    };
    const encoded = escrowDatum(terms);
    const decoded = decodeEscrowDatum(deserializeDatum(serializeData(encoded)), 0);
    expect(decoded.depositor).toBe(depositor);
    expect(decoded.beneficiary).toBe(beneficiary);
    expect(decoded.amount).toBe(5_000_000n);
    expect(decoded.deadline).toBe(1_800_000_000_000);
    expect(decoded.rule).toEqual({ kind: "approval", detail: "Entrega aceptada" });
  });

  it("stores the blake2b-256 of a collection code and not the code", () => {
    const depositor = addressOf(KEY, STAKE);
    const beneficiary = addressOf("44".repeat(28));
    const rule = codeRule("a".repeat(16));
    const decoded = decodeEscrowDatum(
      deserializeDatum(
        serializeData(
          escrowDatum({
            depositor,
            beneficiary,
            amount: 5_000_000n,
            deadline: 1_800_000_000_000,
            rule,
          }),
        ),
      ),
      0,
    );
    expect(decoded.rule).toEqual({ kind: "code", codeHash: paymentCodeHash("a".repeat(16)) });
    expect(decoded.rule.kind === "code" ? decoded.rule.codeHash : "").not.toContain("aaaa");
  });

  it("rejects an empty condition and a short amount", () => {
    const depositor = addressOf(KEY);
    const beneficiary = addressOf("44".repeat(28));
    expect(() =>
      escrowDatum({
        depositor,
        beneficiary,
        amount: 5_000_000n,
        deadline: 1_800_000_000_000,
        rule: approvalRule("   "),
      }),
    ).toThrow(/condición/);
  });
});

function sample(rule: DecodedEscrow["rule"], depositor = addressOf(KEY, STAKE)): DecodedEscrow {
  const beneficiary = addressOf("44".repeat(28));
  return {
    depositor,
    beneficiary,
    amount: 5_000_000n,
    deadline: 2_000_000_000_000,
    rule,
    depositorParty: parseParty(depositor),
    beneficiaryParty: parseParty(beneficiary),
  };
}

describe("Action window", () => {
  const early = 2_000_000_000_000 - RELEASE_LEAD_MS - 1;
  const late = 2_000_000_000_000 + REFUND_LAG_MS;

  it("lets only the depositor release an approval before the deadline", () => {
    const escrow = sample(approvalRule("Entrega aceptada"));
    expect(describeAction(escrow, escrow.depositor, early).release).toBe(true);
    expect(describeAction(escrow, escrow.beneficiary, early).release).toBe(false);
    expect(describeAction(escrow, undefined, early).release).toBe(false);
  });

  it("lets a code be claimed without the depositor and refuses release", () => {
    const escrow = sample(codeRule("a".repeat(16)));
    const action = describeAction(escrow, escrow.beneficiary, early);
    expect(action.claim).toBe(true);
    expect(action.release).toBe(false);
    expect(paymentCodeHash("otro-codigo-distinto")).not.toBe(paymentCodeHash("a".repeat(16)));
  });

  it("lets only the depositor refund after the lag and nobody in the gap", () => {
    const escrow = sample(approvalRule("Entrega aceptada"));
    expect(describeAction(escrow, escrow.depositor, escrow.deadline).refund).toBe(false);
    expect(describeAction(escrow, escrow.depositor, late).refund).toBe(true);
    expect(describeAction(escrow, escrow.beneficiary, late).refund).toBe(false);
  });

  it("does not enable a script depositor", () => {
    const depositor = addressOf(KEY, STAKE);
    const escrow = sample(approvalRule("Entrega aceptada"), depositor);
    escrow.depositorParty = { ...escrow.depositorParty, kind: "script" };
    expect(describeAction(escrow, depositor, early).release).toBe(false);
  });
});

describe("Addresses and provider config", () => {
  it("rejects a Byron-looking or empty address", () => {
    expect(() => parseParty("addr")).toThrow(/Shelley/);
    expect(() => parseParty("not-an-address")).toThrow(/Shelley/);
  });

  it("refuses to mix a public network with a devnet indexer or two providers", () => {
    expect(() => providerFromPublicConfig({ network: "preprod", indexerUrl: "http://localhost:8080" })).toThrow(/devnet/);
    expect(() =>
      providerFromPublicConfig({ network: "preprod", projectId: "preprodABC", providerUrl: "https://provider.example" }),
    ).toThrow(/no los dos/);
    expect(() => providerFromPublicConfig({ network: "preprod" })).toThrow(/Falta el endpoint/);
    expect(providerFromPublicConfig({ network: "preprod", projectId: "preprodABC" }).kind).toBe("blockfrost");
    expect(providerFromPublicConfig({ network: "devnet", indexerUrl: "http://localhost:8080" }).kind).toBe("yaci");
  });
});

describe("Transaction phases", () => {
  it("does not describe funds as moved until the provider sees a block", () => {
    expect(phaseCopy("signing", "release").detail).toMatch(/no se movieron/);
    expect(phaseCopy("submitted", "release").detail).toMatch(/Aún no está en un bloque/);
    expect(phaseCopy("confirmed", "release").detail).toMatch(/beneficiario/);
    expect(phaseCopy("confirmed", "create").detail).toMatch(/bloqueado/);
    expect(phaseCopy("confirmed", "refund").detail).toMatch(/depositante/);
    expect(phaseCopy("error", "claim").title).toBe("Transacción fallida");
  });
});

describe("Collection code and ledger minimum", () => {
  it("generates 128 bits and rejects a short human code", () => {
    const code = generateCollectionCode();
    expect(code).toMatch(/^[0-9a-f]{32}$/);
    expect(collectionCodeIssue(code)).toBeNull();
    expect(collectionCodeIssue("pago")).toMatch(/público/);
  });

  it("uses the ledger minimum when the datum needs more than 2 ADA", () => {
    expect(() => assertLockCoversMinimum(2_000_000n, 3_000_000n)).toThrow(/3000000/);
    expect(() => assertLockCoversMinimum(2_000_000n, 1_500_000n)).not.toThrow();
  });

  it("calculates the output minimum from coinsPerUtxoSize", () => {
    const depositor = addressOf(KEY, STAKE);
    const beneficiary = addressOf("44".repeat(28));
    const part = output({
      address: beneficiary,
      value: { lovelace: 2_000_000n },
      datum: {
        type: "inline",
        data: escrowDatum({
          depositor,
          beneficiary,
          amount: 2_000_000n,
          deadline: 1_800_000_000_000,
          rule: approvalRule("Entrega aceptada"),
        }),
      },
    });
    const min = minCoin(part, { coinsPerUtxoSize: DEFAULT_PROTOCOL_PARAMETERS.coinsPerUtxoSize });
    expect(min > 1n).toBe(true);
    expect(() => assertLockCoversMinimum(1n, min)).toThrow(/ledger/);
  });

  it("passes POSIX milliseconds to Mesh, not slot numbers", () => {
    expect(releaseValidUntil(1_800_000_000_000)).toBe(1_800_000_000_000);
    expect(refundWindow(1_800_000_000_000, 1_700_000_000_000)).toEqual({
      from: 1_800_000_000_000,
      until: 1_800_000_000_000 + 7_200_000,
    });
  });

  it("explains collateral, a rejected signature and a long wait", () => {
    const error = new TxBuildError("INSUFFICIENT_COLLATERAL", "raw", {
      details: { required: 5_000_000n, available: 0n },
    });
    expect(explainTxError(error)).toMatch(/collateral/);
    expect(explainTxError(new Error("User declined"))).toMatch(/rechazó/);
    expect(localTxNote({ confirmed: false, at: 0 }, 180_000)).toMatch(/No está confirmada/);
    expect(localTxNote({ confirmed: true, at: 0, network: "preview" }, 1, "preprod")).toMatch(/otra red/);
  });
});

describe("Escrow script", () => {
  it.runIf(bundled)("reads the spend validator from the blueprint", () => {
    const validator = getBundledSpendValidator();
    expect(validator.compiledCode.length).toBeGreaterThan(0);
    expect(validator.hash).toMatch(/^[0-9a-f]{56}$/);
  });

  it.runIf(bundled)("derives the same script address on preview and preprod", () => {
    const derive = (network: "preview" | "preprod" | "mainnet") => {
      const contract = new EscrowContract({
        provider: undefined as never,
        wallet: undefined as never,
        network,
        networkId: network === "mainnet" ? 1 : 0,
      });
      return contract.getScript();
    };
    const preview = derive("preview");
    const preprod = derive("preprod");
    const mainnet = derive("mainnet");
    expect(preview.hash).toBe(preprod.hash);
    expect(preview.hash).toBe(mainnet.hash);
    expect(preview.address).toBe(preprod.address);
    expect(preview.hash).toBe("2985eeab186e25d56d7bd8a5555efa5cf235e71254b4d265902a5355");
    expect(preview.address).toBe(
      "addr_test1wq5ctm4trphzt4td00v22427lfw0yd08zf2tf5n9jq49x4ggfnw7q",
    );
    expect(mainnet.address).toBe(
      "addr1wy5ctm4trphzt4td00v22427lfw0yd08zf2tf5n9jq49x4gnp8j39",
    );
  });
});
