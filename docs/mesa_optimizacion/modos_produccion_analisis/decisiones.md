# Decisiones · Modos de producción y análisis

Fecha: 2026-11-17.
Estado: alcance y desglose aprobados por el usuario mediante «apruebo».
MESA-MOD-001 a 010 completados. [Tracker](tracker.md) · [Evidencia de programación con horizonte móvil](evidencia/MESA-MOD-010.md).

## Objetivo y contexto

La mesa debe servir tanto para preparar programas de operación con datos reales
o proyectados como para explorar alternativas. La referencia de la conversación
es el escenario 788, caso 742 y variante 760. Esos identificadores son contexto
de navegación, no constantes de implementación ni autorización para migrar ese
escenario durante esta tarea documental.

El repositorio mantiene un caso por escenario, variantes editables con revisiones,
snapshots ejecutables inmutables, resultados por corrida y programación con
horizonte móvil. La edición actual de la mesa publica una copia completa de una
serie; no equivale a las capas original/manual/efectiva aquí acordadas.

La interfaz de referencia mostró inicio de sesión en el navegador disponible.
El análisis de capacidades se apoyó en el código y en la documentación local;
no se verificaron visualmente los datos privados de esa mesa ni se ejecutaron
corridas sobre ella.

## Decisiones de producto aprobadas

### D01 · Dos modos dentro del mismo escenario

Producción y análisis conviven en el mismo escenario/caso. Cuando se activa
producción, el usuario elige una variante existente y el sistema crea una copia
destinada exclusivamente a producción. Hay exactamente una variante de
producción después de activarla. Las variantes existentes quedan en análisis
con sus identidades e historial intactos.

La salida consolidada de producción comienza vacía. No se importan resultados
anteriores automáticamente. El selector de producción no ofrece crear otras
variantes operativas. En análisis se pueden mantener varias variantes.

### D02 · Resolución fija de producción

Al activar producción se configura su resolución temporal. Las nuevas corridas
de producción deben respetarla y alinearse a una misma grilla. Análisis puede
usar otras resoluciones admitidas por el modelo. Cambiar la resolución de una
producción ya activa y migrar su salida queda fuera de este alcance.

### D03 · Tres capas para reales y proyecciones

Cada dato real o proyectado tiene:

1. **Original:** valores provenientes de las cargas masivas o automáticas ya
   disponibles. Conserva su propia identidad, revisión y procedencia.
2. **Manual:** ajustes dispersos por fecha e intervalo, propios de una variante.
   No sobrescribe la fuente original.
3. **Efectiva:** usa el ajuste manual cuando existe y el original en los demás
   puntos. Alimenta gráficos y preparación de las entradas correspondientes.

Un cero manual es un valor válido, no ausencia de ajuste. Si no existe ni
original ni ajuste, el dato queda ausente; no se transforma en cero.
Un ajuste puede completar un intervalo sin dato original.

Los ajustes duran hasta que se retiren explícitamente. Actualizar la original
no los elimina. Quitar un ajuste vuelve a mostrar el valor original vigente, o
ausencia si no lo hay. La efectiva conserva la procedencia de cada valor.

### D04 · Prioridad por entrada en ambos modos

Cada entrada de cada variante tiene una política persistida:

| Política | Resolución de cada intervalo |
| --- | --- |
| Prioridad real, predeterminada | Real efectiva; si falta, proyectada efectiva; si faltan ambas, entrada incompleta. |
| Usar proyectada | Proyectada efectiva aunque exista real; si falta, entrada incompleta, sin volver silenciosamente al real. |

Ejemplo: aportes con prioridad real y precios proyectados en la misma corrida.
Las prioridades se aplican después de resolver las capas original y manual de
cada clase de dato. El usuario puede identificar qué fuente se usó en cada
intervalo; una proyección de respaldo nunca se etiqueta como medición real.

La falta de una entrada necesaria bloquea la corrida e identifica activo,
variable e intervalo. Las elecciones y los valores resueltos quedan congelados
en el snapshot. La comparación con operación real consulta siempre la real
efectiva, sin completarla con pronósticos.

