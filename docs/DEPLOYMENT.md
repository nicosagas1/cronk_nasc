# Despliegue

La dirección del contrato sale del código compilado. El script viaja cuando alguien gasta el pago. Por eso una dirección calculada en local no demuestra que haya ADA bloqueado: hace falta una transacción confirmada en esa red.

En esta entrega no se envió ninguna transacción a una red pública. No hay fondos reales.

## Cómo probarlo en preprod

1. Partí del archivo de ejemplo de la interfaz y dejá la red en preprod.
2. Completá el dato del proveedor en un archivo local. Ese archivo no se comparte.
3. Levantá la interfaz, conectá una wallet de prueba y creá el escrow.
4. Anotá el identificador que muestra la pantalla recién cuando la transacción figura confirmada.

No uses una wallet de mainnet. No guardes semillas ni claves en el repositorio. No mezcles la red local de pruebas con preprod.

## Red local

La red de desarrollo del proyecto no corre en este Windows. No se levantó y no se simuló una transacción.

## Mainnet

El código puede armar una dirección de mainnet. Este proyecto no está desplegado ahí y no debe probarse con fondos reales.
