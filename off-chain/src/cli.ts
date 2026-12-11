import { networkIdOf } from "./chain.js";
import {
  EscrowContract,
  getBundledSpendValidator,
  hasBundledBlueprint,
} from "./contract.js";
import { approvalRule, codeRule } from "./datum.js";
import { createEscrowContractFromEnv, loadEnv, topupOnDevnet } from "./node.js";

function printStatus(): void {
  if (!hasBundledBlueprint()) {
    console.log("No hay blueprint empaquetado.");
    console.log("Compila on-chain primero:  just -f ../on-chain/Justfile build");
    return;
  }
  const { compiledCode, hash } = getBundledSpendValidator();
  console.log("Validador escrow empaquetado:");
  console.log(`  hash: ${hash ?? "(el blueprint no trae hash)"}`);
  console.log(`  código: ${compiledCode.length} caracteres hex`);
  console.log("");
  const env = loadEnv();
  if (env.ok) {
    console.log(`Red configurada: ${env.env.network}`);
    console.log("Comandos:");
    console.log("  npx tsx src/cli.ts address");
    console.log("  npx tsx src/cli.ts create approval <beneficiario> <lovelace> <deadline-ms> <detalle>");
    console.log("  npx tsx src/cli.ts create code <beneficiario> <lovelace> <deadline-ms> <código>");
    console.log("  npx tsx src/cli.ts list");
    console.log("  npx tsx src/cli.ts release <txHash> <outputIndex>");
    console.log("  npx tsx src/cli.ts claim <txHash> <outputIndex> <código>");
    console.log("  npx tsx src/cli.ts refund <txHash> <outputIndex>");
  } else {
    console.log("Para enviar transacciones configura (ver .env.example):");
    for (const key of env.missing) console.log(`  - ${key}`);
    console.log("La dirección del script se puede imprimir igual con: npx tsx src/cli.ts address");
  }
}

function requireEnv() {
  if (!hasBundledBlueprint()) {
    throw new Error("No hay blueprint. Compila on-chain: just -f ../on-chain/Justfile build");
  }
  const env = loadEnv();
  if (!env.ok) {
    throw new Error(`Falta configuración: ${env.missing.join(", ")}. Mira .env.example.`);
  }
  return env.env;
}

async function printAddresses(): Promise<void> {
  if (!hasBundledBlueprint()) {
    throw new Error("No hay blueprint. Compila on-chain primero.");
  }
  const { compiledCode, hash } = getBundledSpendValidator();
  console.log(`script hash: ${hash}`);
  for (const network of ["preprod", "preview", "mainnet"] as const) {
    const contract = new EscrowContract({
      provider: undefined as never,
      wallet: undefined as never,
      network,
      networkId: networkIdOf(network),
    });
    const script = contract.getScript();
    if (hash !== undefined && script.hash !== hash) {
      throw new Error("El hash derivado no coincide con el blueprint.");
    }
    if (script.code !== compiledCode) {
      throw new Error("El código derivado no coincide con el blueprint.");
    }
    console.log(`${network}: ${script.address}`);
  }
}

async function create(
  kind: string,
  beneficiary: string,
  lovelace: string,
  deadline: string,
  text: string,
): Promise<void> {
  const env = requireEnv();
  const { contract, wallet, provider } = await createEscrowContractFromEnv({ env });
  const address = await wallet.getChangeAddress();
  if (await topupOnDevnet(provider, address, "10000")) {
    console.log(`Fondeada ${address.slice(0, 24)}… desde el faucet del devnet.`);
  }
  const rule =
    kind === "code" ? codeRule(text) : kind === "approval" ? approvalRule(text) : undefined;
  if (!rule) throw new Error("el tipo de pago es approval o code");
  const built = await contract.createEscrow({
    beneficiary,
    lovelace: BigInt(lovelace),
    deadline: Number(deadline),
    rule,
  });
  await built.sign();
  await built.submit();
  console.log(`Transacción enviada, todavía sin confirmar: ${built.txHash}`);
  await contract.confirm(built.txHash);
  console.log(`Confirmada. ADA bloqueada en el script.`);
  console.log(`  tx: ${built.txHash}`);
}

async function findEscrow(contract: EscrowContract, txHash: string, index: number) {
  const all = await contract.list();
  const found = all.find((item) => item.txHash === txHash && item.outputIndex === index);
  if (!found) {
    throw new Error(
      `No hay un UTxO de escrow en ${txHash}#${index}. Puede estar gastado o sin confirmar.`,
    );
  }
  return found;
}

async function spend(action: "release" | "refund", txHash: string, indexRaw: string): Promise<void> {
  const env = requireEnv();
  const { contract } = await createEscrowContractFromEnv({ env });
  const escrow = await findEscrow(contract, txHash, Number(indexRaw));
  const built = action === "release" ? await contract.release(escrow) : await contract.refund(escrow);
  await built.sign();
  await built.submit();
  console.log(`Transacción enviada, todavía sin confirmar: ${built.txHash}`);
  await contract.confirm(built.txHash);
  console.log(action === "release" ? "Liberación confirmada." : "Reembolso confirmado.");
  console.log(`  tx: ${built.txHash}`);
}

async function list(): Promise<void> {
  const env = requireEnv();
  const { contract } = await createEscrowContractFromEnv({ env });
  const rows = await contract.list();
  if (rows.length === 0) {
    console.log("No hay escrows en la dirección del script.");
    return;
  }
  for (const row of rows) {
    console.log(`${row.txHash}#${row.outputIndex}`);
    console.log(`  ${row.amount} lovelace  vence ${new Date(row.deadline).toISOString()}`);
    console.log(`  de ${row.depositor}`);
    console.log(`  a ${row.beneficiary}`);
    console.log(
      `  ${row.rule.kind === "approval" ? `aprobación: ${row.rule.detail}` : `código hash: ${row.rule.codeHash}`}`,
    );
  }
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);
  switch (command) {
    case undefined:
    case "status":
      printStatus();
      break;
    case "address":
      await printAddresses();
      break;
    case "create":
      if (args.length < 5) {
        throw new Error("uso: create <approval|code> <beneficiario> <lovelace> <deadline-ms> <texto>");
      }
      await create(args[0]!, args[1]!, args[2]!, args[3]!, args.slice(4).join(" "));
      break;
    case "list":
      await list();
      break;
    case "release":
      if (args.length < 2) throw new Error("uso: release <txHash> <outputIndex>");
      await spend("release", args[0]!, args[1]!);
      break;
    case "claim":
      if (args.length < 3) throw new Error("uso: claim <txHash> <outputIndex> <código>");
      {
        const env = requireEnv();
        const { contract } = await createEscrowContractFromEnv({ env });
        const escrow = await findEscrow(contract, args[0]!, Number(args[1]));
        const built = await contract.claim(escrow, args.slice(2).join(" "));
        await built.sign();
        await built.submit();
        console.log(`Transacción enviada, todavía sin confirmar: ${built.txHash}`);
        await contract.confirm(built.txHash);
        console.log("Cobro confirmado.");
      }
      break;
    case "refund":
      if (args.length < 2) throw new Error("uso: refund <txHash> <outputIndex>");
      await spend("refund", args[0]!, args[1]!);
      break;
    default:
      throw new Error(`Comando desconocido "${command}". Usa status, address, create, list, release, claim o refund.`);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
