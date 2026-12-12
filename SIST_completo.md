# CRONK — sistema completo

Escrow de ADA en Cardano. Una persona bloquea lovelace en un contrato Aiken. El validador decide si ese UTxO se puede gastar. La interfaz y cualquier servidor no autorizan el cobro.

Este documento describe el sistema tal como está en el repositorio. No hay transacción de despliegue. No hay fondos bloqueados en preview, preprod ni mainnet. No hay equipo declarado.

## Qué hace

Dos personas acuerdan un pago. El depositante bloquea ADA en la dirección del script. El datum fija quién paga, quién cobra, cuánto, hasta cuándo y la regla.

Antes del vencimiento el ADA sale solo hacia el beneficiario, y solo si se cumple la regla. A partir del vencimiento el ADA vuelve solo al depositante, y solo si el depositante autoriza el reembolso.

No hay árbitro, comisión, token propio, stablecoin, base de datos ni IPFS. El estado de los fondos es el UTxO. `server/` puede publicar la interfaz y reenviar Blockfrost. No decide un cobro y no firma.

## Reglas de cobro

El validador comprueba dos reglas. Las dos viven en el datum.

**Aprobación del pagador.** El campo es un texto de 1 a 128 bytes. Describe el acuerdo. No prueba un hecho externo. Antes del vencimiento, la liberación exige la firma del depositante. El beneficiario no puede forzarla.

**Código de cobro.** El datum guarda el blake2b-256 del código, no el código. El preimage tiene que medir entre 16 y 128 bytes. Dieciséis bytes es el largo de un valor de 128 bits; el contrato no puede saber si esos bytes salieron de un generador aleatorio. La interfaz genera 16 bytes con `crypto.getRandomValues` y los muestra como 32 caracteres hex. Una palabra corta no pasa. Quien presenta el preimage correcto antes del vencimiento cobra, también desde otra wallet. Esa operación no pide la firma del depositante: el código es la autorización. El ADA igual solo puede ir al beneficiario del datum. El código viaja en la transacción y deja de ser secreto. No demuestra un hecho del mundo; demuestra que quien cobra conoce el secreto que eligió el pagador.

En las dos reglas, el reembolso posterior al vencimiento exige la firma del depositante y paga a su dirección, aunque el código nunca se revele.

## Datum

Tipo `EscrowDatum`, inline en el UTxO. Un datum por hash se rechaza. Un datum ausente se rechaza.

| Campo | Contenido |
| --- | --- |
| `depositor` | Dirección Shelley completa (pago y stake). Recibe el reembolso y autoriza liberación y reembolso. |
| `beneficiary` | Dirección Shelley completa. Único destino de la liberación y del cobro por código. |
| `amount` | Lovelace bloqueado. Mayor que cero e igual al lovelace del UTxO. |
| `deadline` | Instante POSIX en milisegundos. No es un número de slot. |
| `rule` | `Approval { detail }` o `Code { code_hash }`. |

Gastar el UTxO lo consume. El validador prohíbe dejar otro output en la dirección del script, así que el acuerdo no se reescribe.

## Redeemers

| Acción | Constructor | Cuándo pasa |
| --- | --- | --- |
| `Release` | 0, sin campos | Regla `Approval`, detalle de 1 a 128 bytes, rango de validez entero antes del vencimiento, lovelace al beneficiario, firma del depositante. |
| `Claim { preimage }` | 1, bytes del código | Regla `Code`, preimage de 16 a 128 bytes, `blake2b_256(preimage)` igual al hash de 32 bytes, rango entero antes del vencimiento, lovelace al beneficiario. Sin firma del depositante. Un código más corto falla aunque el hash coincida. |
| `Refund` | 2, sin campos | Cualquiera de las dos reglas. Rango entero en o después del vencimiento. Lovelace al depositante. Firma del depositante. |

Cualquier otro constructor no decodifica como acción.

