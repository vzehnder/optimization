# MESA-XLSX-002 · Crear una variante de análisis subiendo la plantilla

Estado `Todo` · Tipo `AFK` · Triage `ready-for-agent` · [Tracker](../tracker.md)

## What to build

El analista completa una plantilla generada por el escenario, le da un nombre a la nueva variante y sube el libro desde la misma sección. Una carga válida crea una sola variante de análisis con su primera revisión y los valores de todas las hojas. La mesa la ofrece en el selector y permite consultar los datos tras recargar.

## Acceptance criteria

- [ ] La variante conserva el modelo y los parámetros de la revisión identificada al descargar. Seleccionar otra variante antes de subir respeta la referencia del libro. La creación conserva las identidades e historiales de las variantes existentes, incluida producción.
- [ ] Cada número se guarda para el componente, la serie, la unidad y el instante que le corresponden. Un cero se muestra como cero. Una celda, una fila de valores o una columna completa en blanco se conservan como datos ausentes, incluso si la variante de referencia tiene valores allí. También se puede guardar la plantilla con todos sus valores vacíos.
- [ ] Las series de la nueva variante abarcan solo el período del libro. Tanto sus vacíos interiores como las fechas fuera del rango siguen ausentes aunque exista otra fuente, una proyección o un valor anterior en la variante de referencia.
- [ ] La carga reconoce la plantilla emitida por el escenario y comprueba el contexto y los permisos. Ante una celda no numérica, un timestamp duplicado o alterado, una columna requerida eliminada o un libro de otro escenario, explica cómo localizar y corregir el problema. Identifica hoja y celda cuando corresponda.
- [ ] Se valida el libro entero antes de publicar la variante. Un error en la última hoja conserva el estado anterior. Tras corregir el error, el usuario puede subir el archivo y obtener la variante completa. Reintentar la misma solicitud tras una interrupción devuelve la variante ya creada.
- [ ] La prueba de ida y vuelta descarga el libro, escribe en al menos dos hojas, deja una columna vacía, sube y reabre la variante por su nombre. Verifica los ceros y las ausencias después de recargar, el aislamiento del origen y la recuperación ante un error en la segunda hoja.

## Blocked by

- [MESA-XLSX-001 · Descargar una plantilla limpia](MESA-XLSX-001-plantilla-limpia.md)
