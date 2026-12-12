import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BrowserWallet, type TxWallet } from "@meshsdk/core";
import {
  EscrowContract,
  MAX_CONDITION_BYTES,
  MIN_CODE_BYTES,
  MIN_LOCK_LOVELACE,
  approvalRule,
  codeRule,
  collectionCodeIssue,
  assertPreprodProvider,
  classifyFailure,
  createProvider,
  describeAction,
  explainTxError,
  generateCollectionCode,
  listEscrows,
  localTxNote,
  lookupEscrow,
  parseParty,
  phaseCopy,
  PREPROD_FAUCET_RETURN_ADDRESS,
  providerSeesTransaction,
  recoveryCopy,
  resolveNetwork,
  utf8Size,
  type RecoveryState,
  type EscrowUtxo,
  type PaymentRule,
} from "cronk-off-chain";
import {
  adaToLovelace,
  formatWhen,
  loadChainSetup,
  lovelaceToAda,
  shortAddress,
  type ChainSetup,
} from "./config";
import { markConfirmed, readHistory, remember, type LocalTx } from "./history";
import { downloadEscrowPdf, downloadLedgerPdf } from "./pdf";

type Phase =
  | { kind: "idle" }
  | {
      kind: "building" | "signing" | "confirmed";
      txHash?: string;
      action: LocalTx["kind"];
      escrowKey?: string;
    }
  | {
      kind: "submitted";
      txHash?: string;
      action: LocalTx["kind"];
      escrowKey?: string;
      message?: string;
    }
  | { kind: "error"; message: string; action?: LocalTx["kind"]; escrowKey?: string; recovery: RecoveryState };

type ChainProof =
  | { status: "checking" }
  | { status: "preprod" }
  | { status: "rejected"; message: string };

type WalletView = {
  name: string;
  address: string;
  balance: bigint;
  networkId: number;
  api: BrowserWallet;
};

type CreateInput = {
  beneficiary: string;
  lovelace: bigint;
  deadline: number;
  rule: PaymentRule;
};

const setup: ChainSetup = loadChainSetup();
const NAV = [
  {
    id: "dashboard",
    label: "Dashboard",
    short: "Inicio",
    icon: "home",
    group: "Custodia",
    hint: "ADA bloqueado, acuerdos activos y operaciones recientes.",
  },
  {
    id: "crear",
    label: "Crear acuerdo",
    short: "Crear",
    icon: "plus",
    group: "Custodia",
    hint: "Participantes, condiciones, revisión y firma.",
  },
  {
    id: "acuerdos",
    label: "Mis acuerdos",
    short: "Acuerdos",
    icon: "list",
    group: "Custodia",
    hint: "Acuerdos que siguen en el contrato y su estado.",
  },
  {
    id: "libro",
    label: "Libro de operaciones",
    short: "Libro",
    icon: "book",
    group: "Registro",
    hint: "Buscar y filtrar las transacciones de este navegador.",
  },
  {
    id: "expediente",
    label: "Expedientes",
    short: "Expediente",
    icon: "file",
    group: "Registro",
    hint: "Detalle de un acuerdo y las acciones que el contrato permite.",
  },
  {
    id: "red",
    label: "Red y wallet",
    short: "Red",
    icon: "wallet",
    group: "Cuenta",
    hint: "Conexión, proveedor, Preprod y dirección del contrato.",
  },
] as const;

type View = (typeof NAV)[number]["id"];

function asWallet(wallet: BrowserWallet): TxWallet {
  return {
    getChangeAddress: () => wallet.getChangeAddress(),
    getUtxos: () => wallet.getUtxos(),
    getNetworkId: () => wallet.getNetworkId(),
    signTx: (tx: string, partialSign?: boolean) => wallet.signTx(tx, partialSign),
    submitTx: (tx) => wallet.submitTx(tx),
  };
}

function escrowKeyOf(extra: Partial<LocalTx>): string | undefined {
  if (!extra.escrowTx || extra.escrowIndex === undefined) return undefined;
  return `${extra.escrowTx}#${extra.escrowIndex}`;
}

