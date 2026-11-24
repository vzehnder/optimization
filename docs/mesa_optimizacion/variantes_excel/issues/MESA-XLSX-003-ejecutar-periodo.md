# MESA-XLSX-003 · Preparar y ejecutar un período de la variante importada

Estado `Done` · Tipo `AFK` · Triage `ready-for-agent` · [Tracker](../tracker.md)

## What to build

Desde la mesa, el analista elige una variante creada con Excel y prepara una corrida para un período concreto. Se comprueban las entradas que requiere ese modelo para esas fechas y la cobertura del estado inicial cuando corresponda. Una variante parcialmente llena permite ejecutar sus períodos completos.

## Acceptance criteria

- [x] Una variante con el lunes completo y un precio ausente el martes a las 15:00 permite preparar y ejecutar el lunes. La corrida finaliza y sus entradas corresponden a los valores guardados del Excel.
- [x] Al incluir el martes a las 15:00, la preparación indica el componente, la serie y el intervalo afectado, con la zona horaria visible. La mesa conserva la variante y el diagnóstico para corregir la entrada o acotar las fechas antes de ejecutar.
- [x] La misma comprobación detecta los intervalos requeridos fuera del rango importado y las columnas obligatorias completamente vacías. Las celdas vacías de una serie que el modelo no necesita para esa corrida permiten continuar. Un cero válido satisface la cobertura.
- [x] El diagnóstico y la ejecución consultan los mismos valores efectivos de la revisión importada. Un precio requerido que quedó vacío bloquea el período aunque la variante de origen tenga un valor para esa hora. Los controles de disponibilidad y vigencia del modelo siguen aplicándose.
- [x] El detalle de la corrida identifica el escenario, la nueva variante, su revisión y el período ejecutado. La prueba parte de la carga en la interfaz y comprueba una corrida exitosa y una preparación bloqueada, incluida la ausencia de corridas creadas por el intento bloqueado.

## Blocked by

- [MESA-XLSX-002 · Crear la variante al subir la plantilla](MESA-XLSX-002-importar-variante.md)

## Verificación

El recorrido de navegador importa «Semana Excel» desde Datos. Al preparar ambos días, la mesa identifica la celda de precio de compra de `grid_1` que falta el martes entre las 15:00 y las 16:00 de Santiago. El historial del escenario sigue vacío. Al acotar el fin al martes a medianoche, Julia completa los 24 intervalos del lunes. La prueba lee la versión ejecutada y comprueba la demanda de 9 MW, la potencia solar de 0 MW, ambos precios y la energía inicial de 3 MWh. [Prueba de navegador](../../../../frontend/e2e/mesa-variant-template.spec.ts)

La API comprueba los períodos anteriores y posteriores al libro y rechaza una revisión que cambió antes del lanzamiento. En una red hidráulica usa el volumen del instante inicial y el CMg de cada central. Una columna de precio vacía bloquea el objetivo de ingresos y permite preparar el objetivo de energía. Los modelos eléctricos v1/v2 comparten un precio por sentido entre sus conexiones a la red. Si dos conexiones tienen precios distintos en una misma fila, el diagnóstico identifica ambas conexiones y la hora. [Pruebas de la API](../../../../tests/test_mesa_variant_template.py)

Para repetir las pruebas, ejecutar `.venv\Scripts\python.exe -m unittest tests.test_mesa_variant_template` desde la raíz. Para probar la corrida con Julia y el navegador, ejecutar `npm.cmd run test:browser -- --config=playwright.mesa.config.ts mesa-variant-template.spec.ts` desde `frontend`.
