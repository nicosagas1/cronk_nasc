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
  createProvider,
  describeAction,
  explainTxError,
  generateCollectionCode,
  listEscrows,
  localTxNote,
  parseParty,
  phaseCopy,
  resolveNetwork,
  utf8Size,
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

type View = "inicio" | "crear" | "escrows" | "detalle" | "config";
type Phase =
  | { kind: "idle" }
  | { kind: "building" | "signing" | "submitted" | "confirmed"; txHash?: string; action: LocalTx["kind"] }
  | { kind: "error"; message: string; action?: LocalTx["kind"] };

type WalletView = {
  name: string;
  address: string;
  balance: bigint;
  networkId: number;
  api: BrowserWallet;
};

const setup: ChainSetup = loadChainSetup();
const NAV = [
  ["inicio", "Inicio", "home"],
  ["crear", "Crear Escrow", "plus"],
  ["escrows", "Mis Escrows", "list"],
  ["config", "Configuración", "gear"],
] as const;

function asWallet(wallet: BrowserWallet): TxWallet {
  return {
    getChangeAddress: () => wallet.getChangeAddress(),
    getUtxos: () => wallet.getUtxos(),
    getNetworkId: () => wallet.getNetworkId(),
    signTx: (tx: string, partialSign?: boolean) => wallet.signTx(tx, partialSign),
    submitTx: (tx) => wallet.submitTx(tx),
  };
}