El rango de Plutus V3 es semiabierto: el límite superior no entra. La liberación exige que el rango quede por completo antes de `deadline`. El reembolso exige que quede por completo después de `deadline - 1`. El milisegundo del vencimiento solo admite reembolso. Un rango vacío se rechaza. Una liberación sin tope superior se rechaza.

El pago al beneficiario o al depositante es «al menos» el importe, no una igualdad exacta. En un reembolso el cambio del firmante puede caer en la misma dirección del depositante. El excedente es lovelace que el firmante aportó. Hay un solo input en la dirección del script y el ledger conserva el valor.

Otros rechazos que el validador ya prueba: pagar a otra dirección, pagar de menos, datum cuyo importe no coincide con el UTxO, activos nativos, datum de gasto distinto del inline, dos inputs en el script, el mismo UTxO referenciado dos veces, firma de un tercero, código incorrecto, código de menos de 16 bytes aunque el hash coincida, cobrar un pago de aprobación, liberar por firma un pago con código, cobrar después del vencimiento, reembolsar antes del vencimiento.

La autorización de firma usa `contracts_library/authorization.is_authorized` sobre la credencial de pago del depositante. Para una clave, el hash tiene que estar en los firmantes. Para un script, la biblioteca solo comprueba que exista un retiro. La interfaz no construye ese retiro y rechaza depositantes script. Las direcciones pointer no están soportadas.

## Identificadores del código actual

Salen del hash double-CBOR. El test `off-chain/src/contract.test.ts` los fija. No son una transacción.

| Dato | Valor |
| --- | --- |
| Hash del script | `2985eeab186e25d56d7bd8a5555efa5cf235e71254b4d265902a5355` |
| Dirección enterprise en Preprod | `addr_test1wq5ctm4trphzt4td00v22427lfw0yd08zf2tf5n9jq49x4ggfnw7q` |
| Faucet de Preprod, solo para devolver test ADA | `addr_test1vzpwq95z3xyum8vqndgdd9mdnmafh3djcxnc6jemlgdmswcve6tkw` |
| Policy id | No existe. Es un validador de gasto. |
| Transacción de despliegue | Ninguna. No se envió. |

La aplicación solo abre Preprod. La dirección del script es enterprise, identificador de red 0. Preview anuncia el mismo identificador; no hay configuración para conectarse ahí. La dirección del faucet no es la del contrato ni la de la wallet. Este hash reemplaza al anterior `5d27da64836b0d7ea7eaf878a1bd1d8bd3cb973f5beafa272a696634`: el validador pasó a exigir 16 bytes en el código de cobro. La dirección vieja, `addr_test1wpwj0knysd4s6l48atu83gdark9a8juh8ad747389f5kvdqnkj7nl`, no es este contrato. Los UTxO de una dirección anterior no se mueven solos.

El script no está parametrizado. Todos los acuerdos de esta versión comparten una dirección. Cada pago es un UTxO distinto, con su propio datum.

## Arquitectura

```text
frontend (React 19, TypeScript, Vite 6)
    pide /blockfrost
    importa el paquete cronk-off-chain
        MeshJS @meshsdk/core 2.0.1
        lee UTxOs y arma transacciones
server
    agrega el encabezado project_id y reenvía a Blockfrost de Preprod
    no firma
on-chain (Aiken v1.1.24, stdlib v4.0.0, Plutus V3)
    validators/escrow.ak
    lib/cronk/rules.ak
    contracts-library-aiken v0.2.0
blueprint/plutus.json
```

El frontend no importa `on-chain/`. El paquete off-chain lleva el blueprint. Vite sustituye `crypto` y `stream` de Node con `vite-plugin-node-polyfills` porque Mesh los importa. En desarrollo, Vite escucha en `127.0.0.1:5173` y hace el mismo reenvío. `server/index.mjs` hace ese reenvío cuando la interfaz se publica. La clave no va en el JavaScript.

