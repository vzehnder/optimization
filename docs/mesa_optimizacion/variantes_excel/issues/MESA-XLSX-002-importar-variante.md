# MESA-XLSX-002 · Crear una variante de análisis subiendo la plantilla

Estado `Done` · Tipo `AFK` · Triage `ready-for-agent` · [Tracker](../tracker.md)

## What to build

El analista completa una plantilla generada por el escenario, le da un nombre a la nueva variante y sube el libro desde la misma sección. Una carga válida crea una sola variante de análisis con su primera revisión y los valores de todas las hojas. La mesa la ofrece en el selector y permite consultar los datos tras recargar.

## Acceptance criteria

- [x] La variante conserva el modelo y los parámetros de la revisión identificada al descargar. Seleccionar otra variante antes de subir respeta la referencia del libro. La creación conserva las identidades e historiales de las variantes existentes, incluida producción.
- [x] Cada número se guarda para el componente, la serie, la unidad y el instante que le corresponden. Un cero se muestra como cero. Una celda, una fila de valores o una columna completa en blanco se conservan como datos ausentes, incluso si la variante de referencia tiene valores allí. También se puede guardar la plantilla con todos sus valores vacíos.
- [x] Las series de la nueva variante abarcan solo el período del libro. Tanto sus vacíos interiores como las fechas fuera del rango siguen ausentes aunque exista otra fuente, una proyección o un valor anterior en la variante de referencia.
- [x] La carga reconoce la plantilla emitida por el escenario y comprueba el contexto y los permisos. Ante una celda no numérica, un timestamp duplicado o alterado, una columna requerida eliminada o un libro de otro escenario, explica cómo localizar y corregir el problema. Identifica hoja y celda cuando corresponda.
- [x] Se valida el libro entero antes de publicar la variante. Un error en la última hoja conserva el estado anterior. Tras corregir el error, el usuario puede subir el archivo y obtener la variante completa. Reintentar la misma solicitud tras una interrupción devuelve la variante ya creada.
- [x] La prueba de ida y vuelta descarga el libro, escribe en al menos dos hojas, deja una columna vacía, sube y reabre la variante por su nombre. Verifica los ceros y las ausencias después de recargar, el aislamiento del origen y la recuperación ante un error en la segunda hoja.

## Blocked by

- [MESA-XLSX-001 · Descargar una plantilla limpia](MESA-XLSX-001-plantilla-limpia.md)

## Verificación

El recorrido de navegador descarga desde Datos, cambia la variante activa y edita dos hojas. Rechaza una celda de texto en la segunda hoja, permite corregirla y reabre la variante por su nombre. Tras recargar muestra una demanda de 0 MW, un precio de compra de −12,5 USD/MWh y las 24 filas de una columna solar vacía. La demanda original conserva sus 10 MW. [Prueba de navegador](../../../../frontend/e2e/mesa-variant-template.spec.ts)

Las pruebas HTTP comprueban la primera revisión, el modelo guardado, el aislamiento de producción, dos centrales con el mismo nombre, los permisos y las horas repetidas de Santiago. En los ciclos TDD se observaron la ruta de carga ausente (405), los valores omitidos, la aceptación de un dato inválido en la última hoja y la creación de dos variantes al repetir una solicitud. Cada caso tiene una comprobación de regresión. [Pruebas HTTP](../../../../tests/test_mesa_variant_template.py)

Para repetir las pruebas HTTP, ejecutar `.venv\Scripts\python.exe -m unittest tests.test_mesa_variant_template` desde la raíz. Para el recorrido de navegador, ejecutar `npm.cmd run test:browser -- --config=playwright.mesa.config.ts mesa-variant-template.spec.ts` desde `frontend`.

La regresión de precios por central `test_distinct_prices_are_saved_editable_and_used_by_plant_and_units` falla al preparar una corrida por falta de estado inicial real del embalse. Se reprodujo con el código de `a43d8cb`, anterior a la importación Excel. Las pruebas de revisiones en PostgreSQL se omiten cuando falta `MESA_POSTGRES_TEST_URL`.