### D05 · Estado inicial real, corregible manualmente

El volumen de embalses, la energía almacenada y los demás estados iniciales
admitidos se obtienen del dato real efectivo correspondiente al inicio de la
corrida. El usuario puede ajustarlo manualmente mediante esa misma capa.

Sin un dato real o ajuste manual válido para ese inicio, la ejecución se
bloquea. No se sustituye automáticamente por una proyección, un resultado
óptimo anterior, cero o una medición antigua. La selección de proyecciones de
D04 corresponde a las series exógenas y no elimina esta regla para el estado
inicial. El snapshot registra valor, instante, unidad y procedencia.

### D06 · Independencia de las variantes de análisis

Las fuentes originales pueden compartirse. Los ajustes manuales, las políticas
por entrada y la configuración pertenecen a cada variante. Copiar producción a
análisis copia su configuración y ajustes vigentes, con identidades propias.
Cambios posteriores en una copia no modifican las otras.

Las sensibilidades del primer alcance son manuales: copiar, cambiar datos o
parámetros, ejecutar y comparar resultados. No se incluyen barridos automáticos
ni promoción de una variante de análisis sobre la variante de producción.
Las corridas de análisis conservan su historial de resultados existente.

### D07 · Serie de salida consolidada por fechas

La salida operativa es una serie por activo y variable que puede abarcar muchos
horizontes sucesivos. Las fechas nunca optimizadas aparecen vacías.

Una corrida exitosa de producción aporta **todo el horizonte calculado**. En
las fechas solapadas reemplaza los valores anteriores; fuera de ellas conserva
los valores vigentes. Ejemplo con días completos e inclusivos:

| Corrida | Días calculados | Resultado consolidado tras completar ambas |
| --- | --- | --- |
| R1 | 1 a 7 | Días 1 a 4: valores de R1. |
| R2, posterior | 5 a 10 | Días 5 a 10: valores de R2. |

Cada punto conserva la identidad de la corrida y del snapshot que lo originó.
Una ejecución fallida o cancelada no altera lo consolidado. Réplicas y corridas
de análisis tampoco lo alteran. Se pueden optimizar fechas históricas: la vista
representa el óptimo vigente para esas fechas, no necesariamente el programa
que estuvo disponible antes de operar.

### D08 · Comparar operación real y óptima

Se utilizan el catálogo y las herramientas actuales de carga y edición. No se
desarrolla un nuevo conector de mediciones externas en esta entrega.

La mesa permite vincular una medición real compatible a cada activo y variable
de salida. Presenta real efectiva y óptimo consolidado, además de su diferencia
cuando ambos están disponibles y son comparables. Gráficos y tablas usan la
misma selección, con unidad, intervalos y procedencia visibles.

Los datos originales y los ajustes siguen siendo inspeccionables. La diferencia
se define como **óptimo − real** y no se interpreta automáticamente como ahorro,
mejora causal ni incumplimiento operativo.

### D09 · Historial de entradas y reproducción aislada

Se conservan los snapshots completos de entradas y los metadatos de las nuevas
corridas de producción. Los valores de salida reemplazados no deben conservarse
como historial consultable; para recuperarlos se recalcula.

La reproducción se inicia eligiendo una corrida anterior en un submodo. Usa sus
entradas congeladas, no las fuentes actuales. Genera una corrida nueva con
referencia a la original y propósito de réplica, cuyo resultado es consultable
de forma aislada. No restaura datos sobre la variante operativa ni actualiza la
serie consolidada. Para experimentar con cambios se usa análisis.

No se promete comparar la réplica contra una salida original que ya se retiró,
ni igualdad numérica exacta entre versiones distintas del motor o solver.

### D10 · Corridas manuales y periódicas

Producción admite ejecución manual y programación automática con frecuencia y
horizonte móvil. Ambas operan sobre la misma variante, resolución y serie de
salida, y aplican las mismas reglas de preparación y snapshot.

