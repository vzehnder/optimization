# MESA-MOD-001 · Activar producción y análisis en un escenario

Status: Done
Responsable: Codex · inicio y cierre 2026-11-17
Type: AFK
Triage: ready-for-agent
Source: [Decisiones aprobadas](../decisiones.md)
User stories covered: HU-01
Fecha de creación: 2026-11-17

## What to build

Permitir abrir ambos modos en el mismo escenario y activar producción copiando una variante que el usuario elija. La copia pasa a ser la única variante operativa, con resolución y grilla temporal configuradas. Las variantes e historiales existentes permanecen en análisis. Completar el recorrido desde la selección y activación hasta la recarga y ejecución básica con el contexto correcto; la salida consolidada se incorporará en MESA-MOD-006.

## Acceptance criteria

- [x] Los escenarios existentes siguen disponibles en análisis antes de activar producción, sin reclasificar sus corridas históricas.
- [x] Activar producción crea una copia de la variante elegida con su configuración y procedencia; no modifica ni mueve la variante fuente, sus corridas o sus resultados.
- [x] Después de activar hay exactamente una variante de producción por escenario/caso. La persistencia y todos los caminos públicos de creación impiden duplicarla, incluidas solicitudes concurrentes o repetidas.
- [x] La activación configura resolución, zona y alineación admitidas por el modelo. Las corridas de producción rechazan rangos o resoluciones incompatibles; análisis conserva las resoluciones que admite actualmente.
- [x] El cambio de modo persiste y recarga el contexto correcto, protege ediciones sin guardar y muestra claramente el modo activo; no se confunde con los modos Antes/Comparar/Después de las vistas.
- [x] Producción no ofrece crear una segunda variante operativa. Análisis conserva selección, clonación y ejecución de sus variantes.
- [x] La salida operativa inicial aparece vacía, con ausencia explícita de resultados; no importa ni infiere resultados de las corridas existentes.
- [x] Las nuevas corridas registran de manera persistida su propósito y variante. Cambiar una URL o preferencia visual no puede reclasificar una corrida ni conceder acceso.
- [ ] La migración es idempotente y conserva identidades y enlaces existentes; se verifica la unicidad y pertenencia en los almacenes soportados.
- [x] Una prueba del recorrido activa desde una variante existente, recarga, alterna modos y ejecuta en el contexto correcto; otra comprueba aislamiento de acceso y activación concurrente.

El criterio de almacenes está verificado en SQLite. Queda sin marcar por la
verificación pendiente en PostgreSQL: `MESA_POSTGRES_TEST_URL` no está configurado.
Se cierra la implementación con esa limitación registrada, como permite la
definición de terminado para entornos no disponibles; no se declara PostgreSQL
verificado. La suite correspondiente queda incorporada.

## Blocked by

None - can start immediately

## Demostración de cierre

Abrir un escenario con dos variantes de análisis, copiar una a producción, configurar una grilla horaria, recargar y comprobar que producción tiene una variante y las originales conservan sus historiales.

Implementación completada con TDD. Ver [evidencia, capturas y límites de validación](../evidencia/MESA-MOD-001.md), [guía de uso](../guia_uso.md) y [tracker](../tracker.md). Se aplicó la [definición de terminado y validación](../decisiones.md#validación-y-definición-de-terminado).
