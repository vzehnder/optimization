# Uso de producción y análisis

## Activar producción

1. Abre la mesa del escenario y selecciona la variante de análisis que servirá
   de origen. Guarda o descarta las ediciones pendientes.
2. Pulsa **Activar producción**. El formulario identifica la variante elegida.
3. Configura la resolución en horas, una zona IANA (por ejemplo,
   `America/Santiago`) y el anclaje con offset, por ejemplo,
   `2026-11-17T00:00:00-03:00`.
4. Pulsa **Crear variante de producción**. Se copia la configuración guardada
   con sus vínculos y procedencia; las identidades e historiales de análisis
   permanecen intactos.

Solo hay una variante operativa por caso. La resolución, zona y alineación
quedan fijas; no existe una acción para cambiarlas después de activar.
Una repetición de la misma solicitud no crea otra copia. Si otra sesión ya
activó una configuración diferente, la API informa el conflicto.

## Alternar y ejecutar

**Análisis** y **Producción** seleccionan el modo de trabajo. El indicador de
modo activo es independiente de **Antes / Comparar / Después**, que siguen
siendo vistas de una corrida. En análisis se conserva el selector de variantes
y **Crear otra variante**. En producción el selector muestra su única variante.

El contexto queda en la URL y se recupera al recargar. El servidor determina
el modo desde la identidad de la variante: cambiar un texto o parámetro de
URL no reclasifica corridas. Al volver a análisis se recupera la variante de
análisis anterior, o la fuente de activación al abrir un enlace nuevo.

Un cambio de modo con parámetros pendientes ofrece guardar, descartar o seguir
editando. Durante la edición de una tabla o de activos se termina primero ese
editor, que conserva sus propios controles de cambios pendientes.

Usa **Preparar ejecución** como hasta ahora. Producción muestra su resolución
fija; el camino eléctrico también fija la zona. La red hidráulica conserva
sus fechas de solicitud en UTC, mostrando además la zona y el anclaje
operativos. Inicio y fin exclusivo deben caer en la grilla; sus intervalos
representan duración transcurrida, incluso en cambios de hora local.
Análisis conserva las resoluciones y transformaciones explícitas del modelo.

Valida y ejecuta. La corrida registra su propósito y variante de forma
persistente. La recuperación, el progreso, los resultados y los errores usan
el mismo worker y los mismos snapshots que antes. Los requisitos de cobertura,
estado del modelo, fuentes vigentes y validación siguen aplicándose.

## Corregir una medición real

1. En **Datos**, vincula al activo y a la variante una fuente existente,
   clasificada como **real**, con revisión **actual** y unidad compatible.
   Las fuentes fijadas a una revisión histórica conservan su consulta histórica.
2. En la mesa, selecciona la entrada y abre **Tabla → Editar entrada**. El editor
   identifica variante, objeto, señal, zona y revisión original, y presenta
   **Original / Manual / Efectiva / Procedencia** por intervalo `[inicio, fin)`.
3. Introduce únicamente los ajustes necesarios. **0** es un valor válido.
   Un campo vacío no se guarda como cero. Para completar una medición ausente,
   amplía el período de preparación: los intervalos deben pertenecer a la grilla
   de la fuente y respetar los límites de la señal.
4. Indica el motivo, confirma el alcance y guarda. Al recargar, los gráficos,
   la tabla y la preparación usan la efectiva. El historial conserva autor,
   fecha, motivo y cambios de cada revisión manual.

Los ajustes pertenecen a la variante; dos variantes pueden compartir original
y tener correcciones distintas. Producción y análisis usan el mismo editor.
La original sigue recibiendo cargas mediante los mecanismos existentes. Una
nueva revisión original válida actualiza los intervalos sin ajuste y conserva
la prioridad de los ajustes guardados, sin fecha de caducidad.

**Retirar ajuste** vuelve al original vigente o a ausencia si no existe. Por
ejemplo: original 100, ajuste 95, nueva original 110 → efectiva 95; al retirar
el ajuste → efectiva 110. Una retirada también queda en el historial.

Si otra sesión cambia la original, el vínculo o la variante durante la edición,
el guardado devuelve conflicto y conserva el borrador. **Recargar y comparar**
muestra las diferencias; **Usar revisión actual** descarta expresamente el
borrador. Cerrar o navegar con cambios pendientes permite seguir editando o
descartarlos. Repetir los mismos valores no crea una revisión manual nueva.

