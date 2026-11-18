# MESA-MOD-005 · Crear variantes de análisis y comparar simulaciones

Status: Done
Responsable: Codex · inicio y cierre 2026-11-18
Type: AFK
Triage: ready-for-agent
Source: [Decisiones aprobadas](../decisiones.md)
User stories covered: HU-05
Fecha de creación: 2026-11-17

## What to build

Completar el recorrido de sensibilidad manual desde producción o una variante de análisis: crear una copia independiente, cambiar series o parámetros, ejecutar y comparar resultados de corridas compatibles. La copia conserva la configuración elegida, ajustes y políticas, mientras sus revisiones posteriores son independientes. Reutilizar la comparación existente y preservar los resultados de análisis.

## Acceptance criteria

- [x] Copiar producción a análisis crea una nueva identidad y copia configuración, ajustes reales/proyectados y políticas por entrada observados de forma coherente.
- [x] Las originales pueden seguir compartidas; las capas manuales y sus revisiones pertenecen a la nueva variante. Editar cualquiera de las copias no modifica las demás.
- [x] Se registra variante y revisión de origen de la copia. Una modificación concurrente de la fuente no genera una copia parcial o incoherente.
- [x] La variante copiada conserva parámetros y vínculos del estado inicial, y resuelve el dato efectivo del inicio de su propia corrida conforme al contrato común.
- [x] Se puede modificar una serie o parámetro, ejecutar dos alternativas y comparar sus resultados compatibles desde análisis, con identidad y snapshot de cada corrida visibles.
- [x] Las comparaciones respetan activo, modelo/topología, unidad e intervalos; una incompatibilidad se explica sin calcular diferencias falsas.
- [x] Las corridas y cambios de análisis nunca actualizan la serie consolidada ni la configuración de producción, aunque compartan fechas y fuentes originales.
- [x] Los resultados e historial de análisis conservan la política existente; la retención específica de producción no se aplica a ellos.
- [x] Las pruebas del recorrido clonan producción, cambian un ajuste y un parámetro en una copia, ejecutan y comparan, recargan y verifican que producción y la otra variante permanecen intactas.
- [x] No se añade un generador de barridos automáticos ni una acción de promoción de análisis sobre producción.

## Blocked by

- [MESA-MOD-003](./MESA-MOD-003-combinar-reales-y-proyecciones-por-entrada.md)
- [MESA-MOD-004](./MESA-MOD-004-resolver-estado-inicial-real-corregible.md)

## Demostración de cierre

Crear alternativas Base y Sensibilidad desde producción, cambiar manualmente el valor del agua o un precio en una de ellas y comparar ambas corridas sin alterar los datos operativos.

Se completó con ciclos TDD sobre HTTP autenticado y navegador. El recorrido
real ejecuta Base y Sensibilidad, cambia el valor del agua y un ajuste inicial,
compara 30/0 MW (−30 MW) y verifica persistencia e independencia al recargar.
Ver [evidencia, capturas y límites](../evidencia/MESA-MOD-005.md),
[guía de uso](../guia_uso.md#crear-y-comparar-alternativas-de-análisis) y
[tracker](../tracker.md).

PostgreSQL no estaba disponible y queda sin verificar. La consolidación de
producción pertenece a 006; aquí se verifican el propósito de análisis y la
configuración e historial de producción intactos. No se modifica la retención.