export function App() {
  const [view, setView] = useState<View>("dashboard");
  const [navOpen, setNavOpen] = useState(false);
  const [narrow, setNarrow] = useState(false);
  const [installed, setInstalled] = useState<{ name: string; icon: string }[]>([]);
  const [session, setSession] = useState<WalletView | null>(null);
  const [escrows, setEscrows] = useState<EscrowUtxo[]>([]);
  const [selected, setSelected] = useState<EscrowUtxo | null>(null);
  const [history, setHistory] = useState<LocalTx[]>(() => readHistory());
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [busy, setBusy] = useState(false);
  const [listing, setListing] = useState(false);
  const [listError, setListError] = useState<string | null>(
    setup.ok ? null : "Sin proveedor configurado no se consultó la dirección del contrato.",
  );
  const [chainProof, setChainProof] = useState<ChainProof>(
    setup.ok ? { status: "checking" } : { status: "rejected", message: setup.message },
  );
  const [chainNote, setChainNote] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const selectedRef = useRef<EscrowUtxo | null>(null);
  selectedRef.current = selected;

  const networkMatches = session !== null && session.networkId === setup.networkId && session.address.startsWith("addr_test");
  const chainReady = chainProof.status === "preprod";
  const canTransact = setup.ok && chainReady && networkMatches && !busy;
  const busyRef = useRef(false);

  const refreshInstalled = useCallback(() => {
    setInstalled(
      BrowserWallet.getInstalledWallets().map((wallet) => ({
        name: wallet.name,
        icon: wallet.icon,
      })),
    );
  }, []);

  const refreshList = useCallback(async (quiet = false) => {
    if (!setup.ok) {
      setChainProof({ status: "rejected", message: setup.message });
      setEscrows([]);
      return;
    }
    if (!quiet) setListing(true);
    setListError(null);
    try {
      const provider = createProvider(setup.provider);
      await assertPreprodProvider(provider);
      setChainProof({ status: "preprod" });
      try {
        const rows = await listEscrows(provider, setup.networkId);
        setEscrows(rows);
        const current = selectedRef.current;
        if (
          current &&
          !rows.some((row) => row.txHash === current.txHash && row.outputIndex === current.outputIndex)
        ) {
          setChainNote(
            "El acuerdo que estaba abierto ya no está en el contrato. Otra transacción pudo consumir ese UTxO. Volvé a consultar antes de firmar otra vez.",
          );
          setSelected(null);
        }
      } catch (error) {
        setEscrows([]);
        setListError(explainTxError(error));
      }
    } catch (error) {
      const failure = classifyFailure(error);
      setChainProof({ status: "rejected", message: failure.message });
      setEscrows([]);
      setListError(failure.message);
    } finally {
      if (!quiet) setListing(false);
    }
  }, []);

  useEffect(() => {
    refreshInstalled();
    void refreshList();
  }, [refreshInstalled, refreshList]);

  useEffect(() => {
    const query = window.matchMedia("(max-width: 719px)");
    const apply = () => setNarrow(query.matches);
    apply();
    query.addEventListener("change", apply);
    return () => query.removeEventListener("change", apply);
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (chainProof.status !== "preprod") return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refreshList(true);
    }, 45_000);
    return () => window.clearInterval(timer);
  }, [chainProof.status, refreshList]);

  useEffect(() => {
    if (!session) return;
    const timer = window.setInterval(async () => {
      try {
        const address = await session.api.getChangeAddress();
        const networkId = await session.api.getNetworkId();
        const assets = await session.api.getBalance();
        const balance = BigInt(assets.find((asset) => asset.unit === "lovelace")?.quantity ?? "0");
        if (networkId !== 0 || !address.startsWith("addr_test")) {
          setSession(null);
          return;
        }
        if (address !== session.address || networkId !== session.networkId || balance !== session.balance) {
          setSession({ ...session, address, networkId, balance });
        }
      } catch {
        setSession(null);
      }
    }, 4000);
    return () => window.clearInterval(timer);
  }, [session]);

  function openView(next: View) {
    setView(next);
    setNavOpen(false);
  }

  async function connect(name: string) {
    setPhase({ kind: "idle" });
    const enabled = await BrowserWallet.enable(name);
    const address = await enabled.getChangeAddress();
    const networkId = await enabled.getNetworkId();
    const assets = await enabled.getBalance();
    const lovelace = assets.find((asset) => asset.unit === "lovelace")?.quantity ?? "0";
    if (networkId !== 0 || !address.startsWith("addr_test")) {
      setSession(null);
      setPhase({
        kind: "error",
        recovery: "network-unverified",
        message: "La wallet no está en una red de prueba. Mainnet queda rechazada. CIP-30 no distingue Preview de Preprod: las firmas siguen apagadas hasta que el genesis del proveedor sea el de Preprod.",
      });
      return;
    }
    setSession({
      name,
      address,
      balance: BigInt(lovelace),
      networkId,
      api: enabled,
    });
  }

  async function contractFor(wallet: TxWallet): Promise<EscrowContract> {
    if (!setup.ok) throw new Error(setup.message);
    const provider = createProvider(setup.provider);
    const network = await resolveNetwork(setup.network, provider);
    return new EscrowContract({
      provider,
      network,
      networkId: setup.networkId,
      wallet,
    });
  }

  async function run(
    kind: LocalTx["kind"],
    build: (contract: EscrowContract) => Promise<{ sign: () => Promise<unknown>; submit: () => Promise<unknown>; txHash: string }>,
    extra: Partial<LocalTx>,
  ) {
    if (busyRef.current) return;
    if (!session || session.networkId !== setup.networkId || !session.address.startsWith("addr_test")) {
      setPhase({
        kind: "error",
        recovery: "network-unverified",
        message: "La wallet no está en el identificador 0, o no hay sesión. CIP-30 no distingue Preview de Preprod, así que además hace falta el genesis. No se firmó.",
        action: kind,
        escrowKey: escrowKeyOf(extra),
      });
      return;
    }
    const escrowKey = escrowKeyOf(extra);
    busyRef.current = true;
    setBusy(true);
    setPhase({ kind: "building", action: kind, escrowKey });
    let submittedHash: string | undefined;
    try {
      const contract = await contractFor(asWallet(session.api));
      const built = await build(contract);
      setPhase({ kind: "signing", txHash: built.txHash, action: kind, escrowKey });
      await built.sign();
      await built.submit();
      submittedHash = built.txHash;
      setHistory(remember({
        kind,
        txHash: built.txHash,
        confirmed: false,
        at: Date.now(),
        network: setup.ok ? setup.network : undefined,
        ...extra,
      }));
      setPhase({ kind: "submitted", txHash: built.txHash, action: kind, escrowKey });
      await contract.confirm(built.txHash);
      setHistory(markConfirmed(built.txHash));
      setPhase({ kind: "confirmed", txHash: built.txHash, action: kind, escrowKey });
      await refreshList();
    } catch (error) {
      const failure = classifyFailure(error);
      if (submittedHash && (failure.state === "tx-unconfirmed" || failure.state === "provider-down")) {
        setPhase({
          kind: "submitted",
          txHash: submittedHash,
          action: kind,
          escrowKey,
          message: failure.message,
        });
      } else {
        setPhase({
          kind: "error",
          message: failure.message,
          action: kind,
          escrowKey,
          recovery: failure.state,
        });
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  const confirmed = history.filter((item) => item.confirmed);
  const listMessage = !setup.ok
    ? "Sin proveedor configurado no se consultó la dirección del contrato."
    : chainProof.status === "checking"
      ? "Comprobando el genesis de Preprod antes de consultar el contrato."
      : chainProof.status === "rejected"
        ? chainProof.message
        : listError;
  const counts = {
    pending: listMessage ? null : escrows.length,
    locked: listMessage ? null : escrows.reduce((total, escrow) => total + escrow.amount, 0n),
    released: confirmed.filter((item) => item.kind === "release" || item.kind === "claim").length,
    refunded: confirmed.filter((item) => item.kind === "refund").length,
    awaiting: history.filter((item) => !item.confirmed).length,
  };

  function spend(kind: "release" | "claim" | "refund", code?: string) {
    if (!selected) return;
    const extra = {
      escrowTx: selected.txHash,
      escrowIndex: selected.outputIndex,
      amount: selected.amount.toString(),
      beneficiary: selected.beneficiary,
    };
    if (kind === "release") void run("release", (contract) => contract.release(selected), extra);
    if (kind === "claim" && code) void run("claim", (contract) => contract.claim(selected, code), extra);
    if (kind === "refund") void run("refund", (contract) => contract.refund(selected), extra);
  }

  function openEscrow(escrow: EscrowUtxo) {
    setSelected(escrow);
    openView("expediente");
  }

  async function reconstruct(hash: string): Promise<string> {
    if (!setup.ok || chainProof.status !== "preprod") {
      return "No se consulta la cadena hasta verificar el genesis de Preprod. Las firmas siguen apagadas.";
    }
    const provider = createProvider(setup.provider);
    await assertPreprodProvider(provider);
    const found = await lookupEscrow(provider, setup.networkId, hash);
    if (found.status === "open") {
      openEscrow(found.escrow);
      return found.extra > 0
        ? "Hay más de un output de ese hash en el contrato. Se abrió el primero."
        : "El acuerdo sigue en el contrato. Se abrió el expediente.";
    }
    if (found.status === "spent") return "UTxO ya gastado. Esa transacción llegó al contrato y otra la consumió. No se puede firmar de nuevo.";
    if (found.status === "unconfirmed") return "La transacción existe en Preprod, pero el UTxO todavía no aparece en la dirección del contrato.";
    if (found.status === "absent") return "El proveedor de Preprod no tiene esa transacción.";
    return "Esa transacción no deja un escrow de CRONK en el contrato.";
  }

  async function reconcileHistory(): Promise<string> {
    if (!setup.ok || chainProof.status !== "preprod") {
      return "No se reconcilia el libro hasta verificar el genesis de Preprod.";
    }
    const provider = createProvider(setup.provider);
    await assertPreprodProvider(provider);
    const pending = history.filter((item) => !item.confirmed);
    let seen = 0;
    for (const item of pending) {
      if (await providerSeesTransaction(provider, item.txHash)) {
        setHistory(markConfirmed(item.txHash));
        seen += 1;
      }
    }
    if (pending.length === 0) return "No hay transacciones locales pendientes de un bloque.";
    if (seen === 0) return "El proveedor no mostró esas transacciones dentro de un bloque. Siguen sin confirmar.";
    return `${seen} transacción${seen === 1 ? "" : "es"} ya está${seen === 1 ? "" : "n"} en un bloque de Preprod.`;
  }

  function connectWallet(name: string) {
    void connect(name).catch((error: unknown) => {
      const failure = classifyFailure(error);
      const declined = failure.state === "tx-rejected";
      setPhase({
        kind: "error",
        recovery: declined ? "wallet-off" : failure.state,
        message: declined
          ? "La wallet no autorizó la conexión. No hay sesión y las firmas siguen apagadas."
          : failure.message,
      });
    });
  }

  function disconnectWallet() {
    setSession(null);
    setPhase((current) =>
      current.kind === "submitted" || current.kind === "confirmed" ? current : { kind: "idle" },
    );
  }

  return (
    <div className="app">
      {narrow && navOpen && (
        <button className="scrim" aria-label="Cerrar menú" onClick={() => setNavOpen(false)} />
      )}
      <aside className={navOpen ? "sidebar open" : "sidebar"} inert={narrow && !navOpen ? true : undefined}>
        <div className="brand">
          <Mark />
          <div>
            <strong>CRONK_NASC</strong>
            <span>Custodia ADA · Preprod</span>
          </div>
        </div>
        <nav className="side-nav" aria-label="Secciones">
          {(["Custodia", "Registro", "Cuenta"] as const).map((group) => (
            <div key={group} className="nav-group">
              <p className="nav-label">{group}</p>
              {NAV.filter((item) => item.group === group).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="side-link"
                  aria-current={view === item.id ? "page" : undefined}
                  onClick={() => openView(item.id)}
                >
                  <Icon name={item.icon} />
                  <span className="nav-copy">
                    <strong>{item.label}</strong>
                  </span>
                </button>
              ))}
            </div>
          ))}
        </nav>
        <button type="button" className="wallet-card snapshot" onClick={() => openView("red")}>
          <span className="network-badge">Preprod</span>
          <span className="snap-row">
            <span className="muted">Wallet</span>
            <strong>{session ? `${lovelaceToAda(session.balance)} ADA` : "Sin conectar"}</strong>
          </span>
          <span className="snap-row">
            <span className="muted">Bloqueado en el contrato</span>
            <strong>{counts.locked === null ? "—" : `${lovelaceToAda(counts.locked)} ADA`}</strong>
          </span>
          <span className="hint">El saldo de la wallet no es el ADA del contrato.</span>
        </button>
      </aside>
      <div className="workspace">
        <header className="mobile-bar">
          <button type="button" className="icon-btn" aria-label="Abrir menú" onClick={() => setNavOpen(true)}>
            <Icon name="menu" />
          </button>
          <strong>CRONK_NASC</strong>
          <span className="network-badge">Preprod</span>
          <span className="pill">{session ? `Wallet ${lovelaceToAda(session.balance)} ADA` : "Sin wallet"}</span>
        </header>
        <main className="workspace-inner">
          <PageHead view={view} phase={phase} session={session} networkMatches={networkMatches} chainProof={chainProof} />
          {!setup.ok && (
            <section className="card banner">
              <p className="warn">{setup.message}</p>
              <p className="muted">
                Copiá <span className="mono">frontend/.env.example</span> a <span className="mono">frontend/.env</span> y
                completá el proveedor de Preprod.
              </p>
            </section>
          )}
          <RecoveryBoard
            items={recoveryItems(session, networkMatches, chainProof, listError, phase, chainNote, selected, now)}
            checking={chainProof.status === "checking"}
          />
          {view !== "crear" && <OperationStrip phase={phase} />}
          {chainNote && (
            <section className="card banner">
              <p className="warn">{chainNote}</p>
            </section>
          )}
          {view === "dashboard" && (
            <Dashboard
              counts={counts}
              history={history}
              error={listMessage}
              listing={listing}
              wallet={session ? lovelaceToAda(session.balance) : null}
              onRefresh={() => void refreshList()}
              onOpen={openView}
            />
          )}
          {view === "crear" && (
            <CreateWizard
              enabled={canTransact}
              busy={busy}
              session={session}
              installed={installed}
              phase={phase}
              chainReady={chainReady}
              onConnect={connectWallet}
              onRefreshWallets={refreshInstalled}
              onSubmit={(input) =>
                void run(
                  "create",
                  (contract) => contract.createEscrow(input),
                  { amount: input.lovelace.toString(), beneficiary: input.beneficiary },
                )
              }
            />
          )}
          {view === "acuerdos" && (
            <Agreements
              escrows={escrows}
              error={listMessage}
              listing={listing}
              now={now}
              onRefresh={() => void refreshList()}
              onOpen={openEscrow}
              onLookup={(hash) => reconstruct(hash)}
            />
          )}
          {view === "libro" && (
            <Ledger
              escrows={escrows}
              history={history}
              now={now}
              network={setup.ok ? setup.network : undefined}
              scriptAddress={setup.script?.address}
              scriptHash={setup.script?.hash}
              pending={counts.pending}
              locked={counts.locked}
              onOpen={openEscrow}
              onReconcile={reconcileHistory}
            />
          )}
          {view === "expediente" && selected && (
            <Detail
              escrow={selected}
              history={history}
              phase={phase}
              now={now}
              scriptAddress={setup.script?.address}
              scriptHash={setup.script?.hash}
              walletAddress={session?.address}
              enabled={canTransact}
              onBack={() => openView("acuerdos")}
              onRelease={() => spend("release")}
              onClaim={(code) => spend("claim", code)}
              onRefund={() => spend("refund")}
            />
          )}
          {view === "expediente" && !selected && (
            <ExpedientePicker escrows={escrows} error={listMessage} now={now} onOpen={openEscrow} onBrowse={() => openView("acuerdos")} />
          )}
          {view === "red" && (
            <Settings
              session={session}
              installed={installed}
              networkMatches={networkMatches}
              chainReady={chainReady}
              onConnect={connectWallet}
              onDisconnect={disconnectWallet}
              onRefreshWallets={refreshInstalled}
            />
          )}
        </main>
      </div>
      <nav className="tabbar" aria-label="Secciones">
        {NAV.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-current={view === item.id ? "page" : undefined}
            onClick={() => openView(item.id)}
          >
            <Icon name={item.icon} />
            {item.short}
          </button>
        ))}
      </nav>
    </div>
  );
}

