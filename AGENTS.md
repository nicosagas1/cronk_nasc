# AGENTS.md — CRONK

CRONK es un escrow de ADA en Cardano. El contrato decide si un pago se puede gastar. La interfaz arma la transacción y la wallet la firma.

## Piezas

| Pieza | Dónde |
| --- | --- |
| Contrato | `on-chain/` |
| Transacciones | `off-chain/` |
| Interfaz | `frontend/` |
| Publicación | `server/` |
| Artefacto del contrato | `blueprint/plutus.json` |
| Especificación | `spec/` |
| Red local de pruebas | `devnet/` |

Las carpetas no se importan entre sí. El contrato se publica hacia el resto mediante `blueprint/plutus.json`, que aparece después de compilar. La conexión de red vive en la configuración local y no lleva secretos al repositorio.

`server/` solo reenvía `/blockfrost` a Cardano Preprod y puede servir la interfaz ya compilada. No firma, no guarda una semilla y no tiene base de datos. La clave va en `BLOCKFROST_PROJECT_ID`, nunca en una variable `VITE_` ni en Git.

## Comandos

Desde la raíz, con `just`:

```sh
just build
just test
just clean
```

`just build` compila el contrato y después el código que arma las transacciones. `just test` corre las pruebas locales. La interfaz se construye aparte, dentro de `frontend`. El servidor de publicación se levanta con `node server/index.mjs` después de compilar la interfaz.

## Al cambiar algo

- Leé `spec/escrow.md` antes de tocar el contrato y actualizala en el mismo cambio.
- No edites `blueprint/plutus.json` a mano. Se regenera con `just build`.
- No agregues otro servidor, una base de datos ni claves al repositorio. `server/` no se extiende para firmar ni custodiar semillas.
- No mezcles redes. La demostración es en Preprod, sin fondos reales. Preview y Mainnet se rechazan.
- El identificador CIP-30 `0` no distingue Preview de Preprod. Las firmas siguen apagadas si el genesis del proveedor no es el de Preprod.
- Si el código y la especificación no coinciden, señalo la diferencia en lugar de elegir una en silencio.
- No marques una transacción como confirmada si el proveedor no la vio en un bloque. No inventes un hash.
