# MESA-MOD-008 · Reproducir corridas históricas en un submodo aislado

Status: Done
Responsable: Codex · inicio y cierre 2026-11-18
Type: AFK
Triage: ready-for-agent
Source: [Decisiones aprobadas](../decisiones.md)
User stories covered: HU-08
Fecha de creación: 2026-11-17

## What to build

Desde el historial de producción, seleccionar una corrida y lanzar una nueva ejecución de réplica con sus entradas materializadas. El submodo muestra snapshot, procedencia, progreso y resultado recalculado, sin cambiar la variante activa ni la salida consolidada. Debe funcionar sin las salidas originales y sin consultar series actuales para reconstruir las entradas.

## Acceptance criteria

- [x] El historial lista corridas autorizadas de producción con fecha, estado, horizonte, variante/revisión y snapshot; distingue resultados vigentes, resultados retirados y posibilidad de reproducir.
- [x] Seleccionar una corrida muestra sus entradas congeladas y permite reproducirla; no carga esas entradas sobre el estado editable de producción.
- [x] El snapshot es autosuficiente e incluye valores efectivos, estado inicial, topología, parámetros, reglas y selecciones/transformaciones ejecutadas, además de revisiones y hashes de origen.
- [x] La réplica usa el documento materializado de la corrida elegida, sin resolver originales actuales, aplicar ajustes nuevos ni regenerar reglas con sus versiones actuales.
- [x] Se registran contrato, versión/configuración del motor y solver, opciones y dependencias necesarias. Si no está disponible un entorno compatible, se informa el impedimento sin usar silenciosamente uno diferente.
- [x] Se crea una corrida nueva con propósito de réplica y vínculo inequívoco a la original; conserva idempotencia de solicitudes y el seguimiento real de estado/progreso.
- [x] El resultado de la réplica se consulta en el submodo y no modifica ningún intervalo consolidado, configuración, ajuste o programación de producción.
- [x] La interfaz no ofrece editar las entradas de una réplica como si fuera reproducción exacta ni publicarla sobre producción; la experimentación corresponde al modo análisis.
- [x] Reproducir no exige la presencia de las salidas originales. No se ofrece una comparación histórica ficticia ni se promete igualdad bit a bit si el contrato no la garantiza.
- [x] Pruebas ejecutan, cambian después originales, ajustes, políticas y parámetros, dejan indisponibles las salidas originales y reproducen: los inputs ejecutados coinciden con los congelados y producción permanece idéntica.
- [x] Los recorridos eléctrico e hidráulico se verifican con los contratos y motor pertinentes; la UI distingue falta de entradas históricas, incompatibilidad de ejecución y ausencia esperada de salidas.

## Blocked by

- [MESA-MOD-006](./MESA-MOD-006-consolidar-salidas-produccion-por-fechas.md)

## Demostración de cierre

Reproducir una corrida cuyo resultado original ya no está disponible después de cambiar sus fuentes actuales; mostrar que los valores de entrada son los antiguos y la serie operativa no cambió.

La réplica eléctrica ejecutó la demanda original de 10 y 12 MW mientras la mesa mostraba 7 y 9 MW. Tras retirar los resultados históricos, los archivos de entrada de ambas ejecuciones coincidieron byte por byte y la consulta completa de producción conservó sus valores y procedencias. La red hidráulica v3 se reprodujo desde el navegador y recuperó su resultado al recargar.

[Guía de uso](../guia_uso.md#reproducir-una-corrida-de-producción) · [Pruebas, capturas e incidencias](../evidencia/MESA-MOD-008.md) · [Tracker](../tracker.md).
