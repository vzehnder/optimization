# MESA-XLSX-004 · Descargar una plantilla precargada desde otra variante

Estado `Done` · Tipo `AFK` · Triage `ready-for-agent` · [Tracker](../tracker.md)

## What to build

El analista elige **Copiar desde una variante del escenario**, selecciona el origen por nombre y descarga un libro editable. Para las series con grilla coincidente, cada celda trae el mismo valor efectivo que se consultaría en esa variante, incluidos los ajustes ya aplicados. Este corte permite verificar la copia directa con el archivo descargado.

## Acceptance criteria

- [x] El selector ofrece las variantes accesibles del escenario y permite elegir una distinta de la activa. **Plantilla limpia** sigue disponible con sus celdas de valores en blanco.
- [x] La descarga usa una revisión guardada e identificable y un conjunto coherente de sus fuentes. El libro identifica su origen y conserva los valores exportados aunque después cambie la selección o se edite la variante de origen.
- [x] En las grillas coincidentes se copian los valores efectivos de las fechas elegidas, incluidos ceros, ajustes guardados y precios negativos válidos. Un intervalo del origen que carece de datos queda vacío en Excel y cada serie conserva su unidad.
- [x] Pedir enero de una variante anual entrega únicamente las filas de enero. El libro precargado conserva el mismo formato e identificadores que acepta la carga de la plantilla limpia. Si se borra un valor o una columna entera de valores, las celdas quedan en blanco dentro de ese mismo formato.
- [x] Una prueba usa dos variantes con valores distintos para el mismo componente. Desde una de ellas elige la otra, descarga, abre el libro y comprueba revisión, datos, fechas y vacíos. Una segunda descarga limpia del mismo escenario trae las mismas columnas vacías.

## Blocked by

- [MESA-XLSX-001 · Descargar una plantilla limpia](MESA-XLSX-001-plantilla-limpia.md)

## Verificación

Desde **Datos**, la prueba de navegador elige «Origen anual» y abre el libro de enero. Verifica las 744 horas de Santiago, la revisión de origen, una demanda de 0 MW, un precio de compra de −12,5 USD/MWh y una hora sin dato. La descarga limpia conserva las cabeceras y deja los valores vacíos. Al consultar el 20 de octubre a medianoche, la misma columna de demanda trae 28 MW desde «Origen anual» y 10 MW desde la variante activa. [Prueba de navegador](../../../../frontend/e2e/mesa-variant-template.spec.ts)

Las pruebas HTTP guardan un precio de −7 USD/MWh, descargan la revisión y cambian el origen a cero. Al subir el libro anterior con otra celda y una columna borradas, la copia conserva el −7 y ambos vacíos. También comprueban el CMg común y por central, los caudales del diagrama y de una base promovida, y los estados en el instante de la medición con su ajuste manual. [Pruebas de descarga e importación](../../../../tests/test_mesa_variant_template.py) · [Prueba de cota medida](../../../../tests/test_mesa_operational_comparison.py)
