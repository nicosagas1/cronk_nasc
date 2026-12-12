# Plan único de rediseño y mejoras

Este documento es la única lista de trabajo visual y de producto. El siguiente cambio de interfaz lo sigue entero. No abre otro rediseño en paralelo.

CRONK ya es un escrow de ADA en Preprod: el contrato decide el gasto, la librería arma la transacción y la wallet la firma. El trabajo que falta es que eso se vea y se opere como una plataforma de custodia, y que las cuatro operaciones queden probadas en Preprod. No es rehacer el protocolo.

## Límites

- No se modifica `on-chain/`, el datum, los redeemers ni `spec/escrow.md`, salvo que el código y la especificación ya no coincidan. En ese caso se señala la diferencia. No se elige una en silencio.
- No se edita `blueprint/plutus.json` a mano.
- No se agrega servidor, base de datos, selector de red ni otra red. La aplicación queda en Preprod.
- La dirección del faucet sigue siendo solo la referencia para devolver test ADA. No es la wallet ni el contrato.
- No se firma si el genesis del proveedor no es el de Preprod. El identificador CIP-30 `0` no alcanza.
- El saldo de la wallet y el ADA bloqueado en el contrato siguen en cifras distintas. Un guion no es cero.
- El libro de `localStorage` sigue siendo de este navegador. Los acuerdos abiertos salen de los UTxO del contrato.
- En un acuerdo por código, el campo de cobro no aparece antes del aviso de que la transacción publica el secreto.
- No se inventa un hash de Preprod. Una prueba local o una compilación no cierran la etapa técnica.

## Lo que ya está y no se rehace

La navegación queda en seis secciones: Dashboard, Crear acuerdo, Mis acuerdos, Libro de operaciones, Expedientes, Red y wallet. Crear sigue en cuatro pasos: participantes, condiciones, revisión y confirmación. El depositante es la dirección de cambio de la wallet, no un campo escrito a mano.

Las reglas de la pantalla siguen las del contrato. Aprobación: el depositante libera hacia el beneficiario antes del vencimiento. Código: quien presenta el código correcto cobra, y el ADA solo va al beneficiario. Reembolso: desde el vencimiento, con la firma del depositante. El piso de la interfaz es 2 ADA. La liberación pide margen y el reembolso espera el retardo que ya calcula la librería.

También quedan el aviso del código, la lectura del genesis, los estados de recuperación, la reconstrucción por hash, los filtros del libro y de los acuerdos, el PDF del expediente y del libro, y el CLI que imprime estado y dirección sin semilla.

## Cómo se ve hoy, pantalla por pantalla

### Dashboard

Muestra dos cifras grandes: el saldo que reporta la wallet y el ADA que el proveedor ve en el contrato. Debajo hay cuatro contadores y las últimas transacciones de este navegador.

El problema visual es que «Liberados», «Reembolsados» y «Pendientes de confirmación» usan la misma tarjeta que «Acuerdos activos». Las tres primeras salen de `localStorage`. La cuarta sale de la cadena. Un lector las toma por el mismo libro.

Se mantiene la separación wallet / contrato y el texto de que el historial local no lo ve otro usuario. Se cambia la jerarquía: la custodia en cadena queda arriba; el cuaderno de este navegador queda en un bloque aparte, con ese nombre. No se agregan gráficos ni cifras de ejemplo.

### Crear acuerdo

Los cuatro pasos, las dos modalidades y la revisión de escenarios ya explican la regla antes de firmar. El aviso del código está encima del campo. La firma permanece apagada sin genesis de Preprod.

Se mantiene ese orden y esas validaciones: dirección Shelley, importe con punto o coma y hasta 6 decimales, piso de 2 ADA, vencimiento al menos un minuto y medio adelante, detalle de 1 a 128 bytes o código de 16 a 128. Se cambia la presentación del paso activo y de los errores, para que el problema quede junto al campo y el botón de firma no compita con el aviso de red. No se agregan partes, comisiones ni un árbitro que el contrato no tiene.

### Mis acuerdos

La lista se reconstruye desde la dirección del contrato. Un hash de 64 hex se consulta aparte. Con acuerdos en pantalla se puede filtrar por hash, beneficiario, activos o vencimiento alcanzado.

Se mantiene esa fuente. No se mezcla con `localStorage`. Con la lista vacía, el estado vacío tiene que decir por qué: sin proveedor, genesis todavía no verificado, o el contrato no tiene UTxO. No se muestra un cero como si se hubiera consultado.

### Libro de operaciones

Busca y filtra las transacciones de este navegador y puede reconciliar las pendientes contra un bloque de Preprod. El PDF exporta esa vista.

Se mantiene el aviso de que no es un registro compartido. La tabla tiene que leerse como un extracto: acción, hash, estado, fecha, importe y beneficiario cuando exista. «Reconciliar» no confirma una fila si el proveedor no devolvió el bloque.

### Expedientes

