export type LocalTx = {
  kind: "create" | "release" | "claim" | "refund";
  txHash: string;
  confirmed: boolean;
  at: number;
  escrowTx?: string;
  escrowIndex?: number;
  amount?: string;
  beneficiary?: string;
  network?: string;
};

const KEY = "cronk.txs.v1";

export function readHistory(): LocalTx[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as LocalTx[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function remember(tx: LocalTx): LocalTx[] {
  const next = [tx, ...readHistory().filter((item) => item.txHash !== tx.txHash)].slice(0, 40);
  localStorage.setItem(KEY, JSON.stringify(next));
  return next;
}

export function markConfirmed(txHash: string): LocalTx[] {
  const next = readHistory().map((item) =>
    item.txHash === txHash ? { ...item, confirmed: true } : item,
  );
  localStorage.setItem(KEY, JSON.stringify(next));
  return next;
}
