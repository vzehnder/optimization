# MESA-MOD-002 · Editar datos reales mediante original, manual y efectiva

Status: Done
Responsable: Codex · cierre 2026-11-17
Type: AFK
Triage: ready-for-agent
Source: [Decisiones aprobadas](../decisiones.md)
User stories covered: HU-02
Fecha de creación: 2026-11-17

## What to build

Permitir vincular una fuente real existente, consultar su original, editar ajustes en la tabla y ver la serie efectiva en ambos modos. Los ajustes son dispersos, versionados y propios de la variante. La preparación y ejecución de una entrada real consumen exactamente la efectiva mostrada y congelan sus valores y procedencia. Mantener la fuente original independiente para que siga recibiendo cargas por los mecanismos actuales.

## Acceptance criteria

- [x] La mesa permite identificar y consultar original, ajustes manuales y efectiva para una serie real, con activo, señal, unidad, intervalo y procedencia.
- [x] Guardar en la tabla modifica la capa manual de la variante, sin reescribir la original ni afectar a otra variante que la comparte.
- [x] La efectiva usa el ajuste cuando existe, incluido cero; en otro caso usa el original. Si faltan ambos, mantiene ausencia y no dibuja ni ejecuta un cero inventado.
- [x] Se puede añadir un ajuste a un intervalo permitido sin dato original, respetando la grilla, el contrato temporal y los límites de la señal.
- [x] Una nueva carga original válida actualiza los puntos sin ajuste. Los ajustes existentes mantienen prioridad sin caducar.
- [x] Retirar explícitamente un ajuste recupera el original vigente de ese intervalo, o ausencia si tampoco existe original. Una celda vacía no se convierte en cero.
- [x] Las revisiones manuales conservan autor, fecha, motivo y cambios; controles de revisión esperada detectan guardados concurrentes y un guardado sin cambios no crea revisiones ficticias.
- [x] Vista previa, gráficos, tabla y snapshot ejecutable resuelven los mismos valores efectivos. El snapshot identifica las revisiones original/manual y la procedencia de cada intervalo.
- [x] Resolver nuevas originales conserva validación de identidad, compatibilidad, cobertura y vigencia. Un cambio concurrente entre preparación y ejecución no produce un snapshot mezclado.
- [x] La adopción de series editadas con el mecanismo anterior no inventa ajustes históricos ni destruye sus revisiones; una copia completa preexistente puede seguir siendo una fuente explícita.
- [x] Pruebas del recorrido guardan 95 sobre un original 100, actualizan el original a 110, verifican efectiva 95, retiran el ajuste y verifican 110; cubren además cero, ausencia, recarga, conflicto y dos variantes independientes.

## Blocked by

- [MESA-MOD-001](./MESA-MOD-001-activar-produccion-y-analisis.md)

## Demostración de cierre

Editar un aporte real, ejecutar y comprobar el valor materializado; actualizar su original y retirar después el ajuste, observando las tres capas y el aislamiento respecto de otra variante.

Implementado con ciclos TDD sobre las interfaces públicas acordadas. Ver
[evidencia, comandos y capturas](../evidencia/MESA-MOD-002.md) y
[guía de uso](../guia_uso.md#corregir-una-medición-real). Verificados los motores
eléctricos v1/v2, hidro simple v2 y red hidráulica v3. Sin cambio de esquema SQL;
PostgreSQL no se declara verificado porque el entorno no está disponible.