Una fuente incompatible, archivada, alterada o con otra grilla requiere revisar
el vínculo en Datos. Una ausencia dentro del período de ejecución bloquea la
preparación e identifica la entrada afectada; no se sustituye por cero. Si las
entradas cambian después de validar, vuelve a validar antes de ejecutar.
El snapshot conserva los valores materializados, revisiones y hashes de ambas
capas y la procedencia por intervalo; las ediciones posteriores no lo cambian.

Una copia completa creada por el editor anterior puede seguir seleccionada
como original explícita. Sus diferencias no se convierten automáticamente en
ajustes históricos.

## Combinar reales y proyecciones por entrada

1. Vincula la entrada desde **Datos** a una fuente canónica actual, clasificada
   como real o proyección (`forecast`). Se siguen usando las cargas y el catálogo
   existentes; las fuentes heredadas o fijadas mantienen su contrato anterior.
2. Abre **Fuentes por entrada** y selecciona la señal, o **Tabla → Editar entrada**
   desde un panel. El listado incluye los precios de compra y venta de la red,
   configurables por separado sin crear un panel. En **Fuentes y política de esta entrada**
   elige las fuentes real y proyectada compatibles que quieras utilizar. Conserva
   al menos una fuente. El servidor valida pertenencia, magnitud, unidad,
   clasificación y grilla; no basta con introducir el identificador de otra señal.
3. Elige **Prioridad real**, predeterminada, para usar la real efectiva y completar
   sus intervalos ausentes con la proyectada efectiva. **Usar proyectada** usa
   exclusivamente esa clase, aunque exista una medición real. Si falta un valor
   necesario, la ejecución se bloquea e identifica activo, variable e intervalo.
4. Pulsa **Guardar fuentes y política**. La selección pertenece a esa entrada y
   variante. Puedes usar, por ejemplo, aportes con prioridad real y CMg proyectado
   en la misma corrida. Recargar conserva ambas elecciones.
5. **Capas reales** y **Capas proyectadas** abren originales, ajustes y efectivas
   independientes. Guarda o descarta una edición antes de cambiar fuentes o capa.
   Se aplican las mismas reglas de cero, retirada explícita, auditoría y conflicto
   descritas arriba. Una proyección nueva conserva sus ajustes manuales.

La selección ocurre **después** de resolver ambas capas. Un ajuste real puede
completar un intervalo sin medición y ganar a la proyección con prioridad real.
Una proyección de respaldo se muestra como **Proyección**, nunca como medición.
La tabla identifica la clase y el origen de cada valor; el detalle del gráfico
presenta las mismas etiquetas, incluyendo los orígenes de un intervalo agregado.

Las dos fuentes de una entrada comparten zona y grilla compatible. No se convierten
unidades ni se interpolan valores al seleccionarlas. En red hidráulica se conserva
el remuestreo explícito del preparador: promedio ponderado por duración para
aportes/precios y máximo para caudales mínimos. El snapshot registra esa
transformación, políticas, valores elegidos, clases, revisiones y hashes de las
originales y ajustes. Los estados iniciales se resuelven mediante mediciones
reales o ajustes puntuales, como se explica a continuación; no usan proyecciones.

La comparación histórica usa la selección congelada, aunque lleguen nuevos reales
o cambie la política actual. Si una original o ajuste cambia después de preparar,
vuelve a validar antes de ejecutar. Activar producción copia las selecciones y
ajustes; editar la copia no cambia análisis.

MESA-MOD-003 añade `GET/POST .../mesa/inputs/{object_id}/{signal_key}/sources`
y `GET/POST .../projected-layers`. `GET .../mesa/input-sources` lista las entradas
canónicas actuales de la variante. `sources` devuelve selección, política,
candidatos compatibles y huella `expected`; guardar exige esa huella y
confirmación. Las capas proyectadas usan el mismo contrato de cambios dispersos
que `real-layers`. Se reutilizan las revisiones de variante, sin tablas nuevas.

Ver [evidencia de selección real/proyectada](evidencia/MESA-MOD-003.md).

## Estado inicial de cada corrida

1. Abre **Preparar ejecución**, elige el inicio y pulsa **Editar estados iniciales**.
   Si hay varios activos, selecciona el BESS o embalse que quieres preparar.
