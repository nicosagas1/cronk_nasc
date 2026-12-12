# Arquitectura

CRONK es un escrow de ADA. El contrato decide si un pago se puede gastar. La interfaz arma la transacción y la wallet la firma. Ni la interfaz ni un servidor pueden autorizar un cobro que el contrato rechaza.

## Piezas

- **Contrato** (`on-chain/`): las reglas del escrow, en Aiken.
- **Transacciones** (`off-chain/`): arma el bloqueo, la liberación, el cobro y el reembolso.
- **Interfaz** (`frontend/`): React y Vite. Usa el paquete de transacciones, no el código del contrato en directo.
- **Artefacto** (`blueprint/plutus.json`): une el contrato compilado con el resto. Aparece al compilar y no se edita a mano.

La biblioteca de contratos se usa solo para comprobar una firma. El acuerdo, los plazos y el destino son código de CRONK.

No hay servidor ni base de datos. El estado de los fondos es el pago en Cardano. El texto del acuerdo viaja en ese pago.

## Redes

La aplicación usa solo Cardano Preprod. No hay un selector de red: preview, mainnet y un indexer local se rechazan. La demostración es con ADA de prueba.

Preview y Preprod anuncian el mismo identificador CIP-30, el `0`. Ese número no habilita firmas. Antes de consultar el contrato o pedir una firma, la aplicación lee el genesis del proveedor y exige el network magic `1` y el system start de Preprod (`1654041600`). Si el genesis no responde, o responde con Preview o Mainnet, las firmas quedan apagadas y no se muestran UTxO de esa respuesta como acuerdos.

## Proveedor

La integración admite Blockfrost o un endpoint compatible con su API, como Demeter en Preprod. `@meshsdk/core` 2.0.1 no trae cliente de Koios. Una URL de Koios no se puede usar como `VITE_PROVIDER_URL` ni como `DEMETER_API_KEY`: Mesh la trataría como Blockfrost y las consultas fallarían.

El historial de `localStorage` es de este navegador. No es un registro compartido. Los acuerdos abiertos se reconstruyen leyendo la dirección del contrato en Preprod. Un hash se puede consultar aparte: si el UTxO sigue ahí se abre el expediente; si ya fue gastado, se dice y no se firma.