`localStorage` (`cronk.txs.v1`) guarda, solo en este navegador, el hash, el tipo de operación, la red si se conocía y si el proveedor ya la vio en un bloque. No es un registro compartido entre usuarios. No guarda la semilla ni el código de cobro. Esa lista no mueve fondos. Los acuerdos abiertos se reconstruyen desde los UTxO del contrato. Un UTxO gastado desaparece de esa consulta. Si el pago que estaba abierto ya no está, la pantalla avisa que otra transacción pudo consumirlo.

`spec/giftcard.md` es el ejemplo del scaffold. No describe CRONK. La especificación del protocolo está en `spec/escrow.md`.

## Off-chain

El módulo Mesh construye cuatro operaciones.

**Crear.** Output a la dirección del script, datum inline, lovelace del acuerdo. La interfaz pide al menos 2 ADA. Antes de armar la transacción lee el bloque actual y `coinsPerUtxoSize`, y calcula el mínimo del output con `minCoin` de Mesh: `(160 + tamaño) * coinsPerUtxoSize`. Si el datum pide más que el importe, no se arma la transacción. 2 ADA no se toma como mínimo universal.

**Liberar.** Solo si la regla es aprobación. Gasta el UTxO, paga al beneficiario, redeemer `Release`, validez hasta el vencimiento, firma del depositante.

**Cobrar.** Solo si la regla es código y el texto mide entre 16 y 128 bytes. Comprueba el hash en el cliente y en el contrato. Paga al beneficiario. No pide la firma del depositante. Otra wallet puede enviarlo.

**Reembolsar.** Paga al depositante, redeemer `Refund`, validez desde el vencimiento, firma del depositante.

**Consultar.** `listEscrows` lee los UTxO de la dirección y decodifica el datum. Los que no decodifican se ignoran.

**Confirmar.** `confirm` espera a que el proveedor vea la transacción en un bloque. El plazo de espera es 180 segundos, con consulta cada 3 segundos. Enviar la transacción no es confirmarla. Si el tiempo se acaba, el error dice que no está confirmada y el historial local queda sin la marca de bloque.

**Errores de armado.** `explainTxError` traduce los códigos de Mesh. Sin collateral, sin ADA para la comisión, con el output bajo el mínimo, con un script que no evalúa, con un UTxO que ya no está o con el proveedor caído, la operación queda en fallida. Una firma que la wallet rechaza tampoco se marca como enviada.

La interfaz separa cinco momentos: preparando la transacción, esperando la firma, enviada, confirmada en un bloque y fallida. El texto de bloqueado, liberado, cobrado o reembolsado aparece solo en la fase confirmada. La firma y el envío dicen que los fondos no se movieron.

Márgenes de la aplicación, no del validador: la liberación se arma como máximo 90 segundos antes del vencimiento (`RELEASE_LEAD_MS`). El reembolso se habilita 2 minutos después (`REFUND_LAG_MS`). Crear exige que el vencimiento quede al menos 90 segundos en el futuro. Dentro de esa ventana los botones se apagan. El contrato sigue usando el vencimiento exacto.

El reloj que ve el validador son milisegundos POSIX del rango de validez. Mesh convierte esos milisegundos a slots con el reloj de la red. El contrato no recibe slots.

El CLI, desde `off-chain`, con una red de prueba y `off-chain/.env.local`:

```sh
npx tsx src/cli.ts create code addr_test1... 5000000 1800000000000 <codigo-de-al-menos-16-bytes>
npx tsx src/cli.ts create approval addr_test1... 5000000 1800000000000 "Entrega aceptada"
npx tsx src/cli.ts claim <tx-hash> <indice> <codigo>
npx tsx src/cli.ts release <tx-hash> <indice>
npx tsx src/cli.ts refund <tx-hash> <indice>
npx tsx src/cli.ts list
```