2. Elige **Medición real de estado**, declara su convención de inicio o fin
   y pulsa **Guardar medición**. La tabla muestra **Original / Manual / Efectiva**.
3. Para corregir o completar ese instante, escribe el **Ajuste manual**, indica
   el motivo y pulsa **Guardar ajuste**. **Retirar ajuste** recupera la original
   vigente o muestra ausencia; también requiere motivo.
4. Cierra el editor, valida y ejecuta. Si falta el estado, completa la medición
   o guarda un ajuste para el inicio indicado antes de volver a validar.

La energía BESS (MWh) y el volumen de embalse (hm³) se resuelven para el
**instante exacto de inicio**. La energía o el volumen heredados del modelo se
muestran como referencia: no equivalen a una medición ni a un ajuste permanente.

Las mediciones usan el catálogo y sus cargas actuales, con tipo semántico
**Energía almacenada** (`stored_energy`) o **Volumen de embalse**
(`reservoir_volume`), clase real y agregación de muestra `last`. Declara si la
muestra corresponde al inicio o al fin del período. Una muestra de fin puede
inicializar una corrida que empieza exactamente en ese fin; no se promedia ni
se arrastra desde otro instante.

En **Datos → Variantes por Excel**, **Cota de embalse** y **Generación real** son
mediciones opcionales. Puedes omitir las hojas o dejar celdas vacías. Ingresa la
cota en metros al inicio del intervalo y la generación media medida por central
en MW durante el intervalo. Un cero en generación indica que la central estuvo
sin generar. Para ejecutar una variante Excel con embalse se usa la cota del
instante de arranque y la curva guardada del embalse para obtener el volumen
inicial. Las cotas posteriores y la generación medida sirven de referencia.

Un ajuste manual identifica variante, activo e instante, admite cero dentro de
los límites físicos y conserva autor y motivo. Prevalece sobre la original
actualizada hasta retirarlo. Sin ninguno de los dos valores para el nuevo inicio,
la corrida queda bloqueada. Cambiar la fecha exige resolver ese nuevo instante.

La preparación y el snapshot conservan valor, unidad, instante, procedencia y
revisiones de origen. Si cambia la fuente después de validar, vuelve a validar;
las correcciones posteriores no modifican una corrida ya materializada.

El editor protege los cambios pendientes al cerrar o navegar. Ante un conflicto,
**Recargar y comparar** actualiza original y efectiva conservando tu borrador.
Producción copia la configuración y los ajustes al activarse; después mantiene
sus correcciones independientes. Cada disparo de producción resuelve el estado
real del nuevo inicio y guarda su procedencia.

Ver [evidencia de estados iniciales](evidencia/MESA-MOD-004.md).

## Crear y comparar alternativas de análisis

1. Desde **Producción**, pulsa **Copiar a análisis**. Desde una variante de
   **Análisis**, usa **Crear otra variante**. Guarda o descarta antes los
   parámetros pendientes y termina los editores de entradas o activos.
2. Escribe un nombre, por ejemplo **Base** o **Sensibilidad**, revisa la variante
   y la revisión de origen y pulsa **Duplicar variante guardada**. La mesa abre
   la nueva identidad en análisis y conserva ese contexto al recargar.
3. La copia conserva base, parámetros, vínculos, políticas, ajustes reales y
   proyectados y configuración de estados iniciales. Las originales compartidas
   siguen sus cargas vigentes; los ajustes y las revisiones son independientes.
   El estado inicial se resuelve para el inicio concreto de cada nueva corrida.
4. Cambia y guarda un ajuste o un parámetro en Sensibilidad, valida y ejecuta.
   Ejecuta también Base. En **Resultados de ejecución**, elige una corrida,
   pulsa **Comparar** y selecciona la otra en **Ejecución de referencia**.
   Revisa las identidades de variante, revisión, corrida y snapshot de ambos lados.
5. Gráfico y tabla muestran la misma comparación. La diferencia de las salidas
   es **después − antes**; una topología, unidad o grilla incompatible se explica
   sin calcular diferencias. Las entradas exógenas siguen mostrando las entradas
   congeladas de la corrida seleccionada según el contrato existente.

Si otra sesión modifica la variante fuente antes de copiar, aparece un conflicto.
**Revisar revisión actual de origen** conserva el nombre que escribiste y carga
la revisión vigente; después puedes volver a duplicar. Una original actualizada
debe seguir siendo compatible con su contrato y grilla para poder copiarla.

