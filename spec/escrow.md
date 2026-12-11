# CRONK — escrow de ADA

Especificación del protocolo que reemplaza el ejemplo de gift card del scaffold.

## Actores

- **Depositante.** Dirección fija en el datum. Autoriza `Release` y `Refund`. En `Claim` no firma: el código es la autorización.
- **Beneficiario.** Dirección fija en el datum. Recibe el ADA en una liberación o en un cobro por código. No puede forzar una liberación por aprobación.
- **Contrato.** Un validador de gasto Plutus V3, sin parámetros. Todos los acuerdos comparten su dirección enterprise.

No hay árbitro, comisión ni token propio.

## Activo

Solo lovelace. El datum guarda el importe y el UTxO tiene que contener exactamente ese lovelace, sin otros activos.

## Datum `EscrowDatum`

| Campo | Significado |
| --- | --- |
| `depositor` | Dirección completa (pago y stake) que puede autorizar el gasto y que recibe el reembolso. |
| `beneficiary` | Dirección completa que recibe la liberación. |
| `amount` | Lovelace bloqueado. Mayor que cero e igual al lovelace del UTxO. |
| `deadline` | Instante POSIX en milisegundos. No es un número de slot. |
| `rule` | `Approval { detail }` o `Code { code_hash }`. `detail` es UTF-8 de 1 a 128 bytes. `code_hash` es blake2b-256 de un código de 16 a 128 bytes. Dieciséis bytes es un piso de longitud, no una prueba de que el código sea aleatorio. |

El datum va inline. Un datum por hash no se acepta. Gastar el UTxO lo consume: no se puede reescribir el acuerdo dejando otro output en la dirección del script.

## Redeemer `EscrowAction`

- `Release` (constructor 0). Solo vale con `Approval`.
- `Claim { preimage }` (constructor 1). Solo vale con `Code`, si `blake2b_256(preimage)` es `code_hash`.
- `Refund` (constructor 2).

Cualquier otro constructor no decodifica como `EscrowAction`.

## Autorización

`contracts_library/authorization.is_authorized` sobre la credencial de pago del depositante:

- Clave de verificación: su hash tiene que estar en `extra_signatories`.
- Script: tiene que aparecer un retiro (withdraw-0). La biblioteca solo comprueba que el retiro exista.

La interfaz y el CLI solo firman depositantes de clave. No construyen el withdraw-0.

## Reglas de gasto

Todas tienen que cumplirse:

1. El datum inline decodifica y coincide con el datum del gasto.
2. El valor es solo lovelace y coincide con `amount`.
3. Hay exactamente un input en la dirección del script.
4. No hay ningún output en esa dirección.
5. El rango de validez no está vacío.
6. En `Release` y `Refund`, el depositante está autorizado. En `Claim`, la autorización es el código.
7. Según el redeemer:
   - **Release:** la regla es `Approval`, el detalle mide entre 1 y 128 bytes, el rango está por completo antes de `deadline` y los outputs al beneficiario suman al menos `amount` lovelace.
   - **Claim:** la regla es `Code`, el preimage mide entre 16 y 128 bytes, su blake2b-256 coincide con `code_hash`, el rango está por completo antes de `deadline` y los outputs al beneficiario suman al menos `amount` lovelace. Un código más corto falla aunque el hash coincida.
   - **Refund:** el rango está por completo en o después de `deadline` (`interval.is_entirely_after` sobre `deadline - 1`) y los outputs a la dirección del depositante suman al menos `amount` lovelace. Sirve para las dos reglas, también si el código no se revela.

El límite superior de un rango Plutus V3 es abierto. Por eso la liberación y el reembolso no comparten el milisegundo del vencimiento: ese instante solo admite reembolso.

Pagar «al menos» el importe, y no una igualdad exacta, permite que el cambio del firmante caiga en la misma dirección del depositante durante un reembolso. El excedente es lovelace que el firmante aportó. El ledger conserva el valor y no se puede recrear el escrow.

## Transacciones

- **Crear.** Output a la dirección del script con el datum inline y el lovelace del acuerdo. No gasta el script.
- **Liberar.** Gasta ese único UTxO de un pago `Approval`, paga al beneficiario y exige la firma del depositante. El rango termina en el vencimiento.
- **Cobrar.** Gasta ese único UTxO de un pago `Code`, revela el código y paga al beneficiario. No exige la firma del depositante.
- **Reembolsar.** Gasta ese único UTxO, paga al depositante y exige su firma. El rango empieza en el vencimiento.

La interfaz deja 90 segundos de margen antes del vencimiento para liberar y espera 2 minutos después para reembolsar, para que Mesh no arme un `valid from` posterior a la punta del nodo. Esos márgenes no sustituyen las reglas del validador.

## Invariantes

- El beneficiario del datum es el único destino válido de una liberación.
- El depositante del datum es el único destino válido de un reembolso.
- Nadie cambia las condiciones sin gastar el UTxO, y gastarlo no puede recrearlo.
- Un mismo UTxO no se gasta dos veces: el ledger lo impide y el validador además rechaza dos inputs en su dirección.
