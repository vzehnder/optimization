# Tracker · Producción y análisis

Fecha de creación: 2026-11-17.
Alcance: [decisiones e historias aprobadas](decisiones.md).
Estado: **0 pendientes · 10 completados**.

El usuario aprobó los diez issues, su granularidad, dependencias y clasificación
AFK mediante «apruebo», después de la entrevista de requisitos y la presentación
del desglose. La autorización inicial fue crear los issues locales en docs;
las solicitudes posteriores de aplicar el siguiente issue con TDD autorizaron
MESA-MOD-001 a MESA-MOD-010, respectivamente.

Todos llevan `ready-for-agent` según la convención del repositorio. Ese triage
no elimina sus dependencias. MESA-MOD-001 a 010 están implementados.
No hay un issue HITL adicional ni una nueva aprobación de producto requerida
para implementar el alcance documentado.

## Entregas

| Issue | Tipo | Triage | Estado | Dependencias directas | Historias |
| --- | --- | --- | --- | --- | --- |
| [MESA-MOD-001 · Activar producción y análisis en un escenario](issues/MESA-MOD-001-activar-produccion-y-analisis.md) | AFK | ready-for-agent | Done | Ninguna | HU-01 |
| [MESA-MOD-002 · Editar datos reales mediante original, manual y efectiva](issues/MESA-MOD-002-editar-reales-con-capas-original-manual-efectiva.md) | AFK | ready-for-agent | Done | MESA-MOD-001 | HU-02 |
| [MESA-MOD-003 · Combinar reales y proyecciones por entrada](issues/MESA-MOD-003-combinar-reales-y-proyecciones-por-entrada.md) | AFK | ready-for-agent | Done | MESA-MOD-002 | HU-03 |
| [MESA-MOD-004 · Resolver el estado inicial desde datos reales corregidos](issues/MESA-MOD-004-resolver-estado-inicial-real-corregible.md) | AFK | ready-for-agent | Done | MESA-MOD-002 | HU-04 |
| [MESA-MOD-005 · Crear variantes de análisis y comparar simulaciones](issues/MESA-MOD-005-crear-variantes-analisis-y-comparar.md) | AFK | ready-for-agent | Done | MESA-MOD-003, MESA-MOD-004 | HU-05 |
| [MESA-MOD-006 · Construir la serie continua de resultados de producción](issues/MESA-MOD-006-consolidar-salidas-produccion-por-fechas.md) | AFK | ready-for-agent | Done | MESA-MOD-003, MESA-MOD-004 | HU-06 |
| [MESA-MOD-007 · Comparar operación real y óptima](issues/MESA-MOD-007-comparar-operacion-real-y-optima.md) | AFK | ready-for-agent | Done | MESA-MOD-002, MESA-MOD-006 | HU-07 |
| [MESA-MOD-008 · Reproducir corridas históricas en un submodo aislado](issues/MESA-MOD-008-reproducir-corridas-historicas-aisladas.md) | AFK | ready-for-agent | Done | MESA-MOD-006 | HU-08 |
| [MESA-MOD-009 · Retirar salidas reemplazadas conservando la reproducibilidad](issues/MESA-MOD-009-retirar-salidas-reemplazadas-y-conservar-snapshots.md) | AFK | ready-for-agent | Done | MESA-MOD-006, MESA-MOD-008 | HU-09 |
| [MESA-MOD-010 · Programar optimizaciones periódicas con horizonte móvil](issues/MESA-MOD-010-programar-produccion-con-horizonte-movil.md) | AFK | ready-for-agent | Done | MESA-MOD-009 | HU-10 |

## Orden de implementación

1. Activar los modos: **001**.
2. Completar las capas reales: **002**.
3. Habilitar selección real/proyectada y estados iniciales: **003 y 004**.
4. Con esas dependencias completas: **005** (análisis) y **006** (consolidación).
5. Desde la consolidación: **007** (real vs. óptimo) y **008** (réplica).
6. Completar retención: **009**.
7. Integrar programación periódica: **010**.

Las ramas independientes pueden implementarse cuando sus dependencias estén
completas. Esto describe el grafo de trabajo; no inicia agentes ni ejecuciones.