Cada disparo resuelve las revisiones vigentes válidas de sus fuentes originales,
sus ajustes y políticas, y el estado inicial del nuevo horizonte. Reutiliza la
programación, cola y motor existentes; no se crea otro sistema de ejecución.
Los problemas de cobertura o validación se muestran como fallos del disparo y
no modifican los resultados vigentes.

## Contratos de implementación derivados

Estos criterios concretan las decisiones anteriores para que los issues sean
implementables y verificables. No agregan nuevos modos ni servicios.

- **Identidad y acceso:** usar escenario, caso, variante, activo y señal por sus
  identidades estables. Validar pertenencia y permisos en servidor; nombres,
  selección de modo o parámetros de URL no conceden acceso.
- **Tiempo:** rangos internos `[inicio, fin)` con zona explícita. Fijar resolución,
  zona y alineación de producción. No interpolar, convertir unidades, arrastrar
  estados ni remuestrear silenciosamente. Conservar las transformaciones
  explícitas que ya admite cada contrato de modelo. Un estado de fin de período
  y una magnitud promedio requieren alineaciones distintas y documentadas.
- **Fuentes cambiantes:** una carga original válida puede actualizar la efectiva
  sin eliminar ajustes. Resolver y validar revisiones coherentes al preparar y
  ejecutar; si cambian entre ambos pasos, rechazar o volver a preparar de forma
  explícita, sin mezclar revisiones. No suprimir los controles de vigencia,
  cobertura, límites o compatibilidad existentes para permitir la automatización.
- **Concurrencia:** ordenar las solicitudes de producción con una secuencia
  persistida. Por intervalo gana la solicitud más reciente que terminó con
  resultados válidos. Una corrida antigua que termina tarde no revierte una
  solicitud posterior ya consolidada; puede completar tramos que esta no cubre.
  Una solicitud posterior fallida no desplaza valores válidos.
- **Publicación de resultados:** consolidar de forma atómica e idempotente una
  corrida completa y validada. Un fallo al consolidar es recuperable y visible;
  el éxito del solver por sí solo no implica que se actualizó la serie operativa.
  La serie consolidada guarda sus valores, no solo referencias a archivos que
  posteriormente podrán retirarse.
- **Snapshot autosuficiente:** conservar valores efectivos materializados,
  revisiones y hashes originales/manuales, políticas y selección por intervalo,
  estado inicial, rango, resolución, topología, parámetros, reglas aplicadas y
  configuración/versiones de ejecución. La réplica no depende de reconstruir
  entradas desde catálogos mutables ni de recalcularlas con reglas actuales.
- **Compatibilidad de réplica:** registrar contrato, versión del motor/solver,
  opciones y dependencias necesarias. Si no se puede ejecutar el contrato
  histórico, explicar el bloqueo; no sustituirlo silenciosamente por el actual.
- **Retención acotada:** retirar copias de salidas reemplazadas tanto de índices
  como de artefactos elegibles; borrar solo índices dejaría disponibles los
  resultados por el mecanismo de fallback. Hacerlo únicamente después de
  asegurar la salida consolidada y el snapshot íntegro. Conservar los tramos
  todavía vigentes aunque ya no exista el archivo completo de la corrida fuente.
- **Protección de referencias:** la política nueva no se aplica a corridas
  anteriores a la activación, análisis, réplicas, fuentes de entrada ni sus
  revisiones. No romper publicaciones o referencias con retención protegida:
  identificarlas y reportar la conservación excepcional de sus artefactos, sin
  confundirla con el historial ordinario. No se añade un flujo de publicación
  externa en este paquete.
- **Contratos existentes:** cubrir los modelos eléctricos v1/v2, hidro simple
  v2 y red hidráulica v3 que ya admite la mesa, cada uno por su camino actual.
  No se crea un motor nuevo ni una cooptimización eléctrica/hidráulica adicional.
  No inferir ajustes manuales históricos restando series sin procedencia probada.

## Historias de usuario

