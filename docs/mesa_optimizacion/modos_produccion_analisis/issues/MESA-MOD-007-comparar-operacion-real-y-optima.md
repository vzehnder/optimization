# MESA-MOD-007 · Comparar operación real y óptima

Status: Done
Responsable: Codex · inicio 2026-11-18
Type: AFK
Triage: ready-for-agent
Source: [Decisiones aprobadas](../decisiones.md)
User stories covered: HU-07
Fecha de creación: 2026-11-17

## What to build

Permitir vincular series reales del catálogo a variables de operación de los activos y compararlas con las salidas consolidadas de producción. Mostrar real efectiva, óptimo y diferencia en los mismos gráficos y tablas, con unidades y procedencia. Reutilizar los mecanismos actuales de carga; ampliar las señales admitidas cuando sea necesario para las magnitudes operativas soportadas.

## Acceptance criteria

- [x] El usuario selecciona y guarda una medición real por activo/variable, validando identidad, magnitud, unidad y convención temporal; recargar conserva la asociación.
- [x] El catálogo y las herramientas actuales permiten cargar o seleccionar las mediciones de las variables operativas de BESS, generación, embalses y flujos soportadas; no se exige un nuevo conector externo.
- [x] «Real» corresponde a la serie real efectiva de la variante de producción y respeta sus ajustes. Original y manual siguen disponibles para inspeccionar su procedencia.
- [x] La serie real usada como referencia nunca se completa con pronósticos ni con resultados óptimos, aunque una entrada de optimización tenga configurado ese respaldo.
- [x] Gráficos y tablas presentan real efectiva y óptimo consolidado para la misma selección; la diferencia se define y etiqueta como óptimo menos real.
- [x] Se calcula diferencia solo donde existen valores comparables. Los huecos conservan su significado y no se convierten en ceros; una cobertura parcial no borra los intervalos válidos.
- [x] Se validan magnitud, unidad, instante e intervalos. Estados al inicio/fin y potencias o caudales promedio se alinean según su contrato; no hay conversión, interpolación o remuestreo silenciosos.
- [x] Cada valor óptimo mantiene su corrida de origen y cada real su fuente/revisión o ajuste. Corregir una medición actualiza la comparación sin reescribir los snapshots ejecutados.
- [x] La vista explica que el óptimo consolidado puede contener recálculos posteriores y que la diferencia no prueba por sí sola ahorro ni desviación respecto del programa originalmente emitido.
- [x] Pruebas muestran medición original, ajuste, óptimo y diferencia esperada; incluyen cero, ausencia parcial, variable incompatible, cambio de zona/hora y muestras de energía/volumen con convención de estado.
- [x] Los resultados de análisis y sus comparaciones existentes continúan disponibles; esta entrega añade la referencia operativa real sin cambiar su retención.

## Blocked by

- [MESA-MOD-002](./MESA-MOD-002-editar-reales-con-capas-original-manual-efectiva.md)
- [MESA-MOD-006](./MESA-MOD-006-consolidar-salidas-produccion-por-fechas.md)

## Demostración de cierre

Vincular potencia real y volumen real, mostrar sus trayectorias frente al óptimo, corregir una medición y verificar la diferencia antes y después, incluidos intervalos sin medición.

Aplicar la [definición de terminado y validación](../decisiones.md#validación-y-definición-de-terminado), registrar la evidencia al implementar y actualizar el [tracker](../tracker.md). Este issue no está implementado ni verificado todavía.