```mermaid
flowchart LR
  M001[001 Modos] --> M002[002 Reales efectivos]
  M002 --> M003[003 Reales y proyecciones]
  M002 --> M004[004 Estado inicial]
  M003 --> M005[005 Análisis]
  M004 --> M005
  M003 --> M006[006 Consolidación]
  M004 --> M006
  M002 --> M007[007 Real vs. óptimo]
  M006 --> M007
  M006 --> M008[008 Réplica]
  M006 --> M009[009 Retención]
  M008 --> M009
  M009 --> M010[010 Programación]
```

## Registro

MESA-MOD-010 comenzó y terminó el 2026-11-18 a cargo de Codex. Se probaron la
configuración y el historial por HTTP autenticado y navegador, dos horizontes
de 168 horas con Julia desde el CLI, su solapamiento con una corrida manual,
la retención, el reintento y la recuperación tras un faltante.
[Evidencia de MESA-MOD-010](evidencia/MESA-MOD-010.md).

MESA-MOD-009 comenzó el 2026-11-18, a cargo de Codex. Se usan las interfaces
confirmadas S2 (HTTP, resultados y descargas) y S1 (historial en navegador).
Se cerró el mismo día tras comprobar el solapamiento parcial, la retirada física,
la recuperación y la réplica con motor real. [Evidencia de MESA-MOD-009](evidencia/MESA-MOD-009.md).

MESA-MOD-008 comenzó el 2026-11-18, a cargo de Codex. Se aplican las interfaces confirmadas en `../validacion_tdd.md`. S2 cubre historial, snapshot, solicitud y aislamiento por HTTP autenticado. S1 cubre el submodo de reproducción en el navegador.

| Fecha | Evento | Evidencia |
| --- | --- | --- |
| 2026-11-18 | Inicio de MESA-MOD-007 por Codex | Solicitud de leer el paquete y aplicar el siguiente issue con TDD; interfaces S1/S2 ya acordadas. |
| 2026-11-18 | Cierre de MESA-MOD-007 | [Evidencia y capturas](evidencia/MESA-MOD-007.md): mediciones por activo, capas reales, alineación temporal, gráficos/tablas y procedencia. 124 pruebas Python verificadas entre SQLite/PostgreSQL, dos contratos con motor real incluidos, cinco recorridos de navegador y API/build correctos. Incidencias de limpieza PostgreSQL y foco Vitest resueltas por repetición dirigida y documentadas. |
| 2026-11-18 | Inicio de MESA-MOD-006 por Codex | Solicitud de leer el paquete completo y aplicar el siguiente issue con TDD; interfaces S1/S2 previamente acordadas. |
| 2026-11-18 | Cierre de MESA-MOD-006 | [Evidencia y capturas](evidencia/MESA-MOD-006.md): publicación atómica de horizontes, orden persistido, huecos, procedencia y recuperación. 48 pruebas Python aprobadas, cuatro contratos con motor real, seis recorridos de navegador y 379 pruebas frontend verificadas entre ejecución inicial y repetición dirigida. PostgreSQL no disponible; formato global preexistente documentado. |
| 2026-11-18 | Inicio de MESA-MOD-005 por Codex | Solicitud de leer todo el paquete y aplicar el siguiente issue con TDD; interfaces S1/S2 ya acordadas. |
| 2026-11-18 | Cierre de MESA-MOD-005 | [Evidencia y capturas](evidencia/MESA-MOD-005.md): copias independientes, procedencia, concurrencia y comparación real Base/Sensibilidad. 76 pruebas Python distintas aprobadas, 25 PostgreSQL omitidas, cinco recorridos de navegador y 379 pruebas frontend verificadas entre ejecución inicial y repeticiones documentadas. API, build y controles estáticos correctos. |
| 2026-11-17 | Alcance y desglose aprobados | Respuesta del usuario «apruebo» al desglose de diez entregas AFK. |
| 2026-11-17 | Publicación en el tracker local | Diez archivos de issue con aceptación pendiente, dependencias y demostración de cierre. |
| 2026-11-17 | Inicio de MESA-MOD-001 por Codex | Solicitud de implementar el siguiente issue con TDD. Interfaces S1/S2 acordadas en `../validacion_tdd.md`; ciclos verticales y bases aisladas. |
| 2026-11-17 | Inicio de MESA-MOD-002 por Codex | Nueva solicitud de aplicar el siguiente issue con TDD; se reutilizan las interfaces S1/S2 acordadas. |
| 2026-11-17 | Cierre de implementación de MESA-MOD-001 | [Evidencia y capturas](evidencia/MESA-MOD-001.md): 141 pruebas Python, recorridos públicos con Julia y UI de ambos modos. Verificación PostgreSQL pendiente por entorno no disponible; criterio señalado en el issue. |
| 2026-11-17 | Cierre de MESA-MOD-002 | [Evidencia y capturas](evidencia/MESA-MOD-002.md): capas reales por variante, ausencia/cero, actualización y retirada, concurrencia, snapshots y motores eléctricos v1/v2, hidro simple v2 y red v3. API, navegador y contratos generados verificados; sin cambio de esquema y sin entorno PostgreSQL. |
| 2026-11-17 | Inicio de MESA-MOD-003 por Codex | Nueva solicitud de leer el paquete completo y aplicar el siguiente issue con TDD; se reutilizan S1/S2. |
| 2026-11-17 | Cierre de MESA-MOD-003 | [Evidencia y capturas](evidencia/MESA-MOD-003.md): fuentes y políticas por entrada, capas proyectadas, selección mixta, snapshots y concurrencia. 147 pruebas Python y siete recorridos de navegador aprobados; motores reales, API y build verificados. 14 pruebas PostgreSQL omitidas por entorno no disponible e incidencia intermitente de Vitest documentadas. |