function Dashboard({
  counts,
  history,
  error,
  listing,
  wallet,
  onRefresh,
  onOpen,
}: {
  counts: { pending: number | null; locked: bigint | null; released: number; refunded: number; awaiting: number };
  history: LocalTx[];
  error: string | null;
  listing: boolean;
  wallet: string | null;
  onRefresh: () => void;
  onOpen: (view: View) => void;
}) {
  const latest = history.slice(0, 6);
  return (
    <>
      <div className="balance-board">
        <article className="card balance-card wallet">
          <span className="eyebrow">En tu wallet</span>
          <b className="figure">{wallet === null ? "Sin conectar" : `${wallet} ADA`}</b>
          <p className="muted">Saldo que reporta la extensión. No está bloqueado en CRONK.</p>
          <button type="button" className="ghost" onClick={() => onOpen("red")}>Red y wallet</button>
        </article>
        <article className="card balance-card locked">
          <span className="eyebrow">Bloqueado en el contrato</span>
          <b className="figure">{counts.locked === null ? "—" : `${lovelaceToAda(counts.locked)} ADA`}</b>
          <p className="muted">
            {counts.pending === null
              ? "Sin consulta al contrato. Un guion no es cero."
              : `${counts.pending} acuerdo${counts.pending === 1 ? "" : "s"} activo${counts.pending === 1 ? "" : "s"} en la dirección del script.`}
          </p>
          <button type="button" className="ghost" onClick={onRefresh} disabled={listing}>
            {listing ? "Consultando…" : "Actualizar contrato"}
          </button>
        </article>
      </div>
      {error && <p className="bad">{error}</p>}
      <div className="metrics">
        <button type="button" className="card metric" onClick={() => onOpen("acuerdos")}>
          <span className="metric-label">Acuerdos activos</span>
          <b>{counts.pending === null ? "—" : counts.pending}</b>
          <small>En el contrato</small>
        </button>
        <button type="button" className="card metric" onClick={() => onOpen("libro")}>
          <span className="metric-label">Liberados</span>
          <b>{counts.released}</b>
          <small>Confirmados en este navegador</small>
        </button>
        <button type="button" className="card metric" onClick={() => onOpen("libro")}>
          <span className="metric-label">Reembolsados</span>
          <b>{counts.refunded}</b>
          <small>Confirmados en este navegador</small>
        </button>
        <button type="button" className="card metric" onClick={() => onOpen("libro")}>
          <span className="metric-label">Pendientes de confirmación</span>
          <b>{counts.awaiting}</b>
          <small>Firmadas aquí, sin bloque todavía</small>
        </button>
      </div>
      <section className="card stack">
        <div className="card-head">
          <h2>Últimas transacciones</h2>
          <button type="button" className="ghost" onClick={() => onOpen("libro")}>Abrir el libro</button>
        </div>
        <p className="muted">Hashes de localStorage en este navegador. No los ve otro usuario y no son el historial de Preprod.</p>
        {latest.length === 0 && <p className="muted">Todavía no hay transacciones firmadas en este navegador.</p>}
        {latest.length > 0 && (
          <div className="sheet ledger">
            <div className="sheet-head" aria-hidden="true">
              <span>Acción</span><span>Hash</span><span>Estado</span><span>Cuándo</span><span>Importe</span>
            </div>
            {latest.map((item) => (
              <article key={item.txHash} className="sheet-row">
                <span data-label="Acción">{actionName(item.kind)}</span>
                <span className="addr-line" data-label="Hash">
                  <span className="mono" title={item.txHash}>{shortHash(item.txHash)}</span>
                  <CopyButton value={item.txHash} />
                </span>
                <span data-label="Estado"><StatusBadge confirmed={item.confirmed} /></span>
                <span data-label="Cuándo">{formatWhen(item.at)}</span>
                <span data-label="Importe">{item.amount ? `${lovelaceToAda(BigInt(item.amount))} ADA` : "—"}</span>
              </article>
            ))}
          </div>
        )}
      </section>
    </>
  );
}

