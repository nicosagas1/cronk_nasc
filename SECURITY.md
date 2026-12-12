# Seguridad

CRONK deja las reglas del pago en el contrato. La interfaz no autoriza un cobro por su cuenta.

Esta nota no es una auditoría. Las pruebas locales no alcanzan para usar fondos reales.

## Qué cuidar

- La wallet firma en la extensión. No pegues una semilla ni una clave privada en el repositorio, en la interfaz ni en un archivo que se vaya a compartir. `server/` no tiene semilla y no firma.
- La clave de Blockfrost va en `BLOCKFROST_PROJECT_ID`, en `frontend/.env` o en el panel del servicio. No uses `VITE_PROJECT_ID`: Vite la copiaría dentro del JavaScript. El ejemplo no lleva la clave. El log del servidor no la imprime.
- La aplicación está fijada a Preprod. Un indexer local, Preview o Mainnet no es una red alternativa de esta etapa. Una wallet en Mainnet, o cuya dirección no empieza por `addr_test`, no queda conectada.
- El identificador CIP-30 `0` lo anuncian Preview y Preprod. No alcanza para firmar. Hace falta que el genesis del proveedor sea el de Preprod. Si esa lectura falla, las firmas quedan apagadas.
- Lo que queda escrito en el acuerdo es público en la cadena. No pongas datos personales.
- En un acuerdo por código, el secreto se publica cuando se presenta el cobro. La interfaz lo advierte antes de mostrar el campo y antes de firmar esa transacción.
- El historial del navegador es local a ese navegador. No lo comparten otros usuarios. No mueve fondos y no reemplaza los UTxO del contrato.

## Estado

El contrato y la interfaz están implementados para una demostración en Preprod. Blockfrost respondió el genesis de esa red. No hay una transacción de CRONK confirmada en un bloque, no hay un servicio publicado y no se presenta como un sistema auditado para fondos reales.
