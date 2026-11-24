# MESA-XLSX-003 · Preparar y ejecutar un período de la variante importada

Estado `Todo` · Tipo `AFK` · Triage `ready-for-agent` · [Tracker](../tracker.md)

## What to build

Desde la mesa, el analista elige una variante creada con Excel y prepara una corrida para un período concreto. Se comprueban las entradas que requiere ese modelo para esas fechas y la cobertura del estado inicial cuando corresponda. Una variante parcialmente llena permite ejecutar sus períodos completos.

## Acceptance criteria

- [ ] Una variante con el lunes completo y un precio ausente el martes a las 15:00 permite preparar y ejecutar el lunes. La corrida finaliza y sus entradas corresponden a los valores guardados del Excel.
- [ ] Al incluir el martes a las 15:00, la preparación indica el componente, la serie y el intervalo afectado, con la zona horaria visible. La mesa conserva la variante y el diagnóstico para corregir la entrada o acotar las fechas antes de ejecutar.
- [ ] La misma comprobación detecta los intervalos requeridos fuera del rango importado y las columnas obligatorias completamente vacías. Las celdas vacías de una serie que el modelo no necesita para esa corrida permiten continuar. Un cero válido satisface la cobertura.
- [ ] El diagnóstico y la ejecución consultan los mismos valores efectivos de la revisión importada. Un precio requerido que quedó vacío bloquea el período aunque la variante de origen tenga un valor para esa hora. Los controles de disponibilidad y vigencia del modelo siguen aplicándose.
- [ ] El detalle de la corrida identifica el escenario, la nueva variante, su revisión y el período ejecutado. La prueba parte de la carga en la interfaz y comprueba una corrida exitosa y una preparación bloqueada, incluida la ausencia de corridas creadas por el intento bloqueado.

## Blocked by

- [MESA-XLSX-002 · Crear la variante al subir la plantilla](MESA-XLSX-002-importar-variante.md)