function CreateWizard({
  enabled,
  busy,
  session,
  installed,
  phase,
  chainReady,
  onConnect,
  onRefreshWallets,
  onSubmit,
}: {
  enabled: boolean;
  busy: boolean;
  session: WalletView | null;
  installed: { name: string; icon: string }[];
  phase: Phase;
  chainReady: boolean;
  onConnect: (name: string) => void;
  onRefreshWallets: () => void;
  onSubmit: (input: CreateInput) => void;
}) {
  const [step, setStep] = useState(0);
  const [ada, setAda] = useState("");
  const [beneficiary, setBeneficiary] = useState("");
  const [deadline, setDeadline] = useState("");
  const [mode, setMode] = useState<"code" | "approval">("code");
  const [text, setText] = useState("");

  const lovelace = adaToLovelace(ada);
  const deadlineMs = deadline ? new Date(deadline).getTime() : Number.NaN;
  const bytes = utf8Size(text.trim());
  const partyProblems = useMemo(() => {
    const next: string[] = [];
    if (beneficiary.trim().length === 0) next.push("Falta la dirección del beneficiario.");
    else {
      try {
        parseParty(beneficiary.trim());
      } catch (error) {
        next.push(error instanceof Error ? error.message : "La dirección no es Shelley válida.");
      }
    }
    return next;
  }, [beneficiary]);
  const conditionProblems = useMemo(() => {
    const next: string[] = [];
    if (ada.trim() !== "" && !lovelace) {
      next.push("El importe tiene que ser un número de ADA, con punto o coma y hasta 6 decimales.");
    } else if (!lovelace || lovelace < MIN_LOCK_LOVELACE) {
      next.push("El piso de la interfaz es 2 ADA. Al preparar la transacción se calcula el mínimo del ledger para este datum.");
    }
    if (!Number.isFinite(deadlineMs) || deadlineMs <= Date.now() + 90_000) {
      next.push("El vencimiento tiene que quedar al menos un minuto y medio en el futuro.");
    }
    if (mode === "code") {
      const issue = collectionCodeIssue(text);
      if (issue) next.push(issue);
    } else if (bytes < 1 || bytes > MAX_CONDITION_BYTES) {
      next.push("El detalle del acuerdo debe ocupar entre 1 y 128 bytes.");
    }
    return next;
  }, [ada, bytes, deadlineMs, lovelace, mode, text]);
  const ready = partyProblems.length === 0 && conditionProblems.length === 0;
  const rule = ready && lovelace ? (mode === "code" ? codeRule(text) : approvalRule(text)) : null;
  const steps = ["Participantes", "Condiciones", "Revisión", "Confirmación"];

  function go(next: number) {
    if (next > 0 && partyProblems.length > 0) return;
    if (next > 1 && conditionProblems.length > 0) return;
    setStep(next);
  }

  return (
    <section className="card form">
      <ol className="steps" aria-label="Pasos del acuerdo">
        {steps.map((label, index) => (
          <li key={label}>
            <button
              type="button"
              className={index === step ? "step on" : index < step ? "step done" : "step"}
              aria-current={index === step ? "step" : undefined}
              onClick={() => go(index)}
            >
              <span>{index + 1}</span>
              {label}
            </button>
          </li>
        ))}
      </ol>

      {step === 0 && (
        <div className="stack">
          <h2>Participantes</h2>
          <div className="party">
            <span className="eyebrow">Depositante</span>
            {session ? (
              <>
                <p className="mono">{session.address}</p>
                <p className="hint">Esta dirección firma el bloqueo. El contrato la guarda como depositante y no se puede cambiar después.</p>
              </>
            ) : (
              <p className="hint">
                En la confirmación vas a conectar una wallet de Preprod. Esa dirección queda como depositante. No se escribe a mano.
              </p>
            )}
          </div>
          <label>
            Beneficiario
            <span className="addr-line">
              <input
                value={beneficiary}
                onChange={(event) => setBeneficiary(event.target.value)}
                placeholder="addr_test1…"
                disabled={busy}
              />
              {beneficiary.trim().length > 0 && <CopyButton value={beneficiary.trim()} />}
            </span>
            <span className="hint">Dirección Shelley. El contrato no permite cambiarla después.</span>
          </label>
          {beneficiary.trim().length > 0 && partyProblems.map((problem) => <p key={problem} className="warn">{problem}</p>)}
          {session && partyProblems.length === 0 && beneficiary.trim() === session.address && (
            <p className="hint">El beneficiario es la misma wallet que va a firmar. El contrato lo acepta.</p>
          )}
          <button type="button" className="primary" disabled={partyProblems.length > 0} onClick={() => go(1)}>
            Seguir a condiciones
          </button>
        </div>
      )}

      {step === 1 && (
        <div className="stack">
          <h2>Condiciones</h2>
          <div className="choices" role="group" aria-label="Modalidad del acuerdo">
            <button type="button" className="choice" aria-pressed={mode === "approval"} onClick={() => setMode("approval")} disabled={busy}>
              <strong>Aprobación</strong>
              <span>El depositante autoriza la liberación.</span>
            </button>
            <button type="button" className="choice" aria-pressed={mode === "code"} onClick={() => setMode("code")} disabled={busy}>
              <strong>Código</strong>
              <span>Quien presenta el código correcto puede cobrar el importe destinado al beneficiario.</span>
            </button>
          </div>
          <div className="fields">
            <label>
              Importe (ADA)
              <input value={ada} onChange={(event) => setAda(event.target.value)} inputMode="decimal" placeholder="5.00" disabled={busy} />
              <span className="hint">
                {lovelace ? `${lovelace.toLocaleString("es")} lovelace` : "Piso 2 ADA. El mínimo del ledger se calcula al preparar la transacción."}
              </span>
            </label>
            <label>
              Vencimiento
              <input type="datetime-local" value={deadline} onChange={(event) => setDeadline(event.target.value)} disabled={busy} />
              <span className="hint">Después de esa hora, el depositante puede recuperar el ADA.</span>
            </label>
          </div>
          {mode === "code" && (
            <p className="note warn">
              El contrato guarda solo el hash. El código en claro no viaja en esta transacción. Cuando alguien lo presente para cobrar, esa otra transacción lo publica en la cadena. No uses una contraseña.
            </p>
          )}
          <label>
            {mode === "code" ? `Código de cobro (${MIN_CODE_BYTES}–${MAX_CONDITION_BYTES} bytes)` : "Detalle del acuerdo (1–128 bytes)"}
            <textarea
              value={text}
              onChange={(event) => setText(event.target.value)}
              autoComplete="off"
              disabled={busy}
              placeholder={mode === "code" ? "Generá un código aleatorio. No uses una contraseña." : "Entrega aceptada"}
            />
            {mode === "code" && (
              <span className="row">
                <button type="button" className="ghost" onClick={() => setText(generateCollectionCode())} disabled={busy}>
                  Generar código
                </button>
                {text.trim().length > 0 && <CopyButton value={text.trim()} />}
              </span>
            )}
            <span className="hint">
              {bytes} / {MAX_CONDITION_BYTES} bytes
              {mode === "code" ? ". El contrato guarda el hash. Al cobrar, el código queda público en la transacción." : ". El depositante autoriza la liberación con su firma."}
            </span>
          </label>
          {(ada !== "" || deadline !== "" || text !== "") && conditionProblems.map((problem) => <p key={problem} className="warn">{problem}</p>)}
          <div className="row">
            <button type="button" className="ghost" onClick={() => go(0)}>Atrás</button>
            <button type="button" className="primary" disabled={conditionProblems.length > 0} onClick={() => go(2)}>
              Revisar escenarios
            </button>
          </div>
        </div>
      )}

      {step === 2 && lovelace && Number.isFinite(deadlineMs) && (
        <div className="stack">
          <h2>Revisión</h2>
          <dl className="facts">
            <dt>Depositante</dt>
            <dd>{session ? <span className="mono">{session.address}</span> : "La wallet que firmes en el paso siguiente."}</dd>
            <dt>Beneficiario</dt><dd className="mono">{beneficiary.trim()}</dd>
            <dt>Importe</dt><dd>{lovelaceToAda(lovelace)} ADA</dd>
            <dt>Vencimiento</dt><dd>{formatWhen(deadlineMs)}</dd>
            <dt>Modalidad</dt><dd>{mode === "code" ? "Código" : "Aprobación"}</dd>
          </dl>
          <div className="scenarios">
            {mode === "approval" ? (
              <>
                <article className="scenario">
                  <h3>Liberación</h3>
                  <p>Antes del vencimiento, solo la firma del depositante suelta el ADA. El pago va al beneficiario.</p>
                </article>
                <article className="scenario">
                  <h3>Reembolso</h3>
                  <p>A partir del vencimiento, el depositante puede recuperar el ADA. El beneficiario no puede forzar la liberación.</p>
                </article>
              </>
            ) : (
              <>
                <article className="scenario">
                  <h3>Cobro con código</h3>
                  <p>Quien presenta el código correcto, antes del vencimiento, cobra. El ADA va únicamente al beneficiario. Puede ser otra wallet.</p>
                </article>
                <article className="scenario">
                  <h3>Reembolso</h3>
                  <p>A partir del vencimiento, el depositante recupera el ADA. El código ya no alcanza para cobrar.</p>
                </article>
              </>
            )}
          </div>
          {mode === "code" && (
            <p className="note warn">
              Copiá el código ahora. El contrato guarda solo su hash. Al cobrar, el código queda público en la transacción.
            </p>
          )}
          <p className="muted">Firmar no confirma el bloqueo. El ADA queda bloqueado cuando la transacción entra en un bloque.</p>
          <div className="row">
            <button type="button" className="ghost" onClick={() => go(1)}>Atrás</button>
            <button type="button" className="primary" disabled={!ready} onClick={() => go(3)}>
              Ir a confirmar
            </button>
          </div>
        </div>
      )}

      {step === 3 && lovelace && rule && Number.isFinite(deadlineMs) && (
        <div className="stack">
          <h2>Confirmación</h2>
          <dl className="facts recap">
            <dt>Importe</dt><dd>{lovelaceToAda(lovelace)} ADA</dd>
            <dt>Beneficiario</dt><dd className="mono">{shortAddress(beneficiary.trim())}</dd>
            <dt>Modalidad</dt><dd>{mode === "code" ? "Código" : "Aprobación"}</dd>
            <dt>Vencimiento</dt><dd>{formatWhen(deadlineMs)}</dd>
          </dl>
          {session ? (
            <p className="hint">Wallet {session.name}. Depositante: <span className="mono">{shortAddress(session.address)}</span></p>
          ) : (
            <WalletConnect installed={installed} onConnect={onConnect} onRefreshWallets={onRefreshWallets} />
          )}
          <button
            type="button"
            className="primary"
            disabled={!enabled || !ready}
            onClick={() =>
              onSubmit({
                beneficiary: beneficiary.trim(),
                lovelace,
                deadline: deadlineMs,
                rule,
              })
            }
          >
            Firmar y bloquear
          </button>
          {!session && <p className="hint">Wallet desconectada. Conectá una cuenta de Preprod para firmar.</p>}
          {session && !chainReady && <p className="hint">Las firmas siguen apagadas: el genesis del proveedor todavía no quedó verificado como Preprod.</p>}
          {session && chainReady && !enabled && <p className="hint">La firma está apagada hasta que la wallet esté en el identificador 0 y no haya otra operación en curso.</p>}
          <PhaseLine phase={phase} />
          <button type="button" className="ghost" onClick={() => go(2)} disabled={busy}>Volver a la revisión</button>
        </div>
      )}
    </section>
  );
}