`list`, `status` y `address` no piden semilla. `list` usa `BLOCKFROST_PROJECT_ID` de `frontend/.env` o de `off-chain/.env.local`. El 12 de diciembre de 2026 esa consulta respondió que no hay escrows en la dirección del script. Crear, liberar, cobrar y reembolsar imprimen «enviada, todavía sin confirmar» y, si el proveedor ve el bloque, «confirmada». Sin `MNEMONIC` se niegan a firmar y no imprimen una semilla. La semilla vive en `off-chain/.env.local`, que está en `.gitignore`. El navegador no la lee.

## Interfaz

Tema oscuro de custodia. La menta marca el ADA del contrato y el cian el saldo de la wallet. Barra lateral en computadora: Dashboard, Crear acuerdo, Mis acuerdos, Libro de operaciones, Expedientes y Red y wallet. En el celular hay una barra inferior. El libro y cada expediente se descargan como PDF armado en el navegador. El PDF no mueve fondos. Si el UTxO sigue en el contrato, el PDF dice que el bloqueo ya estaba en un bloque y que el contrato todavía no lo gastó.

**Dashboard.** El saldo de la wallet y el ADA bloqueado en el contrato son cifras distintas. Si no hay consulta válida, el bloqueado muestra un guion, no un cero. Liberados, reembolsados y pendientes de confirmación salen de `localStorage` de este navegador y están aparte de los acuerdos de la cadena.

**Crear acuerdo.** Cuatro pasos: participantes, condiciones, revisión y confirmación. El depositante es la dirección de cambio de la wallet. En un pago con código, el aviso de que el código se publica al cobrar está encima del campo. Revisar solo se habilita si el importe es al menos 2 ADA, la dirección es Shelley, el vencimiento queda al menos un minuto y medio en el futuro, el detalle mide entre 1 y 128 bytes y el código mide entre 16 y 128. Firmar sigue apagado sin wallet de prueba y sin genesis de Preprod.

**Mis acuerdos.** La lista sale de los UTxO del contrato, no de `localStorage`. Se puede filtrar por hash, beneficiario, activos o vencimiento, y reconstruir un acuerdo por el hash de la transacción.

**Libro.** Historial de este navegador, con búsqueda y filtros. Reconciliar marca una fila solo si el proveedor ya ve el hash dentro de un bloque.

**Expediente.** Importe, partes, vencimiento, regla, dirección del contrato y hash de creación. La línea de tiempo de un UTxO visible marca creado, enviado y confirmado. La operación que gasta ese UTxO espera su propio bloque. En un acuerdo por código, el campo de cobro no aparece hasta aceptar que el secreto va a quedar público.

**Red y wallet.** La red mostrada es Preprod y no se puede cambiar. Muestra si el proveedor está configurado, la dirección y el hash del script, y la dirección del faucet solo como referencia para devolver test ADA. No guarda claves. «Lista para firmar» exige genesis de Preprod, identificador CIP-30 `0` y una dirección `addr_test`.

**Wallet.** CIP-30 con `BrowserWallet` de Mesh. Detecta las extensiones instaladas. Al pulsar el nombre pide permiso, lee la dirección de cambio, el saldo en ADA y el identificador de red. Mainnet, o una dirección que no empieza por `addr_test`, no deja sesión. El identificador `0` también lo anuncia Preview: sin el genesis de Preprod no se firma. Desconectar olvida la sesión en la página. No se guardan semilla ni clave privada. Lace, Eternl, Nami y Typhon usan esta API cuando la extensión la expone. En las pruebas de esta máquina no había extensión: no se firmó.

## Entorno

Tres archivos de ejemplo. No se mezclan.

