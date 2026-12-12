import {
  PREPROD_FAUCET_RETURN_ADDRESS,
  describeAction,
  localTxNote,
  type EscrowUtxo,
} from "cronk-off-chain";
import { formatWhen, lovelaceToAda } from "./config";
import type { LocalTx } from "./history";

type Row = { text: string; size?: number; bold?: boolean };

const PAGE_W = 595;
const PAGE_H = 842;

const WINANSI: Record<string, number> = {
  "¡": 0xa1,
  "¢": 0xa2,
  "£": 0xa3,
  "¥": 0xa5,
  "§": 0xa7,
  "¨": 0xa8,
  "©": 0xa9,
  "ª": 0xaa,
  "«": 0xab,
  "¬": 0xac,
  "®": 0xae,
  "¯": 0xaf,
  "°": 0xb0,
  "±": 0xb1,
  "²": 0xb2,
  "³": 0xb3,
  "´": 0xb4,
  "µ": 0xb5,
  "·": 0xb7,
  "¸": 0xb8,
  "¹": 0xb9,
  "º": 0xba,
  "»": 0xbb,
  "¿": 0xbf,
  À: 0xc0,
  Á: 0xc1,
  Â: 0xc2,
  Ã: 0xc3,
  Ä: 0xc4,
  Å: 0xc5,
  Æ: 0xc6,
  Ç: 0xc7,
  È: 0xc8,
  É: 0xc9,
  Ê: 0xca,
  Ë: 0xcb,
  Ì: 0xcc,
  Í: 0xcd,
  Î: 0xce,
  Ï: 0xcf,
  Ñ: 0xd1,
  Ò: 0xd2,
  Ó: 0xd3,
  Ô: 0xd4,
  Õ: 0xd5,
  Ö: 0xd6,
  Ø: 0xd8,
  Ù: 0xd9,
  Ú: 0xda,
  Û: 0xdb,
  Ü: 0xdc,
  Ý: 0xdd,
  ß: 0xdf,
  à: 0xe0,
  á: 0xe1,
  â: 0xe2,
  ã: 0xe3,
  ä: 0xe4,
  å: 0xe5,
  æ: 0xe6,
  ç: 0xe7,
  è: 0xe8,
  é: 0xe9,
  ê: 0xea,
  ë: 0xeb,
  ì: 0xec,
  í: 0xed,
  î: 0xee,
  ï: 0xef,
  ñ: 0xf1,
  ò: 0xf2,
  ó: 0xf3,
  ô: 0xf4,
  õ: 0xf5,
  ö: 0xf6,
  ø: 0xf8,
  ù: 0xf9,
  ú: 0xfa,
  û: 0xfb,
  ü: 0xfc,
  ý: 0xfd,
  ÿ: 0xff,
  "–": 0x96,
  "—": 0x97,
  "‘": 0x91,
  "’": 0x92,
  "“": 0x93,
  "”": 0x94,
  "•": 0x95,
  "…": 0x85,
};

function pdfEscape(text: string): string {
  let out = "";
  for (const ch of text) {
    const code = WINANSI[ch] ?? (ch.charCodeAt(0) < 128 ? ch.charCodeAt(0) : 0x3f);
    if (code === 0x28 || code === 0x29 || code === 0x5c) out += `\\${String.fromCharCode(code)}`;
    else if (code < 32 || code > 126) out += `\\${code.toString(8).padStart(3, "0")}`;
    else out += String.fromCharCode(code);
  }
  return out;
}