function Agreements({
  escrows,
  error,
  listing,
  now,
  onRefresh,
  onOpen,
  onLookup,
}: {
  escrows: EscrowUtxo[];
  error: string | null;
  listing: boolean;
  now: number;
  onRefresh: () => void;
  onOpen: (escrow: EscrowUtxo) => void;
  onLookup: (hash: string) => Promise<string>;
}) {
  return (
    <section className="card stack">
      <div className="card-head">
        <h2>Acuerdos en el contrato</h2>
        <button type="button" className="ghost" onClick={onRefresh} disabled={listing}>
          {listing ? "Consultando…" : "Actualizar desde Preprod"}
        </button>
      </div>
      <p className="muted">
        Esta lista se reconstruye desde la blockchain. No sale de localStorage y no es un registro compartido entre navegadores: es lo que el proveedor de Preprod ve ahora en la dirección del contrato.
      </p>
      <ChainLookup onLookup={onLookup} />
      {error && <p className="bad">{error}</p>}
      {!error && escrows.length === 0 && <p className="muted">No hay acuerdos activos en la dirección del contrato.</p>}
      {escrows.length > 0 && <AgreementList escrows={escrows} now={now} onOpen={onOpen} />}
    </section>
  );
}

function Ledger({
  escrows,
  history,
  now,
  network,
  scriptAddress,
  scriptHash,
  pending,
  locked,
  onOpen,
  onReconcile,
}: {
  escrows: EscrowUtxo[];
  history: LocalTx[];
  now: number;
  network?: string;
  scriptAddress?: string;
  scriptHash?: string;
  pending: number | null;
  locked: bigint | null;
  onOpen: (escrow: EscrowUtxo) => void;
  onReconcile: () => Promise<string>;
}) {
  const [query, setQuery] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [reconciling, setReconciling] = useState(false);
  const [kind, setKind] = useState<"all" | LocalTx["kind"]>("all");
  const [state, setState] = useState<"all" | "confirmed" | "pending">("all");
  const needle = query.trim().toLowerCase();
  const visible = history.filter((item) => {
    if (kind !== "all" && item.kind !== kind) return false;
    if (state === "confirmed" && !item.confirmed) return false;
    if (state === "pending" && item.confirmed) return false;
    if (!needle) return true;
    const blob = `${item.txHash} ${item.beneficiary ?? ""} ${item.amount ?? ""} ${actionName(item.kind)}`.toLowerCase();
    return blob.includes(needle);
  });
  return (
    <section className="stack">
      <header className="desk-head">
        <p className="muted">
          Este libro vive en localStorage de este navegador. Otra persona, u otro navegador, no lo ve. No reemplaza los acuerdos de la cadena.
        </p>
        <button
          type="button"
          className="ghost"
          onClick={() =>
            downloadLedgerPdf({
              escrows,
              history: visible,
              scriptAddress,
              scriptHash,
              pending,
              locked,
            })
          }
        >
          <Icon name="file" /> Exportar PDF
        </button>
      </header>
      <section className="card stack">
        <div className="toolbar">
          <input
            className="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Buscar hash, dirección o importe"
            aria-label="Buscar en el libro"
          />
        </div>
        <div className="filters" role="group" aria-label="Tipo de operación">
          {([
            ["all", "Todas"],
            ["create", "Creación"],
            ["release", "Liberación"],
            ["claim", "Cobro"],
            ["refund", "Reembolso"],
          ] as const).map(([id, label]) => (
            <button key={id} type="button" className="filter" aria-pressed={kind === id} onClick={() => setKind(id)}>
              {label}
            </button>
          ))}
        </div>
        <div className="filters" role="group" aria-label="Estado de confirmación">
          {([
            ["all", "Cualquier estado"],
            ["confirmed", "Confirmadas"],
            ["pending", "Sin bloque"],
          ] as const).map(([id, label]) => (
            <button key={id} type="button" className="filter" aria-pressed={state === id} onClick={() => setState(id)}>
              {label}
            </button>
          ))}
        </div>
        <p className="muted">Buscar acá no consulta la cadena. Para los acuerdos abiertos usá Mis acuerdos.</p>
        <div className="row">
          <button
            type="button"
            className="ghost"
            disabled={reconciling}
            onClick={() => {
              setReconciling(true);
              void onReconcile()
                .then((result) => setNote(result))
                .catch((error: unknown) => setNote(explainTxError(error)))
                .finally(() => setReconciling(false));
            }}
          >
            {reconciling ? "Consultando Preprod…" : "Reconciliar con la cadena"}
          </button>
        </div>
        {note && <p className="muted">{note}</p>}
        {history.length === 0 && <p className="muted">Todavía no hay transacciones locales.</p>}
        {history.length > 0 && visible.length === 0 && <p className="muted">Ninguna transacción coincide con el filtro.</p>}
        <div className="history">
          {visible.map((item) => {
            const open = escrowForTx(item, escrows);
            const note = localTxNote(item, now, network);
            return (
              <article key={item.txHash} className="sheet-row ledger-row">
                <span data-label="Acción">{actionName(item.kind)}</span>
                <span className="addr-line" data-label="Hash">
                  <span className="mono" title={item.txHash}>{shortHash(item.txHash)}</span>
                  <CopyButton value={item.txHash} />
                </span>
                <span data-label="Estado"><StatusBadge confirmed={item.confirmed} /></span>
                <span data-label="Cuándo">{formatWhen(item.at)}</span>
                <span data-label="Importe">{item.amount ? `${lovelaceToAda(BigInt(item.amount))} ADA` : "—"}</span>
                {note && <span className="span-2" data-label="Nota">{note}</span>}
                {open && (
                  <button type="button" className="ghost" onClick={() => onOpen(open)}>
                    Abrir expediente
                  </button>
                )}
              </article>
            );
          })}
        </div>
      </section>
    </section>
  );
}

function ExpedientePicker({
  escrows,
  error,
  now,
  onOpen,
  onBrowse,
}: {
  escrows: EscrowUtxo[];
  error: string | null;
  now: number;
  onOpen: (escrow: EscrowUtxo) => void;
  onBrowse: () => void;
}) {
  return (
    <section className="card stack">
      <h2>Elegí un acuerdo</h2>
      <p className="muted">El expediente muestra el datum, el hash de creación y las acciones que el contrato permite ahora.</p>
      {error && <p className="bad">{error}</p>}
      {!error && escrows.length === 0 && <p className="muted">No hay un acuerdo abierto para abrir el expediente.</p>}
      {escrows.length > 0 && <AgreementList escrows={escrows} now={now} onOpen={onOpen} />}
      <button type="button" className="ghost" onClick={onBrowse}>Ir a mis acuerdos</button>
    </section>
  );
}

