# MESA-XLSX-005 · Convertir precios, potencias y caudales medios al descargar

Estado `Todo` · Tipo `AFK` · Triage `ready-for-agent` · [Tracker](../tracker.md)

## What to build

Al precargar la plantilla, convertir el precio, la demanda, la potencia disponible y el caudal medio a la resolución solicitada. Cada valor de origen representa una magnitud constante durante su intervalo. El valor de una celda de destino se obtiene ponderando por los segundos de solape con cada intervalo de origen. Esta regla sirve al refinar, agrupar o cruzar límites de la grilla original.

## Acceptance criteria

- [ ] Una celda de destino contenida en un único intervalo con dato recibe su valor (*forward fill* dentro de la vigencia de la muestra). Por ejemplo, una demanda de 12 MW durante 30 minutos produce tres valores de 12 MW a resolución de 10 minutos.
- [ ] Al agrupar, el valor se calcula como la suma de «valor × duración del solape» dividida por la duración del intervalo destino. Para precios y caudales se conserva la unidad. Para potencias y caudales, la integral en un rango cubierto conserva la energía o el volumen originales.
- [ ] La misma operación admite pares no múltiplos y usa únicamente solapes de duración positiva. Para caudales de 10 m³/s entre 08:00 y 08:20, 40 entre 08:20 y 08:40, y 70 entre 08:40 y 09:00, una plantilla a 30 minutos da **20** y **60 m³/s**. Las mismas ponderaciones aplican si la grilla más fina cruza un límite del origen.
- [ ] Se exige cobertura completa de la celda de destino. Si falta un tramo, queda vacía únicamente la celda o las celdas que lo necesitan. Un cero explícito aporta tiempo cubierto y participa en la media. Los cambios de hora se calculan por duración transcurrida.
- [ ] Una prueba descarga libros a resoluciones distintas por el flujo de la interfaz y lee los resultados como números editables. Verifica refinamiento, agrupación, cruce parcial y un hueco junto a un cero. Una consulta posterior al origen conserva sus valores y resolución.

## Blocked by

- [MESA-XLSX-004 · Precargar desde otra variante](MESA-XLSX-004-precargar-variante.md)
