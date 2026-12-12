# Despliegue

La dirección del contrato sale del código compilado. El script viaja cuando alguien gasta el pago. Por eso una dirección calculada en local no demuestra que haya ADA bloqueado: hace falta una transacción confirmada en Preprod.

En esta entrega no se envió ninguna transacción a una red pública. No hay fondos reales.

CRONK usa solo Cardano Pre-production (Preprod). La interfaz, el CLI y los archivos de entorno rechazan preview, mainnet y un indexer local.

## Cómo probarlo en Preprod

1. Partí de `frontend/.env.example`. `VITE_CARDANO_NETWORK` queda en `preprod`.
2. En `frontend/.env`, que no se comparte, completá `BLOCKFROST_PROJECT_ID` y dejá `BLOCKFROST_BASE_URL` en la API de Blockfrost de Preprod. `VITE_PROVIDER_URL` queda en `/blockfrost`. La clave no va en una variable `VITE_`. Koios no entra: esta versión de Mesh no tiene cliente de Koios.
3. Levantá la interfaz, conectá una wallet de Preprod y creá el escrow.
4. Anotá el identificador que muestra la pantalla recién cuando la transacción figura confirmada.

## Publicar sin la clave en el navegador

`server/index.mjs` sirve la interfaz compilada y reenvía `/blockfrost` a Blockfrost de Preprod. El proceso no tiene semilla y no firma. La clave se lee de `BLOCKFROST_PROJECT_ID` o, en local, de `frontend/.env`.

```sh
npm run build --prefix off-chain
npm run build --prefix frontend
node server/index.mjs
```

`render.yaml` describe el mismo arranque. `BLOCKFROST_PROJECT_ID` se carga en el panel de Render, no en el repositorio. Este archivo no afirma que el servicio ya esté desplegado.

El test ADA del faucet de Preprod se devuelve a `addr_test1vzpwq95z3xyum8vqndgdd9mdnmafh3djcxnc6jemlgdmswcve6tkw`. Esa dirección no es el contrato ni la wallet.

No guardes semillas ni claves en el repositorio.

## Red local

La red de desarrollo del proyecto no corre en este Windows. No se levantó y no se simuló una transacción. Si `INDEXER_URL` queda escrito en `.env`, el CLI lo rechaza y sigue en Preprod solo cuando ese valor está vacío.

## Mainnet

Esta etapa no configura mainnet. El proveedor y la wallet tienen que ser de Preprod.