function AgreementList({
  escrows,
  now,
  onOpen,
}: {
  escrows: EscrowUtxo[];
  now: number;
  onOpen: (escrow: EscrowUtxo) => void;
}) {
  const [query, setQuery] = useState("");
  const [state, setState] = useState<"all" | "active" | "deadline">("all");
  const needle = query.trim().toLowerCase();
  const visible = escrows.filter((escrow) => {
    const status = agreementStatus(escrow, now);
    if (state === "active" && status.tone !== "ok") return false;
    if (state === "deadline" && status.tone === "ok") return false;
    if (!needle) return true;
    return `${escrow.txHash}#${escrow.outputIndex} ${escrow.beneficiary} ${escrow.depositor}`.toLowerCase().includes(needle);
  });
  return (
    <div className="stack">
      <div className="toolbar">
        <input
          className="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Buscar hash o beneficiario"
          aria-label="Buscar acuerdos por hash o beneficiario"
          spellCheck={false}
        />
      </div>
      <div className="filters" role="group" aria-label="Estado del acuerdo">
        {([
          ["all", "Todos"],
          ["active", "Activos"],
          ["deadline", "Vencimiento alcanzado"],
        ] as const).map(([id, label]) => (
          <button key={id} type="button" className="filter" aria-pressed={state === id} onClick={() => setState(id)}>
            {label}
          </button>
        ))}
      </div>
      {visible.length === 0 && <p className="muted">Ningún acuerdo coincide con el filtro.</p>}
      {visible.length > 0 && <AgreementTable escrows={visible} now={now} onOpen={onOpen} />}
    </div>
  );
}

function AgreementTable({
  escrows,
  now,
  onOpen,
}: {
  escrows: EscrowUtxo[];
  now: number;
  onOpen: (escrow: EscrowUtxo) => void;
}) {
  return (
    <div className="sheet agreements">
      <div className="sheet-head" aria-hidden="true">
        <span>Hash</span><span>Importe</span><span>Beneficiario</span><span>Vencimiento</span><span>Tipo</span><span>Estado</span><span />
      </div>
      {escrows.map((escrow) => {
        const status = agreementStatus(escrow, now);
        return (
          <button
            key={`${escrow.txHash}#${escrow.outputIndex}`}
            type="button"
            className="sheet-row"
            onClick={() => onOpen(escrow)}
            aria-label={`${lovelaceToAda(escrow.amount)} ADA hacia ${shortAddress(escrow.beneficiary)}, ${status.label}`}
          >
            <span className="mono" data-label="Hash">{shortHash(escrow.txHash)}#{escrow.outputIndex}</span>
            <span data-label="Importe">{lovelaceToAda(escrow.amount)} ADA</span>
            <span data-label="Beneficiario">{shortAddress(escrow.beneficiary)}</span>
            <span data-label="Vencimiento">{formatWhen(escrow.deadline)}</span>
            <span data-label="Tipo">{escrow.rule.kind === "code" ? "Código" : "Aprobación"}</span>
            <span data-label="Estado"><span className={`badge ${status.tone}`}>{status.label}</span></span>
            <span className="chevron" aria-hidden="true">›</span>
          </button>
        );
      })}
    </div>
  );
}

function Detail({
  escrow,
  history,
  phase,
  now,
  scriptAddress,
  scriptHash,
  walletAddress,
  enabled,
  onBack,
  onRelease,
  onClaim,
  onRefund,
}: {
  escrow: EscrowUtxo;
  history: LocalTx[];
  phase: Phase;
  now: number;
  scriptAddress?: string;
  scriptHash?: string;
  walletAddress?: string;
  enabled: boolean;
  onBack: () => void;
  onRelease: () => void;
  onClaim: (code: string) => void;
  onRefund: () => void;
}) {
  const action = describeAction(escrow, walletAddress, now);
  const [code, setCode] = useState("");
  const [revealCode, setRevealCode] = useState(false);
  useEffect(() => {
    setCode("");
    setRevealCode(false);
  }, [escrow.txHash, escrow.outputIndex]);
  const key = `${escrow.txHash}#${escrow.outputIndex}`;
  const ruleText = escrow.rule.kind === "approval" ? escrow.rule.detail : `Hash blake2b-256 ${escrow.rule.codeHash}`;
  const steps = dossierSteps(escrow, history, phase, key);

  return (
    <section className="stack">
      <div className="card-head">
        <h2>Expediente</h2>
        <div className="toolbar">
          <button
            type="button"
            className="ghost"
            onClick={() => downloadEscrowPdf({ escrow, scriptAddress, scriptHash, walletAddress })}
          >
            <Icon name="file" /> Exportar PDF
          </button>
          <button type="button" className="ghost" onClick={onBack}>Volver a acuerdos</button>
        </div>
      </div>
      <div className="dossier">
        <section className="card amount-hero">
          <span className="eyebrow">Importe bloqueado</span>
          <b className="figure">{lovelaceToAda(escrow.amount)} ADA</b>
          <span className={now >= escrow.deadline ? "badge warn" : "badge ok"}>
            {now >= escrow.deadline ? "Vencimiento alcanzado" : "Bloqueo confirmado"}
          </span>
          <p className="hint">Este UTxO sigue en el contrato. El saldo de tu wallet es otra cifra.</p>
        </section>
        <section className="card">
          <dl className="facts">
            <dt>Depositante</dt>
            <dd className="addr-line"><span className="mono">{escrow.depositor}</span><CopyButton value={escrow.depositor} /></dd>
            <dt>Beneficiario</dt>
            <dd className="addr-line"><span className="mono">{escrow.beneficiary}</span><CopyButton value={escrow.beneficiary} /></dd>
            <dt>Vencimiento</dt><dd>{formatWhen(escrow.deadline)}</dd>
            <dt>Tipo de acuerdo</dt>
            <dd>{escrow.rule.kind === "code" ? "Código" : "Aprobación"}</dd>
            <dt>{escrow.rule.kind === "code" ? "Hash en el datum" : "Detalle"}</dt><dd>{ruleText}</dd>
            <dt>Dirección del contrato</dt>
            <dd className="addr-line">
              <span className="mono">{scriptAddress ?? "Sin blueprint"}</span>
              {scriptAddress && <CopyButton value={scriptAddress} />}
            </dd>
            <dt>Hash de creación</dt>
            <dd className="addr-line">
              <span className="mono">{escrow.txHash}#{escrow.outputIndex}</span>
              <CopyButton value={`${escrow.txHash}#${escrow.outputIndex}`} />
            </dd>
            <dt>Confirmación</dt>
            <dd>El proveedor ve este UTxO en el contrato. El bloqueo ya está en un bloque.</dd>
          </dl>
          <p className="hint">
            {escrow.rule.kind === "approval"
              ? "Aprobación: el depositante autoriza la liberación."
              : "Código: quien presenta el código correcto puede cobrar el importe destinado al beneficiario."}
          </p>
          <p className="hint">La fecha de creación no está en el datum. El identificador es la transacción que bloqueó el ADA.</p>
        </section>
        <section className="card actions">
          <h2>Acciones del contrato</h2>
          <p>{action.note}</p>
          {escrow.rule.kind === "approval" && (
            <button type="button" className="primary" disabled={!enabled || !action.release} onClick={onRelease}>
              Liberar a beneficiario
            </button>
          )}
          {escrow.rule.kind === "code" && !revealCode && (
            <div className="stack">
              <p className="note warn">
                Al firmar el cobro, el código deja de ser secreto. Viaja dentro de la transacción y queda público en la cadena. El ADA solo puede ir al beneficiario. Otra wallet puede enviar ese cobro.
              </p>
              <button type="button" className="ghost" disabled={!action.claim} onClick={() => setRevealCode(true)}>
                Entiendo, voy a revelar el código
              </button>
            </div>
          )}
          {escrow.rule.kind === "code" && revealCode && (
            <>
              <p className="note warn">El código que escribas queda público en cuanto se envía la transacción.</p>
              <label>
                Código de cobro
                <input value={code} onChange={(event) => setCode(event.target.value)} autoComplete="off" placeholder="El código que te dio el pagador" />
              </label>
              <button type="button" className="primary" disabled={!enabled || !action.claim || collectionCodeIssue(code) !== null} onClick={() => onClaim(code)}>
                Cobrar con código
              </button>
            </>
          )}
          <button type="button" className="danger" disabled={!enabled || !action.refund} onClick={onRefund}>
            Reembolsar
          </button>
          {!enabled && <p className="hint">Conectá una wallet de Preprod para firmar.</p>}
        </section>
      </div>
      <section className="card stack">
        <h2>Línea de tiempo</h2>
        <ol className="timeline">
          {steps.map((item) => (
            <li key={item.title} className={item.state}>
              <strong>{item.title}</strong>
              <p>{item.detail}</p>
            </li>
          ))}
        </ol>
      </section>
    </section>
  );
}

