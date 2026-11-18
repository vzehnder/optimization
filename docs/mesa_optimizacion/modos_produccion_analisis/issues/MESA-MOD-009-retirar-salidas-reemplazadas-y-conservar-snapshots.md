# MESA-MOD-009 · Retirar salidas reemplazadas conservando la reproducibilidad

Status: Done
Responsable: Codex · Inicio y cierre: 2026-11-18
Type: AFK
Triage: ready-for-agent
Source: [Decisiones aprobadas](../decisiones.md)
User stories covered: HU-09
Fecha de creación: 2026-11-17

## What to build

Aplicar a las nuevas corridas de producción una retención que conserve salida consolidada vigente, snapshots completos y metadatos, retirando las copias de resultados reemplazados. Actualizar el historial para indicar que esos resultados requieren recálculo. Esta es una excepción acotada a la política actual que solo elimina índices y conserva todos los artefactos para reconstruirlos.

## Acceptance criteria

- [x] La política identifica de forma persistida nuevas corridas de producción elegibles; no reclasifica ni limpia corridas anteriores a la activación, análisis o réplicas.
- [x] Antes de retirar salidas se comprueba que sus tramos aún vigentes están materializados íntegramente en la serie consolidada y que la entrada completa y sus metadatos siguen disponibles.
- [x] Un solapamiento parcial no elimina tramos vigentes: después de R1 días 1–7 y R2 días 5–10, permanecen los valores 1–4 de R1 aunque se retire su archivo histórico completo.
- [x] Los valores históricos reemplazados se retiran de los índices y artefactos de salida elegibles, incluidas copias que permitirían recuperarlos por fallback o reconstruir el índice. El proceso no se limita a ocultarlos en la UI.
- [x] Se clasifican explícitamente artefactos de entrada/auditoría frente a resultados. No se borran snapshots, fuentes originales, revisiones, ajustes, reglas/versiones necesarias o metadatos que soportan reproducción.
- [x] El proceso es idempotente, recuperable y posterior a la consolidación duradera. Un fallo de limpieza se registra y reintenta sin afectar los valores operativos ni marcar datos no retirados como eliminados.
- [x] Las publicaciones o referencias con retención protegida se detectan antes de borrar; se preserva su contrato y se informa la conservación excepcional del artefacto. No se rompen enlaces ni se amplía aquí la publicación externa.
- [x] Lectura, historial, comparación y descarga distinguen ausencia por retención de un error inesperado; no devuelven resultados parciales como si fueran la salida completa original.
- [x] Los mecanismos de lectura y reindexación respetan el estado de retención y no resucitan salidas retiradas a partir de copias olvidadas.
- [x] Una prueba de integración demuestra consolidación parcial, limpieza real de resultados elegibles, consulta de tramos vigentes y réplica desde el snapshot, comprobando que la réplica no altera producción.
- [x] Las regresiones prueban conservación de análisis, corridas existentes, fuentes, snapshots y referencias protegidas. Se documenta la excepción a la política de retención previa y su evidencia.

## Blocked by

- [MESA-MOD-006](./MESA-MOD-006-consolidar-salidas-produccion-por-fechas.md)
- [MESA-MOD-008](./MESA-MOD-008-reproducir-corridas-historicas-aisladas.md)

## Demostración de cierre

Consolidar dos horizontes, retirar los resultados históricos sustituidos de la primera corrida, seguir viendo su tramo vigente y reproducirla desde las entradas conservadas.

Se conservaron cuatro días de R1 y seis de R2. Las descargas históricas retiradas devuelven HTTP 410. La réplica eléctrica ejecutó el snapshot original con Julia y dejó intacta la salida operativa. Una publicación protegida mantuvo la descarga para un lector externo autorizado.

[Guía de uso](../guia_uso.md#retención-de-resultados-reemplazados) · [Evidencia de validación](../evidencia/MESA-MOD-009.md) · [Tracker](../tracker.md).