| Historia | Como usuario quiero… | Issues |
| --- | --- | --- |
| HU-01 | Activar producción y alternar con análisis conservando mis variantes. | 001 |
| HU-02 | Corregir datos reales en tabla sin perder la original y ver la efectiva. | 002 |
| HU-03 | Corregir proyecciones y elegir por entrada reales o proyecciones. | 003 |
| HU-04 | Iniciar cada corrida con un estado real que pueda corregir manualmente. | 004 |
| HU-05 | Crear alternativas independientes y comparar sensibilidades manuales. | 005 |
| HU-06 | Consultar una serie óptima continua actualizada por cada horizonte. | 006 |
| HU-07 | Comparar la operación medida con el óptimo vigente. | 007 |
| HU-08 | Recalcular una corrida anterior con sus entradas originales. | 008 |
| HU-09 | Conservar reproducibilidad sin almacenar las salidas reemplazadas. | 009 |
| HU-10 | Ejecutar producción periódicamente o bajo demanda con las mismas reglas. | 010 |

## Validación y definición de terminado

Cada issue entrega comportamiento completo: persistencia y migración cuando
corresponda, API autorizada, interfaz, pruebas observables y documentación de
uso. Los datos de ejemplo deben ser aislados de los proyectos reales.

- Probar valores literales y comportamiento, no copias del algoritmo: cero
  manual, retirada de ajuste, fuente actualizada, selección proyectada, dato
  ausente, estados iniciales y persistencia tras recargar.
- Probar dos variantes y los dos modos para demostrar aislamiento, junto con
  conflictos de edición y acceso fuera del contexto autorizado.
- Demostrar R1 días 1–7 / R2 días 5–10, huecos, fallo, reintento y finalización
  fuera de orden; verificar cada tramo y su procedencia.
- Demostrar una réplica después de modificar originales, ajustes y parámetros
  actuales y después de retirar las salidas históricas; verificar que producción
  permanece idéntica y las entradas ejecutadas coinciden con el snapshot elegido.
- Verificar unidades e instantes en mediciones y resultados, incluidos cambios
  de hora cuando proceda. Diferencias solo donde haya dos valores compatibles.
- Los cambios de materialización o ejecución se prueban con el motor real en
  los contratos afectados. Los de esquema se comprueban en SQLite y PostgreSQL
  conforme a las capacidades de prueba existentes; registrar cualquier entorno
  no disponible sin declararlo verificado.
- Incluir pruebas del recorrido público y comprobación de la interfaz donde
  cambie. Actualizar los contratos de API generados y ejecutar las verificaciones
  existentes pertinentes. Registrar evidencia al implementar, no al planificar.

## Relación con las decisiones existentes

- [Cardinalidad escenario/caso](../../series_tiempo/iter5/issues/BESS-TS5-006-resolve-scenario-and-case-cardinality-in-schema-and-ui.md): se mantiene uno a uno.
- [Variantes, revisiones y snapshots](../variantes_y_corridas.md): se reutilizan identidades, concurrencia y trazabilidad.
- [Contratos de la mesa](../decision_record_mesa001.md): se amplía la comparación para admitir mediciones reales explícitas.
- [Semántica TS-4 de resultados](../../series_tiempo/iter4/decision_record_ts4_result_semantics.md): se conserva la separación entre resultados y catálogo editable de entradas.
- [Retención TS-5](../../../app/result_retention.py): hoy solo retira índices reconstruibles y protege artefactos. MESA-MOD-009 introduce una excepción explícita y acotada para las nuevas salidas de producción, preservando snapshots y referencias protegidas.
- [Programación existente](../../series_tiempo/iter6/issues/BESS-TS6-008-schedule-reruns-using-case-variant-and-date-range.md) y [horizonte móvil](../../series_tiempo/iter6/issues/BESS-TS6-009-run-rolling-horizon-automation-with-auditable-snapshots.md): se amplían para usar la nueva preparación y consolidación.

Los documentos e issues previos no se reescriben ni se cierran como parte de
esta planificación. El [tracker nuevo](tracker.md) registra sus propias entregas.