El origen de la copia queda visible como variante/revisión. Editar o ejecutar
análisis conserva producción y las demás alternativas. Sus resultados mantienen
el historial existente. Esta entrega cubre sensibilidades manuales.

La ruta existente `POST /api/scenarios/{id}/case/variants/{variant_id}/clone`
admite `expected_revision_id`, que la mesa siempre envía. Una revisión obsoleta
devuelve 409 antes de crear la copia. Los consumidores anteriores que omiten
ese campo conservan la copia de la configuración vigente. La procedencia queda
en `configuration.copy_origin`; se reutiliza el esquema de revisiones.

Ver [evidencia y capturas de alternativas](evidencia/MESA-MOD-005.md).

## Consultar resultados e historial

La activación no importa resultados previos. Desde MESA-MOD-006, cada nueva
corrida exitosa de producción incorpora automáticamente su horizonte completo
a una salida operativa persistida. Los resultados individuales siguen disponibles
en el historial de producción.

1. En **Producción**, abre **Salida operativa consolidada**.
2. Indica inicio y fin exclusivo con offset y pulsa **Consultar salida**.
   Ambos límites deben respetar la grilla fija. La ventana inicial comprende
   24 intervalos desde el anclaje; el máximo por consulta es 100000 intervalos.
3. Selecciona **Activo y variable de salida** y alterna **Gráfico / Tabla**.
   El rango, variable y presentación permanecen en la URL tras recargar.
4. En **Valores y procedencia por intervalo**, despliega la procedencia para
   consultar run, snapshot, hash, instante y orden de solicitud. La tabla expresa
   los intervalos en UTC y distingue los estados de fin de período de los promedios.

**Sin optimizar** significa que ninguna corrida válida publicó ese intervalo;
**Ausente en este snapshot** indica que la corrida vigente no modeló ese activo
o señal. Ambas ausencias quedan vacías, sin convertirse en cero ni interpolarse.
La identidad técnica del objeto y señal conserva la trazabilidad al cambiar nombres
o topología. No se reutilizan identidades retiradas.

Por intervalo gana la solicitud más reciente que terminó con resultados válidos.
Por ejemplo, R1 cubre días 1–7 y R2 cubre días 5–10: se conservan 1–4 de R1 y
5–10 de R2, aunque R1 termine después. Una solicitud fallida o cancelada no borra
la salida anterior. Esta salida es el óptimo vigente y puede incluir recálculos
posteriores a la operación.

**Solicitudes y consolidación** presenta por separado el estado del solver y
la publicación de sus resultados. Si el solver terminó pero la consolidación
está pendiente o falló, conserva los artefactos y corrige la causa indicada antes
de pulsar **Reintentar consolidación**. El reintento es idempotente y no vuelve a
ejecutar Julia. Una publicación incompleta revierte todos sus intervalos y mantiene
la serie anterior. Una vez consolidada, la consulta ya no depende del CSV fuente.

Los historiales y selectores de referencia de ambos modos están separados.
Las variantes de análisis del mismo caso siguen pudiendo comparar sus corridas.

## Retención de resultados reemplazados

Al consolidar un solapamiento, producción conserva los valores vigentes de
cada corrida. En el ejemplo anterior, puedes seguir consultando los cuatro
primeros días de R1 y su procedencia. Para recuperar el despacho completo de
los siete días, abre **Historial de ejecuciones**, inspecciona el snapshot de
R1 y pulsa **Reproducir corrida**.

La política se registra al solicitar una nueva corrida de producción. Las
corridas anteriores a la instalación, las de análisis y las réplicas conservan
su política previa. La limpieza administrativa TS-5 sigue retirando índices
reconstruibles. La retirada automática de producción comprueba el snapshot,
la procedencia y los intervalos consolidados antes de eliminar los índices,
`dispatch.csv`, `asset_dispatch.csv`, `summary.json` y el informe opcional
`plots/dispatch_report.html`, que contiene valores de despacho. Se conservan las
entradas, el modelo resuelto, sus metadatos y los registros del motor.

El historial identifica los despachos retirados y las referencias que protegen
una salida, incluida una publicación en borrador. Si otra corrida o fuente
comparte un archivo, el historial identifica esa referencia y se retiran las
demás copias elegibles. Los enlaces previos a
resultados retirados responden HTTP 410. El snapshot y las descargas de
auditoría siguen disponibles. Una reindexación forzada omite ese despacho.

