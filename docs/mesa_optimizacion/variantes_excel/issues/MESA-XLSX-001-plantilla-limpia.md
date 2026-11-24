# MESA-XLSX-001 · Descargar una plantilla limpia del escenario

Estado `Done` · Tipo `AFK` · Triage `ready-for-agent` · [Tracker](../tracker.md)

## What to build

En **Datos** de cada escenario, el analista abre la sección de variantes por Excel, elige **Plantilla limpia**, indica las fechas de inicio y término y la resolución, y descarga el libro. La configuración guardada de la variante seleccionada determina los componentes y las entradas que debe representar la plantilla. El escenario debe poder usar este flujo desde su variante inicial.

## Acceptance criteria

- [x] La sección muestra el escenario, la variante de referencia y la zona horaria utilizada. La descarga entrega un archivo `.xlsx` legible en Excel con la configuración temporal elegida.
- [x] Cada tipo de serie de entrada aplicable tiene una hoja con unidad visible. La primera columna indica el inicio del intervalo y las restantes identifican sus componentes. Dos centrales con precio originan dos columnas en la misma hoja. Los datos parten en blanco, incluso si existen valores en la variante seleccionada.
- [x] Todas las hojas comparten la misma grilla. El fin incluye el día local completo. En un día de 24 horas, elegir ese mismo día como inicio y término a 15 minutos genera 96 filas, desde las 00:00 hasta las 23:45. Un rango invertido o que no admite pasos completos se explica antes de descargar.
- [x] La grilla respeta los cambios de hora de la zona del escenario. Con resolución horaria, los días de 23 o 25 horas contienen 23 o 25 filas. Las dos ocurrencias de una hora repetida son distinguibles por su desfase UTC.
- [x] Cada columna y fila tiene un destino inequívoco para la carga posterior. El libro identifica escenario, revisión de referencia, objeto, serie, unidad e instante aunque haya componentes con el mismo nombre visible. Se comprueba el acceso al escenario al descargar.
- [x] Una prueba recorre el formulario y abre el archivo devuelto. Comprueba las fechas, los vacíos, las hojas y las columnas contra un escenario con al menos dos tipos de serie y varios componentes.

## Blocked by

Ninguno. Puede comenzar de inmediato.

## Verificación

La prueba de navegador recorre **Datos**, corrige un rango inválido y abre el archivo descargado. Las pruebas HTTP cubren las dos centrales con el mismo nombre, los cambios de hora de Santiago y el acceso al escenario. [Prueba de navegador](../../../../frontend/e2e/mesa-variant-template.spec.ts) · [Pruebas HTTP](../../../../tests/test_mesa_variant_template.py)

La plantilla usa la zona de producción del caso cuando está configurada. En los demás casos usa la zona común de las fuentes de la revisión, o UTC si no hay una zona común. Al abrir el formulario por primera vez con una variante sin modelo asociado, se guarda en la revisión el modelo disponible del escenario.
