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

Cada entorno tiene su propia configuración local. No se mezclan la red de desarrollo, preprod y mainnet. El proveedor público previsto es Blockfrost, o uno compatible con él. La demostración es en preprod, con ADA de prueba.