## Actualización del estado

MESA-MOD-004 comenzó y terminó el 2026-11-17, a cargo de Codex, mediante la
solicitud de leer todo el paquete y aplicar el siguiente issue con TDD.
[Evidencia de cierre](evidencia/MESA-MOD-004.md): estados reales y ajustes
puntuales, editor, snapshots y motores reales v1/v2/v3. 111 pruebas Python,
ocho de frontend y tres recorridos de navegador aprobados; 32 pruebas PostgreSQL
omitidas por entorno no disponible.

MESA-MOD-005 comenzó y terminó el 2026-11-18 a cargo de Codex. La copia desde
producción o análisis conserva capas y estados iniciales, registra su origen y
permite resolver conflictos antes de crearla. La comparación identifica ambas
alternativas y conserva sus snapshots e historial. Se verificó con motor real
y a 1440/390 px; PostgreSQL continúa sin entorno disponible.

MESA-MOD-006 comenzó y terminó el 2026-11-18 a cargo de Codex. Producción
consolida el horizonte completo por orden de solicitud, consulta los valores
sin depender del CSV y recupera publicaciones fallidas. La interfaz distingue
solver y consolidación, conserva rango/variable/vista al recargar y presenta
gráfico, tabla y procedencia.

MESA-MOD-007 comenzó y terminó el 2026-11-18 a cargo de Codex. Compara operación
real efectiva y óptimo consolidado con diferencia solo donde son comparables.
Admite mediciones del catálogo y propias del activo, ajustes auditados, estados
exactos y conflictos recuperables. Se verificaron SQLite, PostgreSQL aislado,
motor real y navegador.

MESA-MOD-008 terminó el 2026-11-18 a cargo de Codex. La réplica recuperó las
entradas originales tras cambiar fuentes, ajustes, política y parámetros y
retirar el despacho histórico de la fixture. La salida consolidada conservó
sus valores y procedencia. Se verificaron SQLite, PostgreSQL, los contratos
eléctricos e hidráulicos y el navegador. [Evidencia y capturas](evidencia/MESA-MOD-008.md).

Al comenzar una entrega, registrar responsable y fecha real. Al completarla,
adjuntar su evidencia de validación, marcar únicamente los criterios comprobados
y actualizar su estado y este tracker. `Todo` indica funcionalidad pendiente,
no documentación pendiente.

La definición de terminado y los contratos comunes están en
[decisiones](decisiones.md#validación-y-definición-de-terminado). No se modifican
los estados ni los criterios de los issues históricos de la mesa.
