import { existsSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import { MeshWallet, YaciProvider } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { resolveNetwork } from "./chain.js";
import { EscrowContract, hasBundledBlueprint } from "./contract.js";
import { approvalRule } from "./datum.js";

for (const path of ["../.env", ".env.local", ".env"]) {
  if (existsSync(path)) loadDotenv({ path, override: false });
}

const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();
const canRun = indexerUrl !== "" && hasBundledBlueprint();
const requireDevnet = (process.env.CARDANO_INIT_REQUIRE_DEVNET ?? "").trim() !== "";

if (requireDevnet && indexerUrl !== "" && !hasBundledBlueprint()) {
  describe("Escrow round-trip on a Yaci devnet", () => {
    it("must run under CARDANO_INIT_REQUIRE_DEVNET (devnet is live)", () => {
      throw new Error(
        "Devnet is live but no bundled blueprint — build the on-chain component first.",
      );
    });
  });
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function poll<T>(
  fn: () => Promise<T>,
  ok: (v: T) => boolean,
  tries = 60,
  ms = 1000,
): Promise<T> {
  let last!: T;
  for (let i = 0; i < tries; i++) {
    last = await fn();
    if (ok(last)) return last;
    await wait(ms);
  }
  throw new Error("timed out waiting for the devnet to reach the expected state");
}

async function confirmed(contract: EscrowContract, txHash: string): Promise<void> {
  await contract.confirm(txHash);
}

(canRun ? describe : describe.skip)("Escrow round-trip on a Yaci devnet", () => {
  it("locks ADA, releases it to the beneficiary, then refunds a second escrow", async () => {
    const provider = new YaciProvider(indexerUrl, adminUrl);
    const brewed = MeshWallet.brew();
    const words = Array.isArray(brewed) ? brewed : String(brewed).split(" ");
    const beneficiaryWords = MeshWallet.brew();
    const beneficiaryMnemonic = Array.isArray(beneficiaryWords)
      ? beneficiaryWords
      : String(beneficiaryWords).split(" ");

    const wallet = new MeshWallet({
      networkId: 0,
      fetcher: provider,
      submitter: provider,
      key: { type: "mnemonic", words },
    });
    const beneficiary = new MeshWallet({
      networkId: 0,
      fetcher: provider,
      submitter: provider,
      key: { type: "mnemonic", words: beneficiaryMnemonic },
    });
    await wallet.init();
    await beneficiary.init();
    const address = await wallet.getChangeAddress();
    const beneficiaryAddress = await beneficiary.getChangeAddress();

    await provider.addressTopup(address, "10");
    await provider.addressTopup(address, "10000");
    await poll(
      () => provider.fetchAddressUTxOs(address),
      (utxos) => utxos.length >= 2,
    );

    const network = await resolveNetwork("devnet", provider);
    const contract = new EscrowContract({ provider, network, networkId: 0, wallet });
    const deadline = Date.now() + 20_000;

    const create = await contract.createEscrow({
      beneficiary: beneficiaryAddress,
      lovelace: 5_000_000n,
      deadline,
      rule: approvalRule("Integración devnet"),
    });
    await create.sign();
    await create.submit();
    await confirmed(contract, create.txHash);

    const locked = (await contract.list()).find((row) => row.txHash === create.txHash);
    expect(locked, "the create tx should leave an escrow UTxO").toBeDefined();
    expect(locked!.amount).toBe(5_000_000n);

    const release = await contract.release(locked!);
    await release.sign();
    await release.submit();
    await confirmed(contract, release.txHash);
    expect(release.txHash).toMatch(/^[0-9a-f]{64}$/);

    const refundDeadline = Date.now() + 20_000;
    const second = await contract.createEscrow({
      beneficiary: beneficiaryAddress,
      lovelace: 5_000_000n,
      deadline: refundDeadline,
      rule: approvalRule("Reembolso devnet"),
    });
    await second.sign();
    await second.submit();
    await confirmed(contract, second.txHash);
    const refundable = (await contract.list()).find((row) => row.txHash === second.txHash);
    expect(refundable).toBeDefined();

    const waitMs = refundDeadline + 130_000 - Date.now();
    if (waitMs > 0) await wait(waitMs);
    const refund = await contract.refund(refundable!);
    await refund.sign();
    await refund.submit();
    await confirmed(contract, refund.txHash);
    expect(refund.txHash).toMatch(/^[0-9a-f]{64}$/);
  }, 240_000);
});
