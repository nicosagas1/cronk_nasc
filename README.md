# CRONK

CRONK es un escrow de ADA en Cardano. Alguien bloquea el pago en un contrato. Hasta el vencimiento, el ADA solo puede ir al beneficiario si se cumple la regla del acuerdo. Después, solo puede volver a quien lo depositó. No hay un servidor decidiendo quién cobra: el estado del dinero es el pago en la cadena.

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

La pantalla separa preparar la transacción, esperar la firma, enviarla, verla en un bloque y, si algo falla, decirlo. No muestra el dinero como liberado antes de esa confirmación.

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

No hay backend ni base de datos. La red de trabajo prevista es preprod, con ADA de prueba. No uses fondos reales ni mainnet.

## Cómo probarlo

Hacen falta Node, npm, Git, Aiken y just.

```sh
just build
cd frontend
npm install
npm run dev
```

La interfaz abre en `http://127.0.0.1:5173/`.

La red y el proveedor se configuran en un archivo local, a partir del ejemplo de la interfaz. Ese archivo no se comparte y no lleva semillas ni claves privadas. Las credenciales de una wallet quedan en la extensión, no en este repositorio.

Las pruebas:

```sh
just test
cd frontend && npm run build
```

Qué cubren, y qué todavía depende de una red real, está en [docs/TESTING.md](docs/TESTING.md).

## Estado

El contrato compila y las pruebas locales pasan. Todavía no hay una transacción confirmada en preprod ni una interfaz publicada. Calcular la dirección del contrato no significa que haya ADA bloqueado.

## Enlaces

- [Nicolás — sitio y proyectos](https://mipropiapaginaweb.onrender.com/)
- [Aiken](https://aiken-lang.org)
- [MeshJS](https://meshjs.dev)
- [CIP-30](https://cips.cardano.org/cip/CIP-30)
