# CRONK_NASC

CRONK es un escrow de ADA en Cardano. Alguien bloquea el pago en un contrato. Hasta el vencimiento, el ADA solo puede ir al beneficiario si se cumple la regla del acuerdo. Después, solo puede volver a quien lo depositó. Ningún servidor decide quién cobra: el estado del dinero es el pago en la cadena.

La idea es simple y, a la vez, exigente. Un pago informal depende de la buena fe de quien tiene las llaves. CRONK escribe las reglas en el ledger para que el importe no se desvíe a otra dirección ni se reescriba el acuerdo a mitad de camino.

## Cómo funciona

1. Conectás una wallet de Cardano.
2. Indicás el importe, la dirección de quien cobra, el vencimiento y la regla.
3. Revisás el resumen y firmás. La firma todavía no es la confirmación.
4. Cuando la transacción entra en un bloque, el ADA queda en el contrato.
5. Antes del vencimiento se libera según la regla. Pasado el plazo, quien depositó puede recuperarlo.

Hay dos formas de cobrar antes del vencimiento:

- **Aprobación.** Quien pagó firma la liberación. Quien cobra no puede forzarla.
- **Código.** Quien presenta el código correcto cobra, y el ADA sale hacia el beneficiario del acuerdo.

La pantalla es una custodia: Dashboard, Crear acuerdo, Mis acuerdos, Libro de operaciones, Expedientes y Red y wallet. Separa el saldo de la wallet del ADA bloqueado en el contrato. Crear un acuerdo tiene cuatro pasos. No muestra el dinero como liberado antes de que la transacción entre en un bloque. El libro y el expediente se pueden descargar en PDF desde el navegador. Ese archivo copia la consulta; no mueve ADA.

La arquitectura, el despliegue, las pruebas y la seguridad están en `docs/` y en [SECURITY.md](SECURITY.md).

## Quién lo hace

Me llamo Nicolás. Soy analista de sistemas y programador, y trabajo como freelance armando sitios, sistemas y herramientas a medida. Mi marca es NASC.

CRONK es mi desafío personal para el hackathon de Cardano. Vine a medirme con algo que no se resuelve con una base de datos ni con un panel de administración: un pago que se sostiene solo en la cadena. Cada pieza —el contrato, la transacción, la wallet, la confirmación en un bloque— fue una chance de aprender de verdad y de subir la vara. Me entusiasma que el ADA no dependa de mí para moverse, y que las dos personas puedan leer la misma regla sin pedirme permiso.

Podés ver el resto de mi trabajo en [mipropiapaginaweb.onrender.com](https://mipropiapaginaweb.onrender.com/).

Ahí están, entre otros, La Casona de Luisa Parrilla, DON FRANCISCO, Zamberlan Turismo y su backoffice, Encamino Viajes, el Programa de Vendedores, Heladería Mocha, Vinoteca, Motors, Motocenter, Taller mecánico, CyberChat y NASC Portfolio.

## Con qué está hecho

- Cardano y Plutus V3.
- Aiken, para el contrato.
- MeshJS, React, TypeScript y Vite, para armar las transacciones y la interfaz.
- Wallets CIP-30: Lace, Eternl, Nami y Typhon.

No hay base de datos. `server/` puede publicar la interfaz y reenviar las consultas a Blockfrost. No firma y no guarda semillas. La red de trabajo es Cardano Pre-production (Preprod), con ADA de prueba.

## Cómo probarlo

Hacen falta Node, npm, Git, Aiken y just.

```sh
just build
cd frontend
npm install
npm run dev
```

`npm run dev` vive en `frontend`. Desde la raíz del repositorio ese script no existe. La interfaz abre en `http://127.0.0.1:5173/`.

El proveedor se configura en `frontend/.env`, a partir de `frontend/.env.example`. `VITE_PROVIDER_URL` queda en `/blockfrost`. La clave va en `BLOCKFROST_PROJECT_ID`, que no lleva prefijo `VITE_` y no entra al JavaScript. La red queda fija en Preprod: Preview, Mainnet y un indexer local se rechazan. Ese archivo no se comparte y no lleva semillas. Las credenciales de una wallet quedan en la extensión, no en este repositorio.

Si la dirección del contrato todavía no recibió ADA, Blockfrost responde que no la encontró. El proxy lo traduce a una lista vacía. El dashboard muestra 0 ADA porque no hay fondos bloqueados.

Para firmar hace falta una wallet CIP-30 en Preprod, con test ADA pedido en el [faucet de Preprod](https://faucet.preprod.play.dev.cardano.org/basic-faucet). El ADA de Preview no sirve. El test ADA se devuelve a `addr_test1vzpwq95z3xyum8vqndgdd9mdnmafh3djcxnc6jemlgdmswcve6tkw`. Esa dirección no es el contrato ni la wallet de quien usa CRONK.

Las pruebas. En PowerShell cada comando va en su propia línea:

```sh
just test
cd frontend
npm run build
```

Qué cubren, y qué todavía depende de una red real, está en [docs/TESTING.md](docs/TESTING.md).

## Estado

El contrato compila. La última corrida registrada del contrato tiene 36 pruebas aprobadas. Off-chain tiene 23, el 12 de diciembre de 2026. Blockfrost de Preprod ya respondió el genesis (network magic `1`). La dirección del contrato no tiene UTxOs. La wallet CIP-30 está en la interfaz, pero en esta máquina no había extensión: no se firmó. Todavía no hay una transacción de CRONK confirmada en un bloque.

`node server/index.mjs` publica la interfaz ya compilada y reenvía `/blockfrost`. No está desplegado en Render.

CRONK usa solo Cardano Pre-production (Preprod). La configuración no ofrece otra red.

La dirección del script se calcula a partir del validador compilado. No es un despliegue: no se envió ninguna transacción de CRONK a esa dirección y no hay ADA bloqueado.

En Preprod es `addr_test1wq5ctm4trphzt4td00v22427lfw0yd08zf2tf5n9jq49x4ggfnw7q`. El hash del script es `2985eeab186e25d56d7bd8a5555efa5cf235e71254b4d265902a5355`. El identificador CIP-30 de esa red es 0. Preview anuncia el mismo número. Las firmas se habilitan solo cuando el genesis del proveedor es el de Preprod y la dirección de la wallet empieza por `addr_test`.

## Enlaces

- [Nicolás — sitio y proyectos](https://mipropiapaginaweb.onrender.com/)
- [Aiken](https://aiken-lang.org)
- [MeshJS](https://meshjs.dev)
- [CIP-30](https://cips.cardano.org/cip/CIP-30)