Si falla la limpieza, consulta la causa en **Solicitudes y consolidación**.
Una vez corregida, pulsa **Reintentar retirada**. La siguiente consolidación
del caso también reintenta el trabajo pendiente. Durante una retirada
interrumpida, los enlaces al despacho completo responden HTTP 409. La consulta
operativa por intervalo sigue disponible durante la recuperación.

## Reproducir una corrida de producción

1. En **Producción**, abre **Historial de ejecuciones**. Cada fila indica el período, el snapshot, cuántos intervalos siguen vigentes y si está disponible el despacho histórico por activo.
2. Pulsa **Inspeccionar snapshot de corrida**. En **Entradas congeladas** puedes consultar el documento que recibió el motor, incluidos los valores por período, el estado inicial, los parámetros y la topología. **Procedencia y opciones de ejecución** identifica las revisiones y las fuentes registradas.
3. Pulsa **Reproducir corrida**. Aparecerá una réplica con su propio número y el progreso del worker. Puedes recargar la página durante la ejecución. Al terminar, **Despacho recalculado por componente** muestra los resultados de esa réplica.
4. Si has reproducido varias veces la misma corrida, elige la que quieras consultar en **Réplica a consultar**. **Volver al historial** recupera la mesa operativa. Para cambiar entradas y ensayar alternativas, usa **Análisis**.

La retirada del despacho original permite seguir reproduciendo mientras se conserven el snapshot y un entorno compatible. Si falta la huella de entradas o el entorno histórico verificable, la pantalla explica el bloqueo. Las corridas anteriores al registro de versiones de ejecución pueden seguir mostrando sus entradas aunque la reproducción esté bloqueada.

La consulta y la solicitud usan `GET` y `POST` en `/api/scenarios/{scenario_id}/mesa/production/runs/{run_id}/replicas`. Ambas comprueban el caso de producción. El POST requiere CSRF, `case_id` e `idempotency_key`. Reenviar la misma solicitud recupera su réplica.

## Comparar con la operación real

1. Tras consolidar una corrida, abre **Salida operativa consolidada**, consulta
   el período y selecciona el activo y la variable. Marca **Comparar con operación
   real**; la selección y la presentación permanecen en la URL al recargar.
2. Selecciona **Medición real de operación**, revisa su convención de inicio o fin
   y pulsa **Guardar medición**. El selector muestra fuentes compatibles del
   catálogo y series propias del activo, publicadas mediante las cargas existentes
   de **Datos**. La fuente debe ser real, actual, de la magnitud y unidad exactas.
3. Alterna **Gráfico / Tabla**. Se muestran **Real efectiva**, **Óptimo consolidado**
   y **Óptimo − real**. La tabla permite inspeccionar original, manual, efectiva,
   diferencia y procedencia. Un hueco dice **Sin dato** y no genera diferencia;
   cero sí es una medición. Nunca se completa la referencia con proyecciones.
4. En la tabla, pulsa **Corregir** para el intervalo, introduce un valor y motivo
   y guarda. **Retirar ajuste** recupera la original vigente o deja ausencia.
   La corrección persiste al recargar y no modifica el snapshot ejecutado.
   El historial manual conserva autor, fecha, motivo y cambios.
5. Si otra sesión cambia los datos, **Recargar y comparar** conserva tu borrador
   y muestra la revisión actual antes de volver a guardarlo. Cerrar o navegar
   con un ajuste pendiente permite seguir editando o descartarlo.

| Variable medida | Unidad | Contrato temporal |
| --- | --- | --- |
| Carga/descarga BESS, generación renovable y vertimiento renovable | MW | Promedio del mismo intervalo (`mean`) |
| Generación hidráulica | MW | Promedio del mismo intervalo (`mean`) |
| Caudal turbinado, vertido y de tramo hidráulico | m³/s | Promedio del mismo intervalo (`mean`) |
| Energía almacenada BESS | MWh | Muestra de estado (`last`) |
| Volumen de embalse | hm³ | Muestra de estado (`last`) |
| Cota de embalse | m | Muestra de estado (`last`) |

Los estados se comparan en el instante exacto del fin del período óptimo. Si la
fuente etiqueta el inicio, se usa ese instante: no se desplaza artificialmente
su valor al fin. En el gráfico son puntos sin unión; potencias y caudales son
segmentos por intervalo. No hay conversión, interpolación ni remuestreo implícitos.
Los offsets distinguen las horas locales repetidas en un cambio de hora.