function Settings({
  session,
  installed,
  networkMatches,
  chainReady,
  onConnect,
  onDisconnect,
  onRefreshWallets,
}: {
  session: WalletView | null;
  installed: { name: string; icon: string }[];
  networkMatches: boolean;
  chainReady: boolean;
  onConnect: (name: string) => void;
  onDisconnect: () => void;
  onRefreshWallets: () => void;
}) {
  const signLabel = !networkMatches
    ? "Otra red"
    : chainReady
      ? "Cuenta lista para firmar en Preprod"
      : "Firmas apagadas hasta verificar Preprod";
  return (
    <div className="stack">
      <section className="card stack">
        <h2>Wallet</h2>
        {session ? (
          <>
            <p className="network-badge">{signLabel}</p>
            <strong>{session.name}</strong>
            <div className="addr-line">
              <span className="mono">{session.address}</span>
              <CopyButton value={session.address} />
            </div>
            <span className="eyebrow">Saldo de la wallet</span>
            <b className="figure">{lovelaceToAda(session.balance)} ADA</b>
            <p className="hint">Este saldo no incluye el ADA bloqueado en el contrato.</p>
            <button type="button" className="ghost" onClick={onDisconnect}>Desconectar</button>
          </>
        ) : (
          <WalletConnect installed={installed} onConnect={onConnect} onRefreshWallets={onRefreshWallets} />
        )}
        <p className="hint">
          El identificador CIP-30 es {setup.networkId}. Preview anuncia el mismo número. Las firmas se habilitan solo si el genesis del proveedor es el de Preprod (network magic 1).
        </p>
      </section>
      <section className="card stack">
        <h2>Red</h2>
        <p className="muted">La red está fija en Preprod. Esta pantalla no guarda claves ni credenciales.</p>
        <div className="config-grid">
          <article className="stack">
            <h3>Proveedor</h3>
            <dl className="facts">
              <dt>Entorno</dt><dd>Cardano Pre-production</dd>
              <dt>Identificador CIP-30</dt><dd>{setup.networkId}</dd>
              <dt>Proveedor</dt><dd>{setup.ok ? "Configurado para consultar Preprod" : "Sin configurar"}</dd>
            </dl>
            {!setup.ok && <p className="warn">{setup.message}</p>}
          </article>
          <article className="stack">
            <h3>Contrato</h3>
            {setup.script ? (
              <dl className="facts">
                <dt>Dirección</dt>
                <dd className="addr-line"><span className="mono">{setup.script.address}</span><CopyButton value={setup.script.address} /></dd>
                <dt>Hash</dt>
                <dd className="addr-line"><span className="mono">{setup.script.hash}</span><CopyButton value={setup.script.hash} /></dd>
              </dl>
            ) : (
              <p className="muted">El blueprint no está empaquetado. Compilá on-chain y off-chain.</p>
            )}
            <p className="hint">Todos los acuerdos de esta versión comparten esa dirección. No hay una transacción de despliegue registrada.</p>
          </article>
          <article className="stack">
            <h3>Devolver test ADA</h3>
            <p className="muted">Referencia del faucet de Preprod. No es la dirección del contrato ni la de tu wallet.</p>
            <dl className="facts">
              <dt>Faucet</dt>
              <dd className="addr-line">
                <span className="mono">{PREPROD_FAUCET_RETURN_ADDRESS}</span>
                <CopyButton value={PREPROD_FAUCET_RETURN_ADDRESS} />
              </dd>
            </dl>
          </article>
        </div>
      </section>
    </div>
  );
}

function WalletConnect({
  installed,
  onConnect,
  onRefreshWallets,
}: {
  installed: { name: string; icon: string }[];
  onConnect: (name: string) => void;
  onRefreshWallets: () => void;
}) {
  return (
    <div className="stack">
      <p className="muted">Conectá Lace, Eternl, Nami o Typhon en Preprod. La firma se pide solo al pulsar una acción.</p>
      <div className="wallets">
        {installed.map((wallet) => (
          <button key={wallet.name} type="button" className="primary" onClick={() => onConnect(wallet.name)}>
            {wallet.icon && <img src={wallet.icon} alt="" />}
            {wallet.name}
          </button>
        ))}
      </div>
      {installed.length === 0 && <p className="muted">No hay una wallet Cardano en este navegador.</p>}
      <button type="button" className="ghost" onClick={onRefreshWallets}>Volver a detectar</button>
    </div>
  );
}

function PageHead({
  view,
  phase,
  session,
  networkMatches,
  chainProof,
}: {
  view: View;
  phase: Phase;
  session: WalletView | null;
  networkMatches: boolean;
  chainProof: ChainProof;
}) {
  const item = NAV.find((entry) => entry.id === view) ?? NAV[0];
  const operation = phase.kind === "idle"
    ? "Sin operación"
    : phase.kind === "error"
      ? recoveryCopy(phase.recovery).title
      : phase.kind === "submitted"
        ? "Enviada, sin confirmar"
        : phase.kind === "confirmed"
          ? "Confirmada en un bloque"
          : "Operación en curso";
  const operationClass = phase.kind === "error" ? "bad" : phase.kind === "confirmed" ? "ok" : phase.kind === "idle" ? "" : "warn";
  const chainLabel = chainProof.status === "preprod"
    ? "Preprod verificado"
    : chainProof.status === "checking"
      ? "Verificando Preprod"
      : "Firmas apagadas";
  const chainClass = chainProof.status === "preprod" ? "ok" : chainProof.status === "checking" ? "warn" : "bad";
  return (
    <header className="topbar">
      <div>
        <p className="kicker">{item.group}</p>
        <h1>{item.label}</h1>
        <p className="muted">{item.hint}</p>
      </div>
      <div className="status-row" aria-label="Estado">
        <span className={`status-chip ${chainClass}`}>{chainLabel}</span>
        <span className={!session ? "status-chip warn" : networkMatches ? "status-chip ok" : "status-chip bad"}>
          {!session ? "Wallet desconectada" : networkMatches ? `Wallet ${lovelaceToAda(session.balance)} ADA` : "Wallet en otra red"}
        </span>
        <span className={`status-chip ${operationClass}`}>{operation}</span>
      </div>
    </header>
  );
}

function recoveryItems(
  session: WalletView | null,
  networkMatches: boolean,
  chainProof: ChainProof,
  listError: string | null,
  phase: Phase,
  chainNote: string | null,
  selected: EscrowUtxo | null,
  now: number,
): { state: RecoveryState; detail: string }[] {
  const items: { state: RecoveryState; detail: string }[] = [];
  if (!session) items.push({ state: "wallet-off", detail: recoveryCopy("wallet-off").detail });
  if (session && !networkMatches) {
    items.push({
      state: "network-unverified",
      detail: `La wallet anunció el identificador ${session.networkId}. Preprod también usa 0 en CIP-30, igual que Preview. Hace falta el genesis del proveedor.`,
    });
  }
  if (chainProof.status === "rejected") {
    const failure = classifyFailure(new Error(chainProof.message));
    items.push({ state: failure.state, detail: chainProof.message });
  }
  if (listError && chainProof.status === "preprod") {
    items.push({ state: "query-failed", detail: listError });
  }
  if (phase.kind === "submitted") {
    items.push({ state: "tx-unconfirmed", detail: phase.message ?? recoveryCopy("tx-unconfirmed").detail });
  }
  if (phase.kind === "error") items.push({ state: phase.recovery, detail: phase.message });
  if (chainNote) items.push({ state: "utxo-spent", detail: chainNote });
  if (selected && now >= selected.deadline) {
    items.push({ state: "deadline", detail: recoveryCopy("deadline").detail });
  }
  return items;
}

function RecoveryBoard({
  items,
  checking,
}: {
  items: { state: RecoveryState; detail: string }[];
  checking: boolean;
}) {
  if (!checking && items.length === 0) return null;
  return (
    <section className="card recovery" aria-label="Estados de recuperación">
      {checking && <p className="muted">Comprobando que el genesis del proveedor sea el de Preprod. Hasta entonces las firmas quedan apagadas.</p>}
      {items.map((item, index) => (
        <article key={`${item.state}-${index}`}>
          <strong>{recoveryCopy(item.state).title}</strong>
          <p className="muted">{item.detail}</p>
        </article>
      ))}
    </section>
  );
}

function ChainLookup({ onLookup }: { onLookup: (hash: string) => Promise<string> }) {
  const [hash, setHash] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="stack">
      <label>
        Reconstruir un acuerdo por hash
        <span className="addr-line">
          <input
            value={hash}
            onChange={(event) => setHash(event.target.value)}
            placeholder="Hash de 64 hex de la transacción que bloqueó el ADA"
            spellCheck={false}
          />
        </span>
        <span className="hint">La consulta va al proveedor de Preprod. El historial de este navegador no interviene.</span>
      </label>
      <button
        type="button"
        className="ghost"
        disabled={busy || hash.trim().length === 0}
        onClick={() => {
          setBusy(true);
          void onLookup(hash)
            .then((result) => setNote(result))
            .catch((error: unknown) => setNote(explainTxError(error)))
            .finally(() => setBusy(false));
        }}
      >
        {busy ? "Consultando…" : "Reconstruir desde Preprod"}
      </button>
      {note && <p className="muted">{note}</p>}
    </div>
  );
}

