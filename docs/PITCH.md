# CRONK - NASC

Escrow de ADA en Cardano. El contrato custodia el pago. Ninguna de las dos partes puede moverlo fuera de las reglas del acuerdo.

NASC es la línea comercial de CRONK: el mismo protocolo, pensado para un negocio que necesita un pago condicionado sin abrir una cuenta de custodia. El contrato de este repositorio no cobra comisión. El ingreso que se describe acá es un modelo futuro, no algo que el contrato haga hoy.

## Qué es

Alguien bloquea ADA. El acuerdo fija quién paga, quién cobra, cuánto y hasta cuándo. Antes del vencimiento el ADA sale solo hacia el beneficiario. Después vuelve solo a quien lo depositó.

Hay dos reglas. En la aprobación, quien pagó firma la liberación. En el código, quien presenta el código correcto cobra, y el destino sigue siendo el beneficiario. No hay un árbitro dentro del contrato.

## Qué problema resuelve

Una transferencia deja el dinero en la wallet de una de las dos personas antes de que el trabajo esté aceptado. Un escrow bancario lo resuelve poniendo una empresa en el medio. CRONK deja el saldo en la cadena: otro destino, un importe menor o un gasto fuera de plazo quedan rechazados.

## Cómo funciona

1. El pagador conecta su wallet y firma el bloqueo.
2. El ADA queda en el contrato, con el acuerdo.
3. Antes del vencimiento se libera por firma o se cobra con el código.
4. Si el plazo pasa, el pagador recupera el ADA.
5. La interfaz dice confirmado solo cuando la transacción entra en un bloque.

## Por qué Cardano

El estado del pago es el output, no un saldo en un servidor. Las dos partes leen la misma regla sin pedir permiso. La red cobra su propia comisión de transacción. Eso no es un ingreso de CRONK.

## Para quién

Personas y equipos que ya usan Cardano y quieren condicionar un pago en ADA. Más adelante, un estudio, un marketplace o una plataforma de encargos que quiera ofrecer ese flujo a sus clientes.

No es un producto para quien necesita custodia bancaria, stablecoins o un árbitro en el contrato.

## Modelo

Hoy el contrato es el riel y no retiene un porcentaje. Si llega a haber usuarios, el ingreso vendría del servicio alrededor: un plan para equipos, una interfaz con la marca del cliente, o más adelante una comisión explícita en un contrato distinto. Hasta que ese contrato exista, el ingreso on-chain es cero.

No hay clientes, precios ni facturación en este repositorio.

## Qué no afirma este texto

No hay un despliegue confirmado. No hay transacción en mainnet. No hay auditoría profesional. No hay un equipo declarado. Calcular la dirección del contrato no demuestra que haya ADA bloqueado.
