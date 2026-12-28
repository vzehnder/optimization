# Simulación hidráulica

Prepara una red promovida, revisa los precios y el período, y verifica la ejecución hidráulica.

## Elegir la red

1. Abre el escenario y entra en **Avanzado** → **Diagrama hidráulico**. Comprueba la **Red activa para la ejecución** y su número de versión. Cambiarla afecta la próxima ejecución del escenario.
2. Si solo quieres simular una versión disponible, conserva el diagrama. Si necesitas cambiar la red y tienes autorización, revisa embalses, centrales, unidades, conexiones, afluentes y condiciones iniciales y finales. Usa **Guardar diagrama** y **Generar preview v3**. Corrige los errores antes de **Promover version v3**.
3. Elige **Preparar simulación**. Si ves **Vincular series en Datos**, completa primero los [afluentes pendientes](/docs/agents/series.md). En el editor integrado, **Preparar versión en la mesa** continúa por el flujo de la [mesa](/docs/agents/mesa-optimizacion.md).

## Revisar antes de ejecutar

1. En la versión v3, verifica el **Objetivo**. Para **Optimizar ingresos con CMg**, selecciona la serie de costo marginal en USD/MWh. Si importas precios, comprueba la zona horaria y las columnas `timestamp`, `duration_hours` y `price_usd_per_mwh`. **Maximizar energía** prescinde del precio y requiere valor monetario terminal cero.
2. Define inicio, fin exclusivo y paso en horas. Para un día completo en UTC, desde `2026-08-01T00:00:00Z` hasta `2026-08-02T00:00:00Z`, con paso de una hora, espera 24 períodos. Revisa que precios y afluentes cubran todo el rango sin huecos ni solapamientos.
3. Revisa el valor terminal del agua en USD/hm³ y la tolerancia del solver en porcentaje. Un valor de 1 en el campo de tolerancia significa 1 %. Conserva los parámetros de la versión si no te piden modificarlos.
4. Pulsa **Revisar simulación** y comprueba versión, fechas, cantidad de períodos y precios. Si cambia alguna entrada, repite la revisión.
5. Con autorización, pulsa **Ejecutar simulación** una sola vez. Se crea una versión ejecutable y una corrida en cola. Registra su identificador. Si pierdes la conexión, consulta **Ejecuciones** antes de volver a intentarlo.

## Comprobar el resultado

Espera a que termine la corrida. Revisa generación, caudales, almacenamiento final y restricciones. En el objetivo económico distingue los ingresos por generación del valor terminal del agua y las penalizaciones. Un embalse con 2 hm³ finales a 10 000 USD/hm³ aporta 20 000 USD de valor terminal, una sola vez.
