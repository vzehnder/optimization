# Modos de producción y análisis

Actualizado el 2026-11-18. MESA-MOD-001 a 010 implementados, incluida la programación de producción con horizonte móvil.

Este paquete contiene los diez issues locales solicitados para ampliar la mesa
de optimización. El usuario aprobó el alcance, la granularidad, las dependencias
y la clasificación AFK después de la entrevista `grill-me` / `grilling`.
Los issues se redactan con `to-issues` y usan el triage del repositorio.

- [Decisiones, historias y contratos](decisiones.md).
- [Tracker de los diez issues](tracker.md).
- [Primer issue: activar ambos modos](issues/MESA-MOD-001-activar-produccion-y-analisis.md).
- [Guía de uso de los modos](guia_uso.md).
- [Evidencia de MESA-MOD-001](evidencia/MESA-MOD-001.md).
- [Evidencia de MESA-MOD-002](evidencia/MESA-MOD-002.md).
- [Evidencia de MESA-MOD-003](evidencia/MESA-MOD-003.md).
- [Evidencia de MESA-MOD-004](evidencia/MESA-MOD-004.md).
- [Evidencia de MESA-MOD-005](evidencia/MESA-MOD-005.md).
- [Evidencia de MESA-MOD-006](evidencia/MESA-MOD-006.md).
- [Evidencia de MESA-MOD-007](evidencia/MESA-MOD-007.md).
- [Evidencia de MESA-MOD-008](evidencia/MESA-MOD-008.md).
- [Evidencia de MESA-MOD-009](evidencia/MESA-MOD-009.md).
- [Evidencia de MESA-MOD-010](evidencia/MESA-MOD-010.md).
- [Documentación de la mesa existente](../README.md).

El alcance completo del paquete prevé que producción mantenga una única variante, una resolución fija y series de salida
que se completan por fechas. Cada corrida exitosa incorpora todo su horizonte,
reemplazando los valores solapados y conservando los demás. Las entradas y los
metadatos históricos permiten reproducir una corrida en un submodo aislado;
las salidas reemplazadas no forman un archivo histórico permanente.

Análisis permite varias variantes independientes, simulaciones y comparación
manual de sensibilidades. Ambos modos utilizan fuentes reales y proyectadas
con tres capas: original, ajustes manuales y efectiva. La selección de reales o
proyecciones se configura por entrada. La comparación con operación real usa
mediciones efectivas, identificadas por activo, variable e intervalo.

## Estado de entrega

Los **diez issues AFK están completados**.
001 entrega activación, grilla fija, alternancia y ejecuciones separadas por
propósito. 002 añade original/manual/efectiva real por variante, actualización
de originales, retirada explícita, auditoría y materialización trazable.
003 añade selección real/proyectada por entrada, ajustes independientes,
procedencia por intervalo y snapshots reproducibles en ambos modos.
004 resuelve energía BESS y volumen de embalse desde mediciones reales o
ajustes puntuales, con editor, límites físicos y procedencia congelada.
005 completa la copia a análisis con origen y control de concurrencia,
alternativas independientes y comparación con identidad de ambas corridas.
006 publica la salida operativa por fechas con orden persistido, huecos,
procedencia, atomicidad y recuperación; incluye consulta gráfica y tabular.
007 compara mediciones efectivas con el óptimo consolidado, admite cargas
operativas existentes y conserva ajustes, instantes y procedencia. La comparación
y la consolidación se verificaron también en bases PostgreSQL aisladas, corrigiendo
el identificador SQL reservado de los intervalos. El alcance exacto de pruebas y
sus incidencias está en la evidencia; no extiende retroactivamente la validación
de todos los issues previos.
008 reproduce una corrida desde su snapshot inmutable, verifica las versiones del
motor y permite consultar el despacho recalculado desde el historial de producción.

009 retira el despacho histórico reemplazado, conserva los intervalos vigentes
y protege las referencias y entradas necesarias para reproducir la corrida.
010 permite administrar desde producción la frecuencia y el horizonte de sus
corridas. El disparador existente resuelve las fuentes y estados de cada inicio,
conserva el snapshot y publica en la misma salida que la ejecución manual.
[Configuración del disparador y guía de uso](guia_uso.md#programar-producción-con-horizonte-móvil).

El tracker es local en Markdown. No se crearon tickets en servicios externos.