Muestra importe bloqueado, depositante, beneficiario, vencimiento, tipo, hash del código o detalle, dirección del contrato y hash de creación. La línea de tiempo de un UTxO visible es creado, enviado y confirmado. «Operación finalizada» espera la transacción que gasta ese UTxO. El cobro con código exige el aviso antes de revelar el secreto. El PDF describe ese mismo UTxO y no dice que el bloqueo sigue pendiente.

Se mantiene esa lectura. La acción que el contrato permite ahora es el botón principal. Las otras quedan visibles y apagadas, con el motivo que ya devuelve `describeAction`. No se inventa la fecha de creación: no está en el datum.

### Red y wallet

Conecta y desconecta Lace, Eternl, Nami o Typhon. Muestra el saldo de la extensión, el proveedor, el hash y la dirección calculada del script, y la referencia del faucet. «Lista para firmar» solo aparece si la wallet está en el identificador 0 y el genesis ya es el de Preprod. Desconectar no borra una transacción que ya fue enviada y sigue sin bloque.

Se mantiene eso. No se guarda la semilla ni la clave del proveedor en la interfaz. No aparece un selector de red.

## Tres capas, en este orden

### 1. Visual

Una sola pasada de `frontend/src/styles.css` y del marcado que ya existe en `frontend/src/App.tsx`. Misma navegación, mismos datos.

- Una escala de tipo. El importe bloqueado es la cifra mayor de cada pantalla. El saldo de la wallet no usa ese mismo acento.
- Menta para lo que está en el contrato. Cian para la wallet. Ámbar para vencimiento o espera de bloque. El rojo solo para un rechazo o una firma apagada.
- Un botón primario por vista. El resto es secundario. Desconectar y reembolsar no se ven como la acción de cobrar.
- Tablas con el mismo encabezado y las mismas pastillas de estado en Dashboard, acuerdos, libro y expediente.
- El tema oscuro se queda. No se reemplaza por un panel genérico ni se agregan módulos.

### 2. Funcional

Cada operación usa el mismo vocabulario en la pastilla, el expediente, el PDF y el error.

| Momento | Texto |
| --- | --- |
| Sin proveedor o sin genesis | Firmas apagadas. No hay consulta válida al contrato. |
| Wallet cerrada o conexión rechazada | Wallet desconectada. No se firmó. |
| Armando o esperando la firma | Operación en curso. |
| Enviada, bloque todavía no visto | Enviada, sin confirmar. No firmar otra vez. |
| UTxO visible en el contrato | Bloqueo confirmado. |
| Plazo del datum cumplido | Vencimiento alcanzado. |
| UTxO ya consumido | UTxO ya gastado. |
| Entró en un bloque | Confirmada en un bloque. |

No se agrega un estado nuevo en el contrato. Si un mensaje y `classifyFailure` no coinciden, se corrige el texto de la interfaz. La actualización silenciosa cada 45 segundos, con la pestaña visible y el genesis ya verificado, se conserva. Un fallo de esa consulta no se presenta como un rechazo de firma.

### 3. Técnica

Esta capa no empieza con un cambio de código. Empieza cuando haya un proyecto Blockfrost de Preprod, o un endpoint compatible, en `frontend/.env`, y una wallet de Preprod con test ADA. Koios no sirve para esa variable.

El orden de la evidencia, cada una con su hash y sin marcar la siguiente si la anterior no está en un bloque:

1. Crear un acuerdo por aprobación.
2. Liberarlo con la firma del depositante, antes del vencimiento.
3. Crear un acuerdo por código, con un código que no sea una contraseña.
4. Cobrarlo presentando el código, después de haber visto el aviso.
5. Crear un tercer acuerdo y reembolsarlo solo cuando el plazo lo permite.
6. Anotar los hashes en `docs/TESTING.md`. La pantalla tiene que haber mostrado «Confirmada en un bloque» y el proveedor tiene que ver ese bloque.

Hasta entonces, `docs/TESTING.md` sigue diciendo que no hay una transacción de CRONK en Preprod. `just test` y `npm run build` no sustituyen esa frase.

## Qué haría el siguiente cambio de Cursor

1. Ajustar jerarquía, color y tablas en las seis pantallas, sin mover la lógica de firma.
2. Separar en el Dashboard el conteo de la cadena y el conteo de este navegador.
3. Revisar que el vacío de Mis acuerdos distinga «no consultado» de «el contrato no tiene acuerdos».
4. Recorrer las seis pantallas en el navegador, en escritorio y en el ancho en que la barra inferior tapa los botones. Comprobar el aviso del código, un importe inválido y que, sin proveedor, las firmas siguen apagadas.
5. Parar. No compilar de nuevo el validador. No enviar una transacción. No escribir un hash que la red no devolvió.

## Listo cuando

- El diff no toca `on-chain/`, `spec/escrow.md` ni `blueprint/plutus.json`.
- Las seis secciones siguen existiendo y la wallet sigue separada del contrato.
- Un acuerdo por código no muestra el campo de cobro antes del aviso.
- Sin genesis de Preprod no hay botón de firma habilitado.
- La compilación de `frontend` pasa.
- La etapa de Preprod sigue abierta, con esa frase escrita, hasta que existan los hashes del apartado técnico.
