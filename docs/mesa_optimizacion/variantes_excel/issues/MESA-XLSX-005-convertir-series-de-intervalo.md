# MESA-XLSX-005 · Convertir precios, potencias y caudales medios al descargar

Estado `Done` · Tipo `AFK` · Triage `ready-for-agent` · [Tracker](../tracker.md)

## What to build

Al precargar la plantilla, convertir el precio, la demanda, la potencia disponible y el caudal medio a la resolución solicitada. Cada valor de origen representa una magnitud constante durante su intervalo. El valor de una celda de destino se obtiene ponderando por los segundos de solape con cada intervalo de origen. Esta regla sirve al refinar, agrupar o cruzar límites de la grilla original.

## Acceptance criteria

- [x] Una celda de destino contenida en un único intervalo con dato recibe su valor (*forward fill* dentro de la vigencia de la muestra). Por ejemplo, una demanda de 12 MW durante 30 minutos produce tres valores de 12 MW a resolución de 10 minutos.
- [x] Al agrupar, el valor se calcula como la suma de «valor × duración del solape» dividida por la duración del intervalo destino. Para precios y caudales se conserva la unidad. Para potencias y caudales, la integral en un rango cubierto conserva la energía o el volumen originales.
- [x] La misma operación admite pares no múltiplos y usa únicamente solapes de duración positiva. Para caudales de 10 m³/s entre 08:00 y 08:20, 40 entre 08:20 y 08:40, y 70 entre 08:40 y 09:00, una plantilla a 30 minutos da **20** y **60 m³/s**. Las mismas ponderaciones aplican si la grilla más fina cruza un límite del origen.
- [x] Se exige cobertura completa de la celda de destino. Si falta un tramo, queda vacía únicamente la celda o las celdas que lo necesitan. Un cero explícito aporta tiempo cubierto y participa en la media. Los cambios de hora se calculan por duración transcurrida.
- [x] Una prueba descarga libros a resoluciones distintas por el flujo de la interfaz y lee los resultados como números editables. Verifica refinamiento, agrupación, cruce parcial y un hueco junto a un cero. Una consulta posterior al origen conserva sus valores y resolución.

## Blocked by

- [MESA-XLSX-004 · Precargar desde otra variante](MESA-XLSX-004-precargar-variante.md)

## Verificación

Desde **Datos**, la prueba importa caudales cada 20 minutos. Al descargar a 30 minutos, los valores de 10, 40 y 70 m³/s de las 08:00 a las 09:00 producen celdas numéricas de 20 y 60 m³/s. A 15 minutos se leen 10, 30, 50 y 70 m³/s. En ambos libros los huecos afectan solo a los intervalos que los tocan. La consulta posterior confirma las muestras originales y la resolución guardada de 20 minutos. [Prueba de navegador](../../../../frontend/e2e/mesa-variant-template.spec.ts)

Las pruebas HTTP comprueban demanda, potencia renovable y precios de compra y venta. En el cambio de hora de Santiago, una fila de 100 minutos que abarca las dos ocurrencias de las 23:00 da 24 MW. En una red hidráulica con precios por central, la fila de 40 minutos que cruza la hora conserva el aporte medio de 3 m³/s y el mínimo exigido de 8 m³/s. Si dos intervalos de origen se superponen, la descarga identifica la serie y el instante en conflicto. [Pruebas HTTP](../../../../tests/test_mesa_variant_template.py)

La interpolación de cotas y volúmenes y la verificación completa del caudal mínimo quedan en [MESA-XLSX-006](MESA-XLSX-006-convertir-estados-y-minimos.md).