| Archivo | Para qué |
| --- | --- |
| `.env` de la raíz | `CARDANO_NETWORK=preprod`. El indexer está vacío. Otro valor de red se rechaza. Sin secretos. |
| `.env.example` de la raíz | El ejemplo documentado: `CARDANO_NETWORK=preprod`. No hay una opción de preview, mainnet ni devnet. |
| `off-chain/.env.example` | `BLOCKFROST_PROJECT_ID`, `BLOCKFROST_BASE_URL`, `DEMETER_API_KEY` opcional y `MNEMONIC` para firmar. Se copia a `off-chain/.env.local`. |
| `frontend/.env.example` | `VITE_CARDANO_NETWORK=preprod`, `VITE_PROVIDER_URL=/blockfrost` y `BLOCKFROST_PROJECT_ID` vacío. Se copia a `frontend/.env`. Ninguna variable `VITE_` lleva la clave ni una semilla. |

El navegador llama a `/blockfrost`. Vite, en desarrollo, y `server/index.mjs`, al publicar, agregan el encabezado `project_id` y hablan con `https://cardano-preprod.blockfrost.io/api/v0`. `@meshsdk/core` 2.0.1 no trae cliente de Koios. Una URL de Koios no reemplaza esa base.

Si `VITE_PROVIDER_URL` no es `/blockfrost`, o si `VITE_PROJECT_ID` tiene valor, la interfaz no consulta el contrato. En ese estado el ADA bloqueado muestra un guion.

## Cómo se ejecuta

Hacen falta Node, npm, Git, Aiken y just. En esta máquina: Node v22.14.0, npm 11.17.0, Git 2.51.0.windows.2, Aiken v1.1.24, just 1.59.0. En Windows, just usa el `sh` de Git.

```sh
just build
just test
cd frontend
npm install
npm run build
npm run dev
```

`just build` compila Aiken, deja `blueprint/plutus.json` y compila la librería off-chain. `npm run dev` abre `http://127.0.0.1:5173/`.

## Qué se probó en esta máquina

`just test` ejecutó el contrato y Mesh.

- Aiken: la última corrida registrada del contrato fue 36 pruebas, 36 pasaron, 0 fallaron. No se volvió a ejecutar al conectar Blockfrost. Incluyen liberación válida, reembolso válido, cobro por código sin firma del pagador, código de menos de 16 bytes, destino incorrecto, importe incorrecto, datum distinto, firma ausente, plazos y redeemers inválidos. Los casos negativos están escritos como `test … fail`.
- Vitest, el 12 de diciembre de 2026: `off-chain/src/contract.test.ts`, 23 pasaron. Cubren la dirección, el hash double-CBOR, el datum, las ventanas de liberación, cobro y reembolso, el código aleatorio, el mínimo de ADA, el rechazo de Preview y Mainnet, el genesis de Preprod y los textos de fase.
- Integración con devnet: 1 prueba omitida. No hay `INDEXER_URL`. No es un resultado aprobado. Yaci DevKit 0.12 corre en Linux x64 y macOS arm64. En esta máquina no hay Docker, WSL no tiene distribución y no se instaló Yaci. No se simuló la transacción. `CARDANO_INIT_REQUIRE_DEVNET` no estaba definido.
- Frontend: `npm run build` terminó bien (`tsc` y Vite). El aviso de chunks grandes viene de Mesh. La firma CIP-30 no se hizo: no había extensión.

No hay suite automática de interfaz. En el navegador de desarrollo se cargó `http://127.0.0.1:5173/`. `addr_not_real` dejó Revisar y firmar deshabilitado con el error de dirección Shelley. Generar 128 bits escribió 32 caracteres hex y el botón de revisar siguió apagado hasta completar importe, dirección y vencimiento. No había extensión CIP-30, así que no se firmó. Los mensajes de collateral, comisión y evaluación se probaron como texto en Vitest, no contra una wallet.

`npm audit` se ejecutó el 10 de diciembre de 2026. `frontend`: 12 avisos (6 bajos, 4 moderados, 2 altos, 0 críticos), por `undici` dentro de Mesh y por `elliptic` en el polyfill. `off-chain`: 12 avisos (7 moderados, 3 altos, 2 críticos); los críticos están en `vitest` y `tinypool`, de desarrollo. No se bajó Mesh a 1.7.9. El detalle está en `SECURITY.md`. Pasar estas pruebas no es una auditoría de producción.

