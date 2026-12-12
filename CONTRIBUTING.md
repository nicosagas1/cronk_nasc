# Contribuir

Hacen falta Node.js, npm, Git, Aiken y just. Desde la raíz de `cronk`:

```sh
just build
just test
```

## Qué se puede cambiar

- Las reglas del pago viven en el contrato. Si las cambiás, actualizá `spec/escrow.md` y las pruebas en el mismo cambio.
- El código que arma la transacción tiene que seguir el mismo acuerdo. No armes otra regla en la interfaz.
- La interfaz usa el paquete de transacciones. No importes el contrato ni el código de línea de comandos desde el navegador.

## Secretos

No subas credenciales, semillas ni claves. Los archivos de ejemplo no las llevan. Lo que configures en tu máquina queda fuera del repositorio.

## Pruebas

No borres un test que falla. No tapes un error de tipos. Después de tocar el contrato, corré `just build` y `just test`. Después de tocar la interfaz, en `frontend` corré `npm run build`.

## Red

Esta etapa usa solo Preprod. No configures preview, mainnet ni la red local como red de la aplicación. No documentes una dirección, un identificador o una transacción que no hayas visto confirmarse.