Energía y volumen comparten fuente y ajustes con **Estado inicial real**. Por
ejemplo, corregir el volumen al fin de una hora también corrige el estado inicial
de una próxima corrida que comience exactamente allí. Una ejecución ya guardada
conserva su estado congelado. Los límites físicos del modelo siguen aplicándose.

Una nueva revisión compatible de la original actualiza los valores sin ajuste.
Si cambia de zona o convención, la vista exige revisar la asociación y no calcula
diferencias con ese contrato inválido. Antes de cambiar una fuente de potencia,
caudal o cota con ajustes, retira sus correcciones. Las fuentes y correcciones de
producción permanecen separadas de las variantes de análisis existentes.

La procedencia identifica fuente/revisión/hash, revisión manual y corrida/snapshot
del óptimo. El óptimo vigente puede incorporar recálculos posteriores: la
diferencia no prueba por sí sola ahorro ni desviación frente al programa emitido.

## Programar producción con horizonte móvil

1. Con una cuenta administradora, abre **Producción → Programación de producción → Nueva programación**.
2. Elige la frecuencia y escribe el primer disparo en formato ISO con offset, por ejemplo `2026-11-19T08:00:00-03:00`. Para optimizar siete días desde cada disparo, elige **Cada 24 horas**, desplazamiento **0** y duración **168**. La variante, zona y resolución son las de la producción activa.
3. Pulsa **Guardar programación**. En **Editar** puedes cambiar la frecuencia, el próximo anclaje y el horizonte. **Pausar** suspende los disparos. **Reanudar** adelanta un anclaje vencido hasta su primer instante futuro. Si otra sesión modifica la configuración, cierra el formulario y vuelve a abrir **Editar** para cargar la versión vigente.
4. En el historial de cada programación aparecen el vencimiento, el rango con fin exclusivo, la corrida, el snapshot y el estado del solver. Un faltante deja su causa en el disparo. Corrige la fuente o el estado inicial para el próximo horizonte. Para recalcular el rango fallido, usa **Preparar ejecución** en la misma variante.

Los intervalos de frecuencia son de 1, 24 o 168 horas transcurridas. El inicio del
horizonte es el vencimiento más el desplazamiento. Su fin es el inicio más la duración.
La mesa muestra los instantes en la zona de producción, con su offset.
En Santiago, un disparo a las 12 del 7 de septiembre de 2024 tuvo su siguiente
vencimiento diario a las 13 del día 8 por el cambio de hora.
Al atrasar el reloj, un horizonte puede incluir dos veces la misma hora local.
Por ejemplo, el 4 de abril de 2026 las 23:00 con offset `-03:00` y las 23:00
con offset `-04:00` corresponden a dos intervalos distintos. Al preparar una
corrida eléctrica de producción, la mesa guarda ambos instantes en UTC.

### Activar el disparador del servidor

El administrador del servidor debe configurar **Task Scheduler** o **cron** para
invocar periódicamente el script existente. En Windows, usa como programa el
Python del entorno virtual, como argumento `scripts\run_due_schedules.py` y
como directorio inicial la raíz del repositorio. Por ejemplo, una tarea que se
ejecuta cada minuto invoca el equivalente a este comando desde esa raíz.

```powershell
.\.venv\Scripts\python.exe scripts\run_due_schedules.py
```

La tarea debe usar la base de datos, el directorio de artefactos y la instalación
de Julia de la API. Configura `DATABASE_URL` o las variables `DB_*` del proyecto,
`ARTIFACT_ROOT` y, si corresponde, `JULIA` en el entorno de la tarea. Para
variantes con reglas debe estar disponible el worker de reglas configurado.
La orden procesa los vencimientos una vez y devuelve JSON con `due_count`,
`ticks` y `executed_run_ids`. El CLI espera al motor. El estado final se consulta
en la mesa. Una cuenta administradora también puede invocar
`POST /api/admin/schedules/run-due` con sesión y CSRF.

Si el disparador llega tarde, procesa el primer vencimiento pendiente y adelanta
el siguiente hasta después de la invocación. Repetir el mismo vencimiento conserva
la identidad del disparo y de la corrida. Un fallo de envío a la cola muestra
**Envío pendiente** y la siguiente invocación retoma la entrega.