export function App() {
  const [view, setView] = useState<View>("inicio");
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
  const [listError, setListError] = useState<string | null>(null);
  const [chainNote, setChainNote] = useState<string | null>(null);
  const selectedRef = useRef<EscrowUtxo | null>(null);
  selectedRef.current = selected;

  const networkMatches =
    session === null || !setup.ok || session.networkId === setup.networkId;
  const canTransact = setup.ok && session !== null && networkMatches && !busy;

  const refreshInstalled = useCallback(() => {
    setInstalled(
      BrowserWallet.getInstalledWallets().map((wallet) => ({
        name: wallet.name,
        icon: wallet.icon,
      })),
    );
  }, []);

  const refreshList = useCallback(async () => {
    if (!setup.ok) return;
    setListing(true);
    setListError(null);
    try {
      const provider = createProvider(setup.provider);
      const rows = await listEscrows(provider, setup.networkId);
      setEscrows(rows);
      const current = selectedRef.current;
      if (
        current &&
        !rows.some((row) => row.txHash === current.txHash && row.outputIndex === current.outputIndex)
      ) {
        setChainNote(
          "El pago que estaba abierto ya no está en el contrato. Otra transacción pudo consumir ese UTxO. Volvé a consultar antes de firmar otra vez.",
        );
        setSelected(null);
      }
    } catch (error) {
      setListError(
        `${explainTxError(error)} Si cambiaste de proveedor, esta consulta es de la red configurada ahora.`,
      );
    } finally {
      setListing(false);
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
    if (!session) return;
    const timer = window.setInterval(async () => {
      try {
        const address = await session.api.getChangeAddress();
        const networkId = await session.api.getNetworkId();
        const assets = await session.api.getBalance();
        const balance = BigInt(assets.find((asset) => asset.unit === "lovelace")?.quantity ?? "0");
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
    if (!session) return;
    setBusy(true);
    setPhase({ kind: "building", action: kind });
    try {
      const contract = await contractFor(asWallet(session.api));
      const built = await build(contract);
      setPhase({ kind: "signing", txHash: built.txHash, action: kind });
      await built.sign();
      await built.submit();
      setHistory(remember({
        kind,
        txHash: built.txHash,
        confirmed: false,
        at: Date.now(),
        network: setup.ok ? setup.network : undefined,
        ...extra,
      }));
      setPhase({ kind: "submitted", txHash: built.txHash, action: kind });
      await contract.confirm(built.txHash);
      setHistory(markConfirmed(built.txHash));
      setPhase({ kind: "confirmed", txHash: built.txHash, action: kind });
      await refreshList();
    } catch (error) {
      setPhase({
        kind: "error",
        message: explainTxError(error),
        action: kind,
      });
    } finally {
      setBusy(false);
    }
  }

  const confirmed = history.filter((item) => item.confirmed);
  const listMessage = setup.ok ? listError : "Sin proveedor configurado no se consultó la dirección del contrato.";
  const counts = {
    created: confirmed.filter((item) => item.kind === "create").length,
    pending: listMessage ? null : escrows.length,
    locked: listMessage ? null : escrows.reduce((total, escrow) => total + escrow.amount, 0n),
    released: confirmed.filter((item) => item.kind === "release" || item.kind === "claim").length,
    refunded: confirmed.filter((item) => item.kind === "refund").length,
  };

  function spend(kind: "release" | "claim" | "refund", code?: string) {
    if (!selected) return;
    const extra = {
      escrowTx: selected.txHash,
      escrowIndex: selected.outputIndex,
      amount: selected.amount.toString(),
    };
    if (kind === "release") void run("release", (contract) => contract.release(selected), extra);
    if (kind === "claim" && code) void run("claim", (contract) => contract.claim(selected, code), extra);
    if (kind === "refund") void run("refund", (contract) => contract.refund(selected), extra);
  }

  function openEscrow(escrow: EscrowUtxo) {
    setSelected(escrow);
    openView("detalle");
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
            <strong>CRONK</strong>
            <span>Escrow de ADA en Cardano</span>
          </div>
        </div>
        <nav className="side-nav" aria-label="Secciones">
          {NAV.map(([id, label, icon]) => (
            <button
              key={id}
              type="button"
              className="side-link"
              aria-current={view === id || (view === "detalle" && id === "escrows") ? "page" : undefined}
              onClick={() => openView(id)}
            >
              <Icon name={icon} />
              {label}
            </button>
          ))}
        </nav>
        <WalletPanel
          session={session}
          installed={installed}
          onConnect={(name) =>
            void connect(name).catch((error: unknown) =>
              setPhase({ kind: "error", message: explainTxError(error) }),
            )
          }
          onDisconnect={() => setSession(null)}
          onRefreshWallets={refreshInstalled}
        />
        <div className="side-foot">
          <span>CRONK</span>
          <span>{setup.network}</span>
        </div>
      </aside>
      <div className="workspace">
        <header className="mobile-bar">
          <button type="button" className="icon-btn" aria-label="Abrir menú" onClick={() => setNavOpen(true)}>
            <Icon name="menu" />
          </button>
          <strong>CRONK</strong>
          <span className="pill">{session ? `${lovelaceToAda(session.balance)} ADA` : "Sin wallet"}</span>
        </header>
        <main className="workspace-inner">
          {!setup.ok && (
            <section className="card banner">
              <p className="warn">{setup.message}</p>
              <p className="muted">
                Copia <span className="mono">frontend/.env.example</span> a <span className="mono">frontend/.env</span> y
                elige una sola red.
              </p>
            </section>
          )}
          {session && !networkMatches && (
            <section className="card banner">
              <p className="warn">
                La wallet está en otra red (identificador {session.networkId}). Esta interfaz usa {setup.network}. Las
                firmas quedan deshabilitadas.
              </p>
            </section>
          )}
          <PhaseLine phase={phase} />
          {chainNote && (
            <section className="card banner">
              <p className="warn">{chainNote}</p>
            </section>
          )}
          {view === "inicio" && (
            <Dashboard
              counts={counts}
              escrows={escrows}
              error={listMessage}
              listing={listing}
              enabled={canTransact}
              selected={selected}
              scriptAddress={setup.script?.address}
              walletAddress={session?.address}
              onRefresh={() => void refreshList()}
              onSelect={(escrow) => setSelected(escrow)}
              onSubmit={(input) =>
                void run(
                  "create",
                  (contract) => contract.createEscrow(input),
                  { amount: input.lovelace.toString(), beneficiary: input.beneficiary },
                )
              }
              onRelease={() => spend("release")}
              onClaim={(code) => spend("claim", code)}
              onRefund={() => spend("refund")}
            />
          )}
          {view === "crear" && (
            <CreateForm
              enabled={canTransact}
              onSubmit={(input) =>
                void run(
                  "create",
                  (contract) => contract.createEscrow(input),
                  { amount: input.lovelace.toString(), beneficiary: input.beneficiary },
                )
              }
            />
          )}
          {view === "escrows" && (
            <EscrowList
              escrows={escrows}
              history={history}
              error={listMessage}
              listing={listing}
              network={setup.ok ? setup.network : undefined}
              onRefresh={() => void refreshList()}
              onOpen={openEscrow}
            />
          )}
          {view === "detalle" && selected && (
            <Detail
              escrow={selected}
              scriptAddress={setup.script?.address}
              walletAddress={session?.address}
              enabled={canTransact}
              onBack={() => openView("escrows")}
              onRelease={() => spend("release")}
              onClaim={(code) => spend("claim", code)}
              onRefund={() => spend("refund")}
            />
          )}
          {view === "detalle" && !selected && (
            <section className="card stack">
              <h2>Detalle del escrow</h2>
              <p className="muted">Elige un pago bloqueado en Mis Escrows.</p>
              <button type="button" className="ghost" onClick={() => openView("escrows")}>Ir a Mis Escrows</button>
            </section>
          )}
          {view === "config" && <Settings />}
        </main>
      </div>
      <nav className="tabbar" aria-label="Secciones">
        {NAV.map(([id, label, icon]) => (
          <button
            key={id}
            type="button"
            aria-current={view === id || (view === "detalle" && id === "escrows") ? "page" : undefined}
            onClick={() => openView(id)}
          >
            <Icon name={icon} />
            {label === "Crear Escrow" ? "Crear" : label === "Mis Escrows" ? "Escrows" : label === "Configuración" ? "Ajustes" : label}
          </button>
        ))}
      </nav>
    </div>
  );
}

function Dashboard({
  counts,
  escrows,
  error,
  listing,
  enabled,
  selected,
  scriptAddress,
  walletAddress,
  onRefresh,
  onSelect,
  onSubmit,
  onRelease,
  onClaim,
  onRefund,
}: {
  counts: { created: number; pending: number | null; locked: bigint | null; released: number; refunded: number };
  escrows: EscrowUtxo[];
  error: string | null;
  listing: boolean;
  enabled: boolean;
  selected: EscrowUtxo | null;
  scriptAddress?: string;
  walletAddress?: string;
  onRefresh: () => void;
  onSelect: (escrow: EscrowUtxo | null) => void;
  onSubmit: (input: { beneficiary: string; lovelace: bigint; deadline: number; rule: PaymentRule }) => void;
  onRelease: () => void;
  onClaim: (code: string) => void;
  onRefund: () => void;
}) {
  const selectedKey = selected ? `${selected.txHash}#${selected.outputIndex}` : "";
  return (
    <>
      <section className="hero">
        <div className="hero-copy">
          <h1>CRONK</h1>
          <p className="kicker">Escrow descentralizado de ADA</p>
          <p>Bloqueá fondos en el contrato y decidí cómo se mueven:</p>
          <ul className="checks">
            <li><Icon name="check" /> Liberar el ADA al beneficiario antes del vencimiento.</li>
            <li><Icon name="check" /> Recuperar el ADA a partir del vencimiento.</li>
          </ul>
        </div>
        <Coin />
      </section>
      {(setup.network === "preprod" || setup.network === "preview") && (
        <p className="muted">
          CIP-30 no distingue preview de preprod. Confirmá en la wallet que la cuenta sea de {setup.network}.
        </p>
      )}
      <section className="stats" aria-label="Resumen de operaciones">
        <article className="card stat">
          <span className="muted">Pendientes</span>
          <b>{counts.pending === null ? "—" : counts.pending}</b>
          <small>UTxO que siguen en el contrato.</small>
        </article>
        <article className="card stat">
          <span className="muted">ADA bloqueados</span>
          <b>{counts.locked === null ? "—" : lovelaceToAda(counts.locked)}</b>
          <small>Suma de esos UTxO.</small>
        </article>
        <article className="card stat">
          <span className="muted">Creados aquí</span><b>{counts.created}</b>
          <small>Confirmados en este navegador.</small>
        </article>
        <article className="card stat">
          <span className="muted">Liberados aquí</span><b>{counts.released}</b>
          <small>Liberación o cobro con código.</small>
        </article>
        <article className="card stat">
          <span className="muted">Reembolsados aquí</span><b>{counts.refunded}</b>
          <small>Devueltos al depositante.</small>
        </article>
      </section>
      <div className="board">
        <CreateForm enabled={enabled} onSubmit={onSubmit} />
        <section className="card stack">
          <div className="card-head">
            <h2><Icon name="list" /> Mis escrows</h2>
            <button type="button" className="ghost" onClick={onRefresh} disabled={listing}>
              <Icon name="refresh" /> {listing ? "Consultando…" : "Actualizar"}
            </button>
          </div>
          {error && <p className="bad">{error}</p>}
          {!error && escrows.length === 0 && (
            <p className="muted">Todavía no hay ADA bloqueado en la dirección del contrato.</p>
          )}
          {escrows.length > 0 && (
            <div className="sheet">
              <div className="sheet-head" aria-hidden="true">
                <span>Tx hash</span><span>Importe</span><span>Beneficiario</span><span>Vencimiento</span><span>Estado</span><span />
              </div>
              {escrows.map((escrow) => (
                <EscrowRow
                  key={`${escrow.txHash}#${escrow.outputIndex}`}
                  escrow={escrow}
                  selected={`${escrow.txHash}#${escrow.outputIndex}` === selectedKey}
                  onOpen={onSelect}
                />
              ))}
            </div>
          )}
        </section>
      </div>
      {selected ? (
        <Detail
          escrow={selected}
          scriptAddress={scriptAddress}
          walletAddress={walletAddress}
          enabled={enabled}
          backLabel="Cerrar"
          onBack={() => onSelect(null)}
          onRelease={onRelease}
          onClaim={onClaim}
          onRefund={onRefund}
        />
      ) : (
        <section className="card stack">
          <h2>Detalle del escrow</h2>
          <p className="muted">Elegí un pago de la lista para ver el datum y las acciones que el contrato permite.</p>
        </section>
      )}
    </>
  );
}

function CreateForm({
  enabled,
  onSubmit,
}: {
  enabled: boolean;
  onSubmit: (input: { beneficiary: string; lovelace: bigint; deadline: number; rule: PaymentRule }) => void;
}) {
  const [ada, setAda] = useState("");
  const [beneficiary, setBeneficiary] = useState("");
  const [deadline, setDeadline] = useState("");
  const [mode, setMode] = useState<"code" | "approval">("code");
  const [text, setText] = useState("");
  const [review, setReview] = useState(false);

  const lovelace = adaToLovelace(ada);
  const deadlineMs = deadline ? new Date(deadline).getTime() : Number.NaN;
  const bytes = utf8Size(text.trim());
  const problems = useMemo(() => {
    const next: string[] = [];
    if (!lovelace || lovelace < MIN_LOCK_LOVELACE) {
      next.push("El piso de la interfaz es 2 ADA. Al preparar la transacción se calcula el mínimo del ledger para este datum.");
    }
    if (beneficiary.trim().length === 0) next.push("Falta la dirección del beneficiario.");
    else {
      try {
        parseParty(beneficiary.trim());
      } catch (error) {
        next.push(error instanceof Error ? error.message : "La dirección no es Shelley válida.");
      }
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
  }, [beneficiary, bytes, deadlineMs, lovelace, mode]);

  const rule =
    problems.length === 0 ? (mode === "code" ? codeRule(text) : approvalRule(text)) : null;
  const started = ada !== "" || beneficiary !== "" || deadline !== "" || text !== "";

  if (review && lovelace && rule && Number.isFinite(deadlineMs)) {
    return (
      <section className="card form">
        <p className="kicker">Paso 2 de 2</p>
        <h2>Revisar y firmar</h2>
        <dl className="facts">
          <dt>Importe</dt><dd>{lovelaceToAda(lovelace)} ADA</dd>
          <dt>Beneficiario</dt><dd className="mono">{beneficiary.trim()}</dd>
          <dt>Vencimiento</dt><dd>{formatWhen(deadlineMs)}</dd>
          <dt>Regla</dt><dd>{mode === "code" ? "Código de cobro" : "Aprobación del pagador"}</dd>
          <dt>{mode === "code" ? "Código" : "Detalle"}</dt><dd>{text.trim()}</dd>
        </dl>
        {mode === "code" ? (
          <p className="note warn">
            Copiá el código ahora. El contrato guarda solo su hash. Quien lo presente, desde otra wallet, cobra, y el ADA va únicamente al beneficiario. Al cobrar, el código queda público en la transacción.
          </p>
        ) : (
          <p className="note">Hasta el vencimiento, solo tu firma puede soltar el pago. Después podés recuperarlo.</p>
        )}
        <p className="muted">Firmar no confirma el bloqueo. El estado pasa a confirmada cuando la transacción entra en un bloque.</p>
        <div className="row">
          <button type="button" className="ghost" onClick={() => setReview(false)}>Corregir</button>
          <button
            type="button"
            className="primary"
            disabled={!enabled}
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
        </div>
        {!enabled && <p className="hint">Conectá la wallet en la red configurada para poder firmar.</p>}
      </section>
    );
  }

  return (
    <section className="card form">
      <div className="card-head">
        <h2><Icon name="plus" /> Crear un escrow</h2>
      </div>
      <p className="muted">Completá los datos para bloquear ADA en el contrato. Las dos reglas las comprueba el validador.</p>
      <div className="choices" role="group" aria-label="Regla del contrato">
        <button type="button" className="choice" aria-pressed={mode === "code"} onClick={() => setMode("code")}>
          <strong>Código de cobro</strong>
          <span>Quien presenta el código cobra antes del vencimiento.</span>
        </button>
        <button type="button" className="choice" aria-pressed={mode === "approval"} onClick={() => setMode("approval")}>
          <strong>Tu aprobación</strong>
          <span>Vos firmás la liberación. El beneficiario no puede forzarla.</span>
        </button>
      </div>
      <div className="fields">
        <label>
          Importe (ADA)
          <input value={ada} onChange={(event) => setAda(event.target.value)} inputMode="decimal" placeholder="5.00" />
          <span className="hint">
            {lovelace ? `≈ ${lovelace.toLocaleString("es")} lovelace` : "Piso 2 ADA. El mínimo del ledger se calcula al preparar la transacción."}
          </span>
        </label>
        <label>
          Beneficiario
          <span className="addr-line">
            <input value={beneficiary} onChange={(event) => setBeneficiary(event.target.value)} placeholder="addr_test1…" />
            {beneficiary.trim().length > 0 && <CopyButton value={beneficiary.trim()} />}
          </span>
          <span className="hint">Dirección Shelley. El contrato no permite cambiarla después.</span>
        </label>
        <label>
          Vencimiento (fecha y hora)
          <input type="datetime-local" value={deadline} onChange={(event) => setDeadline(event.target.value)} />
          <span className="hint">Después de esa hora, el depositante puede recuperar el ADA.</span>
        </label>
        <label>
          {mode === "code" ? `Código de cobro (${MIN_CODE_BYTES}–${MAX_CONDITION_BYTES} bytes)` : "Condición (1–128 bytes)"}
          <textarea
            value={text}
            onChange={(event) => setText(event.target.value)}
            autoComplete="off"
            placeholder={mode === "code" ? "Generá un código aleatorio. No uses una contraseña." : "Entrega aceptada"}
          />
          {mode === "code" && (
            <span className="row">
              <button type="button" className="ghost" onClick={() => setText(generateCollectionCode())}>
                Generar 128 bits
              </button>
              {text.trim().length > 0 && <CopyButton value={text.trim()} />}
            </span>
          )}
          <span className="hint">
            {bytes} / {MAX_CONDITION_BYTES} bytes
            {mode === "code" ? ". Un código corto se puede adivinar. Al cobrar queda público en la transacción." : ""}
          </span>
        </label>
      </div>
      {started && problems.map((problem) => <p key={problem} className="warn">{problem}</p>)}
      <button type="button" className="primary full" disabled={problems.length > 0} onClick={() => setReview(true)}>
        Revisar y firmar
      </button>
    </section>
  );
}

function EscrowList({
  escrows,
  history,
  error,
  listing,
  network,
  onRefresh,
  onOpen,
}: {
  escrows: EscrowUtxo[];
  history: LocalTx[];
  error: string | null;
  listing: boolean;
  network?: string;
  onRefresh: () => void;
  onOpen: (escrow: EscrowUtxo) => void;
}) {
  return (
    <section className="stack">
      <section className="card stack">
        <div className="card-head">
          <h2><Icon name="list" /> Mis escrows</h2>
          <button type="button" className="ghost" onClick={onRefresh} disabled={listing}>
            <Icon name="refresh" /> {listing ? "Consultando…" : "Actualizar"}
          </button>
        </div>
        <p className="muted">Cada fila es un UTxO que todavía está en el contrato.</p>
        {error && <p className="bad">{error}</p>}
        {!error && escrows.length === 0 && <p className="muted">No hay pagos pendientes en la dirección del contrato.</p>}
        {escrows.length > 0 && (
          <div className="sheet">
            <div className="sheet-head" aria-hidden="true">
              <span>Tx hash</span><span>Importe</span><span>Beneficiario</span><span>Vencimiento</span><span>Estado</span><span />
            </div>
            {escrows.map((escrow) => (
              <EscrowRow key={`${escrow.txHash}#${escrow.outputIndex}`} escrow={escrow} onOpen={onOpen} />
            ))}
          </div>
        )}
      </section>
      <section className="card stack">
        <h2>En este navegador</h2>
        <p className="muted">Este historial no mueve fondos. Recuerda transacciones firmadas aquí y si el proveedor ya las vio en un bloque.</p>
        {history.length === 0 && <p className="muted">Todavía no hay transacciones locales.</p>}
        <div className="history">
          {history.map((item) => (
            <article key={item.txHash} className="sheet-row">
              <span className="mono span-2" data-label="Transacción">{item.txHash}</span>
              <span data-label="Acción">{actionName(item.kind)}</span>
              <span data-label="Estado"><StatusBadge confirmed={item.confirmed} /></span>
              <span data-label="Cuándo">{formatWhen(item.at)}</span>
              {item.amount && <span data-label="Importe">{lovelaceToAda(BigInt(item.amount))} ADA</span>}
              {localTxNote(item, Date.now(), network) && (
                <span className="span-2" data-label="Nota">{localTxNote(item, Date.now(), network)}</span>
              )}
            </article>
          ))}
        </div>
      </section>
    </section>
  );
}

function EscrowRow({
  escrow,
  selected = false,
  onOpen,
}: {
  escrow: EscrowUtxo;
  selected?: boolean;
  onOpen: (escrow: EscrowUtxo) => void;
}) {
  return (
    <button
      type="button"
      className={selected ? "sheet-row selected" : "sheet-row"}
      aria-current={selected ? "true" : undefined}
      onClick={() => onOpen(escrow)}
      aria-label={`${lovelaceToAda(escrow.amount)} ADA hacia ${shortAddress(escrow.beneficiary)}, vence ${formatWhen(escrow.deadline)}`}
    >
      <span className="mono span-2" data-label="Tx hash">{shortHash(escrow.txHash)}#{escrow.outputIndex}</span>
      <span data-label="Importe">{lovelaceToAda(escrow.amount)} ADA</span>
      <span data-label="Beneficiario">{shortAddress(escrow.beneficiary)}</span>
      <span data-label="Vencimiento">{formatWhen(escrow.deadline)}</span>
      <span data-label="Estado"><span className="badge">Pendiente</span></span>
      <span className="chevron" aria-hidden="true">›</span>
    </button>
  );
}

function Detail({
  escrow,
  scriptAddress,
  walletAddress,
  enabled,
  backLabel = "Volver",
  onBack,
  onRelease,
  onClaim,
  onRefund,
}: {
  escrow: EscrowUtxo;
  scriptAddress?: string;
  walletAddress?: string;
  enabled: boolean;
  backLabel?: string;
  onBack: () => void;
  onRelease: () => void;
  onClaim: (code: string) => void;
  onRefund: () => void;
}) {
  const action = describeAction(escrow, walletAddress);
  const [code, setCode] = useState("");
  const within = action.release || action.claim;
  const statusClass = within ? "status" : action.refund ? "status warn" : "status idle";
  const statusTitle = within ? "Dentro de plazo" : action.refund ? "Plazo vencido" : "Bloqueado";
  const ruleText = escrow.rule.kind === "approval" ? escrow.rule.detail : `Hash blake2b-256 ${escrow.rule.codeHash}`;

  return (
    <section className="stack">
      <div className="card-head">
        <h2>Detalle del escrow</h2>
        <button type="button" className="ghost" onClick={onBack}>{backLabel}</button>
      </div>
      <div className="detail">
        <section className="card">
          <dl className="facts">
            <dt>Tx hash</dt>
            <dd className="addr-line"><span className="mono">{escrow.txHash}#{escrow.outputIndex}</span><CopyButton value={`${escrow.txHash}#${escrow.outputIndex}`} /></dd>
            <dt>Importe</dt><dd>{lovelaceToAda(escrow.amount)} ADA</dd>
            <dt>Depositante</dt>
            <dd className="addr-line"><span className="mono">{escrow.depositor}</span><CopyButton value={escrow.depositor} /></dd>
            <dt>Beneficiario</dt>
            <dd className="addr-line"><span className="mono">{escrow.beneficiary}</span><CopyButton value={escrow.beneficiary} /></dd>
            <dt>Vencimiento</dt><dd>{formatWhen(escrow.deadline)}</dd>
            <dt>Regla</dt><dd>{escrow.rule.kind === "code" ? "Código de cobro" : "Aprobación del pagador"}</dd>
            <dt>{escrow.rule.kind === "code" ? "Hash en el datum" : "Condición"}</dt><dd>{ruleText}</dd>
            <dt>Contrato</dt><dd className="mono">{scriptAddress ?? "Sin blueprint"}</dd>
            <dt>Estado</dt><dd>Pendiente. El contrato todavía no gastó este UTxO.</dd>
          </dl>
          <p className="hint">La fecha de creación no está en el datum. El identificador es la transacción que bloqueó el ADA.</p>
        </section>
        <section className={`card ${statusClass}`}>
          <h2>{within || action.refund ? <Icon name="check" /> : null}{statusTitle}</h2>
          <p>{action.note}</p>
          {escrow.rule.kind === "code" && (
            <label>
              Código de cobro
              <input value={code} onChange={(event) => setCode(event.target.value)} autoComplete="off" placeholder="El código que te dio el pagador" />
              <span className="hint">Otra wallet puede enviar este cobro. El código viaja en la transacción y deja de ser secreto. El ADA solo puede ir al beneficiario.</span>
            </label>
          )}
          {escrow.rule.kind === "approval" && (
            <button type="button" className="primary" disabled={!enabled || !action.release} onClick={onRelease}>
              Liberar a beneficiario
            </button>
          )}
          {escrow.rule.kind === "code" && (
            <button type="button" className="primary" disabled={!enabled || !action.claim || collectionCodeIssue(code) !== null} onClick={() => onClaim(code)}>
              Cobrar con código
            </button>
          )}
          <button type="button" className="danger" disabled={!enabled || !action.refund} onClick={onRefund}>
            Reembolsar
          </button>
          {!enabled && <p className="hint">Conectá la wallet en la red configurada para firmar.</p>}
        </section>
      </div>
    </section>
  );
}

function Settings() {
  return (
    <section className="card stack">
      <h2><Icon name="gear" /> Configuración</h2>
      <p className="muted">
        La red sale de <span className="mono">frontend/.env</span>. Esta pantalla no guarda claves ni credenciales.
      </p>
      <div className="config-grid">
        <article className="stack">
          <h2>Red</h2>
          <dl className="facts">
            <dt>Entorno</dt><dd>{setup.network}</dd>
            <dt>Identificador CIP-30</dt><dd>{setup.networkId}</dd>
            <dt>Proveedor</dt><dd>{setup.ok ? "Configurado para consultar" : "Sin configurar"}</dd>
          </dl>
          {!setup.ok && <p className="warn">{setup.message}</p>}
          {(setup.network === "preprod" || setup.network === "preview") && (
            <p className="muted">
              Preview y preprod comparten el identificador {setup.networkId}. La wallet tiene que estar en {setup.network}.
            </p>
          )}
        </article>
        <article className="stack">
          <h2>Contrato</h2>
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
          <p className="hint">Todos los escrows de esta versión comparten esa dirección. No hay una transacción de despliegue registrada.</p>
        </article>
      </div>
    </section>
  );
}

function WalletPanel({
  session,
  installed,
  onConnect,
  onDisconnect,
  onRefreshWallets,
}: {
  session: WalletView | null;
  installed: { name: string; icon: string }[];
  onConnect: (name: string) => void;
  onDisconnect: () => void;
  onRefreshWallets: () => void;
}) {
  if (!session) {
    return (
      <section className="wallet-card">
        <h2>Wallet</h2>
        <p className="muted">Conectá Lace, Eternl, Nami o Typhon. La firma se pide solo al pulsar una acción.</p>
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
      </section>
    );
  }
  return (
    <section className="wallet-card">
      <h2><span className="dot" /> Wallet conectada</h2>
      <strong>{session.name}</strong>
      <div className="addr-line">
        <span className="mono">{shortAddress(session.address)}</span>
        <CopyButton value={session.address} />
      </div>
      <span className="muted">Balance</span>
      <span className="balance">{lovelaceToAda(session.balance)} ADA</span>
      <button type="button" className="ghost" onClick={onDisconnect}>Desconectar</button>
    </section>
  );
}

function PhaseLine({ phase }: { phase: Phase }) {
  if (phase.kind === "idle") return null;
  if (phase.kind === "error") {
    const copy = phaseCopy("error", phase.action ?? "create");
    return (
      <section className="card banner">
        <p className="kicker">{copy.title}</p>
        <p className="bad">{phase.message}</p>
        <p className="muted">{copy.detail}</p>
      </section>
    );
  }
  const order = ["building", "signing", "submitted", "confirmed"] as const;
  const labels = ["Preparando", "Esperando firma", "Enviada", "Confirmada en un bloque"];
  const index = order.indexOf(phase.kind);
  const copy = phaseCopy(phase.kind, phase.action);
  return (
    <section className={phase.kind === "confirmed" ? "card good" : "card"}>
      <div className="card-head">
        <strong>{copy.title}</strong>
        <div className="phase" aria-label="Estado de la transacción">
          {labels.map((label, i) => (
            <span key={label} className={i <= index ? "on" : undefined}>{label}</span>
          ))}
        </div>
      </div>
      <p>{copy.detail}</p>
      {phase.txHash && <p className="mono">{phase.txHash}</p>}
    </section>
  );
}

function StatusBadge({ confirmed }: { confirmed: boolean }) {
  return <span className={confirmed ? "badge ok" : "badge warn"}>{confirmed ? "Confirmada" : "Pendiente"}</span>;
}

function CopyButton({ value }: { value: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className={done ? "icon-btn wide" : "icon-btn"}
      aria-label={done ? "Copiado" : "Copiar"}
      onClick={() => {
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

function actionName(kind: LocalTx["kind"]): string {
  if (kind === "create") return "Creación";
  if (kind === "release") return "Liberación";
  if (kind === "claim") return "Cobro con código";
  return "Reembolso";
}

function shortHash(hash: string): string {
  if (hash.length < 14) return hash;
  return `${hash.slice(0, 6)}…${hash.slice(-4)}`;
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
  if (name === "gear") return <svg {...common}><circle cx="12" cy="12" r="3" /><path d="M12 3.5v2M12 18.5v2M3.5 12h2M18.5 12h2M5.8 5.8l1.4 1.4M16.8 16.8l1.4 1.4M18.2 5.8l-1.4 1.4M7.2 16.8l-1.4 1.4" /></svg>;
  if (name === "refresh") return <svg {...common}><path d="M20 12a8 8 0 1 1-2.2-5.5" /><path d="M20 4v5h-5" /></svg>;
  if (name === "check") return <svg {...common}><path d="m5 12 4.2 4.2L19 7" /></svg>;
  if (name === "copy") return <svg {...common}><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V5h10" /></svg>;
  if (name === "menu") return <svg {...common}><path d="M4 7h16M4 12h16M4 17h16" /></svg>;
  return null;
}

function Mark() {
  return (
    <svg className="mark" viewBox="0 0 64 64" aria-hidden="true">
      <defs>
        <radialGradient id="markGlow" cx="35%" cy="30%">
          <stop offset="0%" stopColor="#d7e6ff" />
          <stop offset="55%" stopColor="#6d7bff" />
          <stop offset="100%" stopColor="#3a2d9a" />
        </radialGradient>
      </defs>
      <circle cx="32" cy="32" r="28" fill="#14183a" stroke="#6d78ff" strokeWidth="1.5" />
      <circle cx="32" cy="32" r="8" fill="url(#markGlow)" />
      <circle cx="32" cy="14" r="2.2" fill="#b9c7ff" />
      <circle cx="46" cy="22" r="2.2" fill="#8ea2ff" />
      <circle cx="48" cy="38" r="2.2" fill="#b9c7ff" />
      <circle cx="36" cy="48" r="2.2" fill="#8ea2ff" />
      <circle cx="20" cy="46" r="2.2" fill="#b9c7ff" />
      <circle cx="14" cy="30" r="2.2" fill="#8ea2ff" />
      <circle cx="20" cy="16" r="2.2" fill="#d5deff" />
    </svg>
  );
}

function Coin() {
  return (
    <svg className="coin" viewBox="0 0 220 220" aria-hidden="true">
      <defs>
        <radialGradient id="coinFill" cx="38%" cy="32%">
          <stop offset="0%" stopColor="#e7f1ff" />
          <stop offset="32%" stopColor="#7ea6ff" />
          <stop offset="70%" stopColor="#3d4dff" />
          <stop offset="100%" stopColor="#241a78" />
        </radialGradient>
      </defs>
      <circle cx="110" cy="110" r="104" fill="none" stroke="rgba(150,170,255,0.25)" />
      <circle cx="110" cy="110" r="88" fill="none" stroke="rgba(120,160,255,0.35)" />
      <circle cx="110" cy="110" r="72" fill="url(#coinFill)" />
      <circle cx="110" cy="110" r="48" fill="none" stroke="rgba(255,255,255,0.35)" />
      <circle cx="110" cy="78" r="4" fill="#eef3ff" />
      <circle cx="138" cy="96" r="4" fill="#d5e4ff" />
      <circle cx="142" cy="128" r="4" fill="#eef3ff" />
      <circle cx="118" cy="148" r="4" fill="#d5e4ff" />
      <circle cx="88" cy="142" r="4" fill="#eef3ff" />
      <circle cx="76" cy="112" r="4" fill="#d5e4ff" />
      <circle cx="90" cy="84" r="4" fill="#eef3ff" />
      <circle cx="110" cy="110" r="7" fill="#f4f7ff" />
    </svg>
  );
}