function OperationStrip({ phase }: { phase: Phase }) {
  if (phase.kind === "idle") return null;
  const copy = phase.kind === "error"
    ? { title: recoveryCopy(phase.recovery).title, detail: phase.message }
    : phase.kind === "submitted"
      ? { title: recoveryCopy("tx-unconfirmed").title, detail: phase.message ?? phaseCopy("submitted", phase.action).detail }
      : phaseCopy(phase.kind, phase.action);
  return (
    <section className={phase.kind === "error" ? "card operation bad-line" : "card operation"} aria-live="polite">
      <strong>{copy.title}</strong>
      <p>{phase.kind === "error" ? phase.message : copy.detail}</p>
      {"txHash" in phase && phase.txHash && (
        <p className="addr-line">
          <span className="mono">{phase.txHash}</span>
          <CopyButton value={phase.txHash} />
        </p>
      )}
    </section>
  );
}

function PhaseLine({ phase }: { phase: Phase }) {
  const order = ["building", "signing", "submitted", "confirmed"] as const;
  const labels = ["Preparando", "Esperando firma", "Enviada", "En un bloque"];
  const active = phase.kind === "idle" || phase.kind === "error" ? -1 : order.indexOf(phase.kind);
  const failed = phase.kind === "error";
  const copy = phase.kind === "idle"
    ? {
        title: "Esperando la firma",
        detail: "Cuando firmes, esta línea pasa a enviada y después a confirmada en un bloque. Recién ahí el ADA queda bloqueado.",
      }
    : phase.kind === "error"
      ? phaseCopy("error", phase.action ?? "create")
      : phaseCopy(phase.kind, phase.action);
  return (
    <section className={failed ? "card banner" : "card"} aria-live="polite">
      <div className="card-head">
        <strong>{copy.title}</strong>
        <ol className="phase" aria-label="Estado de la transacción">
          {labels.map((label, index) => (
            <li
              key={label}
              className={failed ? undefined : index < active ? "done" : index === active ? "on" : undefined}
              aria-current={index === active ? "step" : undefined}
            >
              {index + 1}. {label}
            </li>
          ))}
        </ol>
      </div>
      {failed ? <p className="bad">{phase.message}</p> : <p>{copy.detail}</p>}
      {failed && <p className="muted">{copy.detail}</p>}
      {"txHash" in phase && phase.txHash && <p className="mono">{phase.txHash}</p>}
    </section>
  );
}

function StatusBadge({ confirmed }: { confirmed: boolean }) {
  return <span className={confirmed ? "badge ok" : "badge warn"}>{confirmed ? "En un bloque" : "Sin bloque"}</span>;
}

function CopyButton({ value }: { value: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className={done ? "icon-btn wide" : "icon-btn"}
      aria-label={done ? "Copiado" : "Copiar"}
      onClick={(event) => {
        event.stopPropagation();
        void navigator.clipboard?.writeText(value).then(() => {
          setDone(true);
          window.setTimeout(() => setDone(false), 1200);
        }).catch(() => undefined);
      }}
    >
      {done ? "Listo" : <Icon name="copy" />}
    </button>
  );
}

function agreementStatus(escrow: EscrowUtxo, now: number): { label: string; tone: string } {
  if (now < escrow.deadline) return { label: "Activo", tone: "ok" };
  return { label: "Vencimiento alcanzado", tone: "warn" };
}

function escrowForTx(item: LocalTx, escrows: EscrowUtxo[]): EscrowUtxo | undefined {
  if (item.kind === "create") return escrows.find((escrow) => escrow.txHash === item.txHash);
  return escrows.find((escrow) => escrow.txHash === item.escrowTx && escrow.outputIndex === item.escrowIndex);
}

function dossierSteps(
  escrow: EscrowUtxo,
  history: LocalTx[],
  phase: Phase,
  key: string,
): { title: string; detail: string; state: "done" | "on" | "wait" | "bad" }[] {
  const spend = history.find((item) => item.escrowTx === escrow.txHash && item.escrowIndex === escrow.outputIndex);
  const live = phase.kind !== "idle" && phase.escrowKey === key;
  let finalState: "done" | "on" | "wait" | "bad" = "wait";
  let finalDetail = "Liberación, cobro o reembolso todavía no entró en un bloque.";
  if (spend?.confirmed) {
    finalState = "done";
    finalDetail = "Hay una operación confirmada en este navegador. Si el UTxO sigue en la lista, actualizá la consulta.";
  } else if (live && phase.kind === "error") {
    finalState = "bad";
    finalDetail = phase.message;
  } else if (live && phase.kind !== "error") {
    finalState = phase.kind === "confirmed" ? "done" : "on";
    finalDetail = phase.txHash
      ? `${actionName(phase.action)}. Hash ${phase.txHash}.`
      : "Hay una operación de este acuerdo en curso.";
  } else if (spend) {
    finalState = "on";
    finalDetail = "Hay una transacción local de este acuerdo que este navegador todavía no marcó en un bloque.";
  }
  return [
    {
      title: "Creado",
      detail: `El identificador es la transacción que bloqueó el ADA: ${escrow.txHash}#${escrow.outputIndex}.`,
      state: "done",
    },
    {
      title: "Enviado",
      detail: "Esa transacción llegó a Preprod. Si no la firmaste en este navegador, el envío igual está en la red.",
      state: "done",
    },
    {
      title: "Confirmado",
      detail: "El proveedor ve el UTxO en la dirección del contrato. El bloqueo está en un bloque.",
      state: "done",
    },
    { title: "Operación finalizada", detail: finalDetail, state: finalState },
  ];
}

function actionName(kind: LocalTx["kind"]): string {
  if (kind === "create") return "Creación";
  if (kind === "release") return "Liberación";
  if (kind === "claim") return "Cobro con código";
  return "Reembolso";
}

function shortHash(hash: string): string {
  if (hash.length < 18) return hash;
  return `${hash.slice(0, 8)}…${hash.slice(-8)}`;
}

function Icon({ name }: { name: string }) {
  const common = {
    width: 18,
    height: 18,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true as const,
  };
  if (name === "home") return <svg {...common}><path d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-5v-6H10v6H5a1 1 0 0 1-1-1z" /></svg>;
  if (name === "plus") return <svg {...common}><path d="M12 5v14M5 12h14" /></svg>;
  if (name === "list") return <svg {...common}><path d="M8 7h12M8 12h12M8 17h12M4 7h.01M4 12h.01M4 17h.01" /></svg>;
  if (name === "book") return <svg {...common}><path d="M5 4.5h11a3 3 0 0 1 3 3V20H8a3 3 0 0 0-3 3z" /><path d="M5 4.5A3 3 0 0 0 2 7.5V20a3 3 0 0 1 3-3h14" /></svg>;
  if (name === "wallet") return <svg {...common}><rect x="3" y="6" width="18" height="13" rx="2" /><path d="M3 10h18M16 14h2" /></svg>;
  if (name === "gear") return <svg {...common}><circle cx="12" cy="12" r="3" /><path d="M12 3.5v2M12 18.5v2M3.5 12h2M18.5 12h2" /></svg>;
  if (name === "check") return <svg {...common}><path d="m5 12 4.2 4.2L19 7" /></svg>;
  if (name === "copy") return <svg {...common}><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V5h10" /></svg>;
  if (name === "menu") return <svg {...common}><path d="M4 7h16M4 12h16M4 17h16" /></svg>;
  if (name === "file") return <svg {...common}><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5M8 13h8M8 17h5" /></svg>;
  return null;
}

function Mark() {
  return (
    <svg className="mark" viewBox="0 0 64 64" aria-hidden="true">
      <defs>
        <radialGradient id="markGlow" cx="35%" cy="30%">
          <stop offset="0%" stopColor="#e7fff4" />
          <stop offset="55%" stopColor="#3ee0a0" />
          <stop offset="100%" stopColor="#0e7a52" />
        </radialGradient>
      </defs>
      <circle cx="32" cy="32" r="28" fill="#10151c" stroke="#1f8f68" strokeWidth="1.5" />
      <circle cx="32" cy="32" r="8" fill="url(#markGlow)" />
      <circle cx="32" cy="14" r="2.2" fill="#9af0cc" />
      <circle cx="46" cy="22" r="2.2" fill="#5ec8ff" />
      <circle cx="48" cy="38" r="2.2" fill="#9af0cc" />
      <circle cx="36" cy="48" r="2.2" fill="#5ec8ff" />
      <circle cx="20" cy="46" r="2.2" fill="#9af0cc" />
      <circle cx="14" cy="30" r="2.2" fill="#5ec8ff" />
      <circle cx="20" cy="16" r="2.2" fill="#e7fff4" />
    </svg>
  );
}