## Qué falta para una prueba en Preprod

1. Copiar `frontend/.env.example` a `frontend/.env`.
2. Dejar `VITE_CARDANO_NETWORK=preprod` y `VITE_INDEXER_URL` vacío. Otro valor de red se rechaza.
3. Dejar `VITE_PROVIDER_URL=/blockfrost` y poner la clave solo en `BLOCKFROST_PROJECT_ID`, no en una variable `VITE_`.
4. `npm run dev` en `frontend`.
5. Conectar una wallet de preprod con ADA de testnet.
6. Crear el escrow, copiar el código si la regla es código, y esperar la palabra confirmada.

Esa transacción, ya dentro de un bloque, es el primer ancla real. Su hash se lee de la interfaz o del proveedor. No se inventa aquí. El CLI puede firmar lo mismo si `off-chain/.env.local` tiene `MNEMONIC` de una wallet de prueba de Preprod. `list` ya consulta Blockfrost sin esa semilla.

Mainnet no se usa. El código sabe calcular su dirección. No hay que probarlo con fondos reales.

## Límites actuales

- El depositante de una aprobación puede no firmar y, pasado el vencimiento, recuperar el ADA.
- Quien conoce el código puede cobrar antes del vencimiento. El destino sigue siendo el beneficiario.
- No hay oráculo ni árbitro.
- El piso de 2 ADA es de la interfaz. El mínimo del ledger se calcula al preparar la transacción. Los márgenes de 90 segundos y 2 minutos también son de la aplicación.
- La conversión de milisegundos POSIX a slots la hace Mesh con el reloj de la red. No se ejecutó esa conversión contra un nodo.
- El historial de operaciones ya gastadas es de este navegador.
- Dos personas pueden intentar gastar el mismo UTxO. Entra una transacción. La otra falla y hay que volver a consultar.
- El datum es público: direcciones, importe, vencimiento, el texto de una aprobación o el hash del código. El código en claro aparece solo cuando alguien lo presenta para cobrar.
- No hay tesorería ni actualización del script. Cambiar el validador crea otra dirección.
- No hay un servicio publicado en Render ni una transacción de CRONK en Preprod. `render.yaml` describe el arranque. La clave se carga en el panel.
- El pitch de `docs/PITCH.md` y `docs/PITCH.pdf` se titula CRONK - NASC. Describe un modelo comercial futuro. El validador de esta versión no cobra comisión.
- El README y el resto de la documentación de producto están en español.

## Dónde está cada cosa

```text
on-chain/validators/escrow.ak      validador de gasto
on-chain/lib/cronk/rules.ak        reglas y 36 pruebas
on-chain/lib/helpers.ak            datos de prueba
blueprint/plutus.json              artefacto CIP-57
off-chain/src/contract.ts          crear, liberar, cobrar, reembolsar, confirmar
off-chain/src/datum.ts             datum, redeemers, código aleatorio y mínimo de ADA
off-chain/src/errors.ts            collateral, comisión, evaluación, UTxO gastado y espera sin bloque
off-chain/src/phase.ts             textos de preparando, firma, enviada, confirmada y fallida
off-chain/src/chain.ts             redes y proveedor
off-chain/src/cli.ts               línea de comandos
frontend/src/App.tsx               interfaz
frontend/src/styles.css            tema
frontend/src/history.ts            historial local
server/index.mjs                   publica la interfaz y reenvía Blockfrost
render.yaml                        descripción del servicio, sin la clave
docs/ARCHITECTURE.md
docs/DEPLOYMENT.md
docs/TESTING.md
docs/PITCH.md                      pitch CRONK - NASC
docs/PITCH.pdf                     la misma nota, para imprimir
SECURITY.md
spec/escrow.md
README.md                          descripción del producto
```
