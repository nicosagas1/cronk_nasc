# Pruebas

Las pruebas del contrato viven junto al validador. Las de TypeScript comprueban cómo se arma la transacción. Una no reemplaza a la otra.

## Contrato

Desde la raíz:

```sh
just test-on-chain
```

Acepta un pago que cumple la regla y rechaza el que no: otra firma, otro destino, un importe menor, un plazo mal usado o un acuerdo que no coincide con el ADA bloqueado.

## Transacciones

```sh
just test-off-chain
```

Comprueba el armado del acuerdo, las ventanas de tiempo y los textos de la pantalla. No hablan con un nodo. Un importe demasiado bajo no se construye, y la pantalla no dice que el dinero se movió hasta que la transacción está confirmada.

La prueba contra una red local se omite si esa red no está levantada. En esta máquina no se ejecutó. Omitirla no cuenta como aprobada.

## Todo junto

```sh
just test
```

Compila el contrato y corre las pruebas locales. Si la red de desarrollo no está instalada, el script lo avisa y sigue.

## Interfaz

```sh
cd frontend
npm run build
```

Comprueba que la interfaz compila. Firmar exige la extensión de la wallet en el navegador. En esta entrega no se firmó ninguna transacción.

## Evidencia

Lo que sí se puede afirmar sale de pruebas locales o de una consulta pública a un índice. No hay una transacción de CRONK confirmada en Preprod, así que no hay hash de despliegue ni de un escrow real.

- El contrato y la librería se prueban en local con `just test`. Esas pruebas no hablan con Preprod.
- La integración de punta a punta contra el devnet local queda omitida si no hay indexer. Omitirla no es una prueba aprobada.
- `npm run build` en `frontend` comprueba que la interfaz compila. No firma una wallet.
- Una consulta a Koios puede mostrar movimientos de Preview. Esos ADA no están en Preprod y no sirven para esta aplicación.

Para cerrar la prueba real falta un proveedor de Preprod, una wallet de Preprod con ADA de prueba y una operación que la pantalla marque como confirmada en un bloque. El hash de esa transacción es la evidencia. No se inventa antes.

## Qué no hacer

No borres un test que falla para ver el resultado en verde. No marques una transacción como confirmada si la red no la vio en un bloque.
