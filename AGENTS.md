# AGENTS.md — CRONK

CRONK es un escrow de ADA en Cardano. El contrato decide si un pago se puede gastar. La interfaz arma la transacción y la wallet la firma.

## Piezas

| Pieza | Dónde |
| --- | --- |
| Contrato | `on-chain/` |
| Transacciones | `off-chain/` |
| Interfaz | `frontend/` |
| Artefacto del contrato | `blueprint/plutus.json` |
| Especificación | `spec/` |
| Red local de pruebas | `devnet/` |

Las carpetas no se importan entre sí. El contrato se publica hacia el resto mediante `blueprint/plutus.json`, que aparece después de compilar. La conexión de red vive en la configuración local y no lleva secretos al repositorio.

## Comandos

Desde la raíz, con `just`:

```sh
just build
just test
just clean
```

`just build` compila el contrato y después el código que arma las transacciones. `just test` corre las pruebas locales. La interfaz se construye aparte, dentro de `frontend`.

## Al cambiar algo

- Leé `spec/escrow.md` antes de tocar el contrato y actualizala en el mismo cambio.
- No edites `blueprint/plutus.json` a mano. Se regenera con `just build`.
- No agregues un servidor, una base de datos ni claves al repositorio.
- No mezcles redes. La demostración es en red de pruebas, sin fondos reales.
- Si el código y la especificación no coinciden, señalo la diferencia en lugar de elegir una en silencio.