La configuración de la mesa usa `GET/POST /api/scenarios/{id}/mesa/production/schedules`
y `PUT /api/scenarios/{id}/mesa/production/schedules/{schedule_id}`. El servidor
resuelve la variante operativa del escenario y comprueba el permiso de administrador.
Las corridas manuales y programadas comparten la secuencia de solicitudes, la
consolidación por intervalo y la retención de las salidas reemplazadas.

## Instalación y verificación

Reinicia la API y compila el frontend para incorporar el cambio. Al abrir
`AnalystStore`, la migración aditiva instala `mesa_production`; no activa
producción automáticamente en ningún escenario existente.

La API añade `GET/POST /api/scenarios/{id}/mesa/production`, con pertenencia
de caso/variante, autenticación y CSRF en las escrituras. La activación requiere
`expected_revision_id`; una revisión fuente obsoleta devuelve 409. El listado
`GET /api/scenarios/{id}/mesa/variants` admite `operating_mode=analysis` o
`operating_mode=production`.

Ver [evidencia y límites de validación](evidencia/MESA-MOD-001.md).

MESA-MOD-006 añade la migración idempotente `mesa_production_outputs_v1` con
`mesa_production_requests` y `mesa_production_intervals`. No importa corridas
históricas. La solicitud y su secuencia se guardan en la misma transacción que
crea el run. Las publicaciones y lecturas mantienen coherencia entre conexiones.
Las referencias de run/snapshot permanecen protegidas por claves foráneas.

Añade `GET /api/scenarios/{id}/mesa/production/outputs` con `case_id`,
`range_start` y `range_end`, y
`POST /api/scenarios/{id}/mesa/production/runs/{run_id}/consolidate` con
`{case_id}`. La lectura requiere sesión autorizada; el reintento también CSRF.
Solo un propósito persistido de producción y un solver exitoso permiten publicar.
La API tipada devuelve huecos, procedencia y los estados de consolidación.
SQLite está verificado; PostgreSQL requiere el entorno de pruebas indicado en
la [evidencia de consolidación](evidencia/MESA-MOD-006.md).

MESA-MOD-002 reutiliza las revisiones inmutables de variante para guardar
ajustes dispersos; no añade tablas ni migra mediciones existentes. Añade
`GET/POST /api/scenarios/{id}/mesa/inputs/{object_id}/{signal_key}/real-layers`.
La consulta requiere `case_id` y `variant_id`; admite `range_start/range_end`
con offset explícito. El guardado requiere la huella `expected`, unidad,
motivo, confirmación y cambios `{start, end, value}`. `value: null` retira
el ajuste y `value: 0` persiste cero. Autenticación, CSRF y pertenencia se
verifican en servidor. OpenAPI y el cliente TypeScript incluyen el contrato.

Ver [evidencia de capas reales y límites de validación](evidencia/MESA-MOD-002.md).

MESA-MOD-004 añade `GET .../mesa/initial-states` y
`POST .../mesa/initial-states/{object_id}/{signal_key}/manual` o `/source`.
Las consultas requieren caso, variante e instante `at`; las escrituras requieren
la huella `expected` y confirmación. Un ajuste incluye unidad, motivo y valor
(nulo para retirarlo); un vínculo incluye señal y convención temporal explícita.
Se reutilizan revisiones de variante y catálogo, añadiendo los tipos semánticos
`stored_energy` y `reservoir_volume` de forma idempotente, sin tablas nuevas.

MESA-MOD-007 añade `GET .../mesa/production/comparison/{object_id}/{signal_key}`
con caso y rango, y `POST` a ese mismo recurso terminado en `/source` o `/manual`.
Las escrituras requieren CSRF, huella `expected` y confirmación; el ajuste incluye
unidad, motivo y cambios `{start, end, value}` (`null` retira, `0` guarda cero).
El servidor determina la variante de producción y valida la pertenencia.

Las asociaciones se guardan en revisiones de variante; no se añaden tablas.
El catálogo instala de forma idempotente las magnitudes operativas, unidad `m`
y roles `observed_*`, admitidos para cargar mediciones y no para alimentar
automáticamente el solver. Se corrige además el identificador SQL `"end"` de la
consolidación para PostgreSQL, conservando la columna existente en SQLite.
Ver [validación y capturas de la comparación](evidencia/MESA-MOD-007.md).