function wrap(text: string, width: number): string[] {
  const source = text.replace(/\s+/g, " ").trim();
  if (source.length === 0) return [""];
  const lines: string[] = [];
  let rest = source;
  while (rest.length > width) {
    let cut = rest.lastIndexOf(" ", width);
    if (cut < 12) cut = width;
    lines.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  lines.push(rest);
  return lines;
}

function paint(rows: Row[]): string[] {
  const pages: string[][] = [[]];
  let y = 760;
  const pushPage = () => {
    pages.push([]);
    y = 760;
  };
  for (const row of rows) {
    const size = row.size ?? 10;
    const leading = size + 5;
    const width = size >= 16 ? 48 : size >= 13 ? 62 : 88;
    for (const line of wrap(row.text, width)) {
      if (y < 56) pushPage();
      const font = row.bold ? "F2" : "F1";
      pages[pages.length - 1]!.push(
        `BT /${font} ${size} Tf 48 ${y.toFixed(1)} Td (${pdfEscape(line)}) Tj ET`,
      );
      y -= leading;
    }
    y -= 2;
  }
  return pages.map((ops, index) => {
    const header = [
      "0.6 w",
      "0.35 0.45 0.75 RG",
      "48 786 m 547 786 l S",
      "0 0 0 rg",
      "BT /F2 9 Tf 48 802 Td (CRONK  ·  Back-office  ·  Cardano Preprod) Tj ET",
      `BT /F1 8 Tf 48 32 Td (${pdfEscape(`Página ${index + 1} de ${pages.length}. Documento local. No reemplaza un bloque de la red.`)}) Tj ET`,
    ];
    return [...header, ...ops].join("\n");
  });
}

function savePdf(pages: string[], filename: string): void {
  const objects: string[] = [];
  const add = (body: string) => {
    objects.push(body);
    return objects.length;
  };
  const contentIds = pages.map((_, index) => 5 + index * 2);
  const pageIds = pages.map((_, index) => 6 + index * 2);
  const kids = pageIds.map((id) => `${id} 0 R`).join(" ");
  add("<< /Type /Catalog /Pages 2 0 R >>");
  add(`<< /Type /Pages /Count ${pages.length} /Kids [${kids}] >>`);
  add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  pages.forEach((content, index) => {
    add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    add(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentIds[index]} 0 R >>`,
    );
  });
  const chunks = ["%PDF-1.4\n"];
  let cursor = chunks[0]!.length;
  const offsets: number[] = [];
  objects.forEach((source, index) => {
    offsets[index + 1] = cursor;
    const record = `${index + 1} 0 obj\n${source}\nendobj\n`;
    chunks.push(record);
    cursor += record.length;
  });
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let id = 1; id <= objects.length; id += 1) {
    xref += `${String(offsets[id]).padStart(10, "0")} 00000 n \n`;
  }
  xref += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${cursor}\n%%EOF`;
  chunks.push(xref);
  const raw = chunks.join("");
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  const blob = new Blob([bytes], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function ruleLabel(escrow: EscrowUtxo): string {
  return escrow.rule.kind === "code" ? "Código de cobro" : "Aprobación del pagador";
}

function ruleValue(escrow: EscrowUtxo): string {
  return escrow.rule.kind === "code" ? `Hash blake2b-256 ${escrow.rule.codeHash}` : escrow.rule.detail;
}

function actionName(kind: LocalTx["kind"]): string {
  if (kind === "create") return "Alta";
  if (kind === "release") return "Liberación";
  if (kind === "claim") return "Cobro con código";
  return "Reembolso";
}

function letterhead(title: string): Row[] {
  return [
    { text: title, size: 18, bold: true },
    { text: `Generado ${formatWhen(Date.now())} en este navegador.`, size: 10 },
    { text: "Red fija: Cardano Pre-production (Preprod). Identificador CIP-30: 0.", size: 10 },
    { text: " ", size: 8 },
  ];
}

export function downloadEscrowPdf(input: {
  escrow: EscrowUtxo;
  scriptAddress?: string;
  scriptHash?: string;
  walletAddress?: string;
}): void {
  const { escrow } = input;
  const action = describeAction(escrow, input.walletAddress);
  const rows: Row[] = [
    ...letterhead("Expediente de escrow"),
    { text: "Identificador", size: 11, bold: true },
    { text: `${escrow.txHash}#${escrow.outputIndex}` },
    { text: "Importe", size: 11, bold: true },
    { text: `${lovelaceToAda(escrow.amount)} ADA (${escrow.amount.toString()} lovelace)` },
    { text: "Depositante", size: 11, bold: true },
    { text: escrow.depositor },
    { text: "Beneficiario", size: 11, bold: true },
    { text: escrow.beneficiary },
    { text: "Vencimiento", size: 11, bold: true },
    { text: formatWhen(escrow.deadline) },
    { text: "Regla", size: 11, bold: true },
    { text: ruleLabel(escrow) },
    { text: escrow.rule.kind === "code" ? "Hash en el datum" : "Detalle", size: 11, bold: true },
    { text: ruleValue(escrow) },
    ...(escrow.rule.kind === "code"
      ? [{ text: "El código en claro no está en este archivo. Quien lo presente para cobrar lo publica en la transacción." }]
      : []),
    { text: "Lectura de la operación", size: 11, bold: true },
    { text: action.note },
    { text: "Estado del UTxO en esta consulta", size: 11, bold: true },
    {
      text: "El proveedor veía este UTxO en el contrato al armar el archivo. El bloqueo ya estaba en un bloque. El contrato todavía no lo había gastado.",
    },
    { text: "Contrato", size: 11, bold: true },
    { text: input.scriptAddress ?? "Sin dirección empaquetada" },
    { text: input.scriptHash ? `Hash ${input.scriptHash}` : "Sin hash empaquetado" },
    { text: "Wallet de esta sesión", size: 11, bold: true },
    { text: input.walletAddress ?? "Sin wallet conectada" },
    { text: "Devolver test ADA al faucet", size: 11, bold: true },
    { text: PREPROD_FAUCET_RETURN_ADDRESS },
    { text: "Esa dirección es el faucet de Preprod. No es el contrato ni la wallet del operador." },
    { text: "Alcance", size: 11, bold: true },
    {
      text: "El expediente copia el datum que devolvió el proveedor y la regla que ya usa la interfaz. Descargarlo no mueve ADA y no confirma un bloque nuevo.",
    },
  ];
  savePdf(paint(rows), `cronk-expediente-${escrow.txHash.slice(0, 8)}-${escrow.outputIndex}.pdf`);
}

export function downloadLedgerPdf(input: {
  escrows: EscrowUtxo[];
  history: LocalTx[];
  scriptAddress?: string;
  scriptHash?: string;
  pending: number | null;
  locked: bigint | null;
}): void {
  const rows: Row[] = [
    ...letterhead("Libro de operaciones"),
    { text: "Resumen", size: 14, bold: true },
    { text: `Pagos abiertos en el contrato: ${input.pending === null ? "sin consulta" : String(input.pending)}` },
    {
      text: `ADA bloqueados: ${input.locked === null ? "sin consulta" : lovelaceToAda(input.locked)}`,
    },
    { text: `Movimientos guardados en este navegador: ${input.history.length}` },
    { text: "Contrato", size: 11, bold: true },
    { text: input.scriptAddress ?? "Sin dirección empaquetada" },
    { text: input.scriptHash ? `Hash ${input.scriptHash}` : "Sin hash empaquetado" },
    { text: "Pagos abiertos", size: 14, bold: true },
  ];
  if (input.escrows.length === 0) {
    rows.push({ text: "No hay UTxO de escrow en la consulta actual." });
  }
  input.escrows.forEach((escrow, index) => {
    rows.push({ text: `${index + 1}. ${lovelaceToAda(escrow.amount)} ADA · ${ruleLabel(escrow)}`, bold: true });
    rows.push({ text: `${escrow.txHash}#${escrow.outputIndex}` });
    rows.push({ text: `Beneficiario ${escrow.beneficiary}` });
    rows.push({ text: `Depositante ${escrow.depositor}` });
    rows.push({ text: `Vence ${formatWhen(escrow.deadline)}` });
  });
  rows.push({ text: "Historial de este navegador", size: 14, bold: true });
  if (input.history.length === 0) {
    rows.push({ text: "Todavía no hay transacciones locales." });
  }
  input.history.forEach((item, index) => {
    const note = localTxNote(item, Date.now(), "preprod");
    rows.push({
      text: `${index + 1}. ${actionName(item.kind)} · ${item.confirmed ? "Confirmada en un bloque" : "Sin confirmación local"}`,
      bold: true,
    });
    rows.push({ text: item.txHash });
    rows.push({ text: formatWhen(item.at) });
    if (item.amount) rows.push({ text: `${lovelaceToAda(BigInt(item.amount))} ADA` });
    if (item.beneficiary) rows.push({ text: `Beneficiario ${item.beneficiary}` });
    if (note) rows.push({ text: note });
  });
  rows.push({ text: "Devolver test ADA al faucet", size: 11, bold: true });
  rows.push({ text: PREPROD_FAUCET_RETURN_ADDRESS });
  rows.push({ text: "Esa dirección es el faucet de Preprod. No es el contrato ni la wallet del operador." });
  savePdf(paint(rows), "cronk-libro-preprod.pdf");
}
