# Operación diaria y sensibilidad de embalse en Puerto Montt

Vas a operar **Río del Bosque**, una hidroeléctrica ficticia de 12 MW, desde el **miércoles 25 de noviembre de 2026** hasta el **martes 1 de diciembre**, ambos incluidos. Cada día decides cuánto turbinar con el **costo marginal (CMg) programado de Puerto Montt 220 kV** que conoces al tomar la decisión. El viernes 27 harás además una comparación con un embalse de **4 y 5 hm³** para medir el beneficio de ampliar su capacidad.

| En la aplicación | Qué vas a hacer | Qué resultado guardar |
| --- | --- | --- |
| **Producción** · variante operativa | Optimizar hoy y mañana. Aplicar el despacho de hoy y volver a decidir mañana con el volumen y los pronósticos actualizados. | Una corrida por día, los MWh e ingresos del tramo aplicado y el volumen que recibe el día siguiente. |
| **Análisis** · copia de producción | Repetir la corrida del 27 para el mismo embalse. Aumentar de 4 a 5 hm³ su capacidad en la copia. | Diferencia de beneficio en USD el día 27 y diferencia en el horizonte completo. |

Usa **tu proyecto existente y un solo escenario**. Construye una sola vez la central, el embalse y la turbina. La mesa guarda la configuración y el historial de cada variante dentro del mismo caso.

### ¿Hace falta el diagrama si hay un solo embalse?

**Sí.** En **Modelo → Componentes**, pulsa **Agregar Hidro**. En esa misma página aparecerá la sección **Hidro** con el botón **Abrir diagrama hidráulico**. Si ya existe un diagrama, la sección aparece al entrar. También puedes agregarla cuando el escenario muestra **Sin draft activo**. [Parámetros hidráulicos en el manual](./manual_completo_uso_pagina_web.md#1144-parámetros-hidráulicos).

En el **diagrama hidráulico** del apartado 3 bastan el embalse, la central con una turbina y una **unión** que representa la devolución del agua al río. Elige el embalse como **Nodo de toma** y la unión como **Nodo de descarga** de la turbina. Puedes dejar vacía la lista de tramos. Preparas el diagrama una vez. Después operas desde **Producción** y pruebas la ampliación en la copia de **Análisis**.

| Si quieres cambiar… | Dónde hacerlo | Ejemplo |
| --- | --- | --- |
| La capacidad física de referencia | En **Diagrama hidráulico**, selecciona el nodo **embalse** y edita **Almacenamiento máximo (hm³)**. La versión promovida fija la base que selecciona la mesa. | `Laguna del Bosque` admite hasta **4 hm³**. |
| El agua disponible al iniciar una jornada | En **Preparar ejecución → Editar estados iniciales**, para ese embalse, variante e instante. | Hoy partes con **2 hm³**. Mañana partes con el cierre del tramo aplicado hoy. |
| Una capacidad hipotética | Sobre el **mismo nodo embalse**, guarda el parámetro `storage_max_hm3` en la **variante de análisis**. El apartado 7 explica cómo guardarlo por API desde la sesión abierta. | El 27, producción calcula con **4 hm³** y análisis con **5 hm³**. Las dos corridas parten con los mismos hm³ de agua. |

Puedes seguir el calendario en tiempo real o adelantar las siete jornadas en una sesión de ensayo. Si las adelantas, identifica cada pronóstico por su fecha de emisión y cada estado futuro como simulado. Si empiezas otro día, desplaza el calendario y conserva la misma secuencia de decisiones.

## 1. Abrir la aplicación

Si ya tienes la aplicación funcionando, entra con una cuenta **analista** o **admin** y pasa al apartado 2. Si la levantas en tu PC, abre PowerShell en la raíz del repositorio, donde están `Project.toml` y `requirements.txt`.

1. Prepara Python, Node.js con npm y Julia. El `Manifest.toml` del proyecto se generó con Julia 1.11.7. Desde la raíz, instala las dependencias y compila la interfaz una vez.

   ```powershell
   if (-not (Test-Path .\.venv\Scripts\python.exe)) { py -m venv .venv }
   .\.venv\Scripts\python.exe -m pip install -r requirements.txt
   julia --project=. -e "import Pkg; Pkg.instantiate(); using EnergyDispatch"
   npm.cmd --prefix frontend ci
   npm.cmd --prefix frontend run build
   ```

2. Para una instalación de prueba independiente, usa una base SQLite en disco. En la misma ventana ejecuta el siguiente bloque. Conserva esta carpeta para recuperar mañana las versiones, corridas y descargas. Si cierras el servidor, repite este bloque desde la misma raíz.

   ```powershell
   $env:DATABASE_URL = "sqlite:///outputs/piloto-pmontt/operacion.sqlite3"
   $env:ARTIFACT_ROOT = "$PWD\outputs\piloto-pmontt\resultados"
   $env:INPUT_SOURCE_ROOT = "$PWD\outputs\piloto-pmontt\fuentes"
   .\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
   ```

3. Abre la aplicación. Con una base nueva, completa el alta del primer administrador. Deja PowerShell abierto mientras trabajas. [Abrir la aplicación local](http://127.0.0.1:8000/react).

## 2. Preparar la primera decisión con datos disponibles hoy

1. Crea la carpeta `outputs/piloto-pmontt/insumos`. Para la primera corrida, empieza en la **próxima hora completa** de Puerto Montt. El ejemplo supone que empiezas el 25 a las **18:00 locales**. Si esa hora ya pasó, usa la siguiente, ajusta el inicio de los archivos y cuenta solo las horas pendientes.
2. En el portal del Coordinador, abre **Programación de Corto Plazo (PCP) → Gráficos → Costo Marginal**. En **Fecha Versión**, elige la última emisión disponible antes de tu decisión. En **Barra**, elige **PMontt220** (Puerto Montt 220 kV). En **Fecha**, selecciona las horas restantes de hoy y las de mañana. Descarga los valores con el botón de descarga o **Exportar**. Si el portal entrega un día por archivo, junta los dos de la misma emisión. Guarda el original y anota emisión, hora de descarga y barra. [Portal de programación](https://programa.coordinador.cl/) · [Gráfico y descarga de CMg programado](https://www.coordinador.cl/operacion/graficos/operacion-programada/costo-marginal-programado/).
3. Crea una hoja con las columnas de abajo. Copia el **inicio** de cada intervalo y el valor numérico de la barra en USD/MWh. La duración es `1` para datos horarios o `0.25` para cuartos de hora. Si la fuente marca el fin de intervalo, réstale su duración antes de construir el inicio. Conserva ceros y precios negativos. Guarda como `cmg_PM220_emision_FECHA.xlsx` con los datos en la primera hoja, o como CSV separado por comas y con punto decimal.

   | Columna | Qué escribir en la primera fila de datos del ejemplo |
   | --- | --- |
   | `timestamp` | `2026-11-25T18:00:00-03:00` como texto ISO si la fuente está en hora local. Si viene en UTC, conserva el instante con `Z`. |
   | `duration_hours` | Duración original en horas. |
   | `price_usd_per_mwh` | CMg programado que descargaste para esa barra y ese intervalo. |

4. Verifica que no haya huecos ni horas repetidas y que la última fila termine al final del horizonte elegido. **Si la emisión solo cubre el día que vas a aplicar**, acorta el horizonte hasta donde haya datos y registra las horas cubiertas. Si quieres ensayar fechas todavía sin programa, puedes copiar por hora local el último perfil completo disponible de esa misma barra a las fechas futuras, importar esa proyección con un nombre como `PM220 persistencia` y registrar la fecha del perfil original. Así podrás distinguir tu hipótesis de cada emisión oficial.
5. Prepara `afluente_piloto.csv`. El piloto supone **6 m³/s** desde la primera decisión hasta el fin del último horizonte (3 de diciembre a las 00:00 locales). Genera una fila por hora con este bloque de PowerShell desde la raíz del repositorio. Si desplazas el ensayo, ajusta el inicio y el fin. Los instantes del CSV quedan en UTC.

   ```powershell
   $inicioPiloto = [DateTimeOffset]::Parse('2026-11-25T18:00:00-03:00')
   $finPiloto = [DateTimeOffset]::Parse('2026-12-03T00:00:00-03:00')
   @(
       'timestamp,duration_hours,value_m3s'
       for ($horaPiloto = $inicioPiloto; $horaPiloto -lt $finPiloto; $horaPiloto = $horaPiloto.AddHours(1)) {
           $horaPiloto.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'") + ',1,6'
       }
   ) | Set-Content -Encoding ascii outputs/piloto-pmontt/insumos/afluente_piloto.csv
   ```

   Las primeras dos líneas deben verse así.

   ```csv
   timestamp,duration_hours,value_m3s
   2026-11-25T21:00:00Z,1,6
   ```

## 3. Construir la central base en la interfaz

1. Abre el proyecto que ya creaste. Reutiliza el escenario donde vas a modelar la central. Si el proyecto aún está vacío, abre **Escenarios → Nuevo escenario** y crea uno llamado `Río del Bosque`.
2. En **Modelo**, pulsa **Agregar Hidro** si es la primera vez. En **Hidro → Abrir diagrama hidráulico**, agrega un **embalse**, una **unión** y una **central**. Selecciona cada elemento para editar sus **Propiedades**.

   | Elemento | Campos y valores |
   | --- | --- |
   | Embalse `Laguna del Bosque` | Almacenamiento mínimo **1 hm³**, máximo **4 hm³** e inicial **2 hm³** al comienzo de la primera corrida. Condición terminal **Sin condicion**. |
   | Curva cota-volumen | Pulsa **Agregar punto de curva** hasta tener tres filas. Introduce **(1 hm³, 100 m), (4 hm³, 110 m), (5 hm³, 113 m)**. La curva ya cubre ambas capacidades del ensayo. El máximo operativo de la base sigue siendo 4. |
   | Unión `Restitución al río` | Salida aguas abajo. |
   | Central `Río del Bosque` | Mínimo **0 MW**, máximo **12 MW**, con **No modelada** desmarcado. |
   | Unidad `Turbina 1` | Pulsa **Agregar unidad** y marca **Activa**. En **Nodo de toma** selecciona el embalse y en **Nodo de descarga** la unión. Caudal **0–20 m³/s** y potencia **0–12 MW**. |
   | Curva caudal-potencia | Introduce **(0 m³/s, 0 MW)** y **(20 m³/s, 12 MW)**. La unidad conecta directamente el embalse y la restitución. Deja vacía la lista de tramos. |

3. Deja pendiente el **Afluente natural** del embalse. Vincularás el archivo del paso 2 junto con el CMg en **Datos**.
4. Pulsa **Guardar diagrama → Validar topologia → Generar preview v3 → Promover version v3**. Espera la confirmación entre acciones y anota el número de versión. Abre la **Mesa de optimización** de ese escenario en **Análisis**. En **Preparar ejecución → Versión fuente de la red**, elige la versión promovida. Abre **Componentes incluidos** y anota el identificador que acompaña a `Laguna del Bosque`, por ejemplo `reservoir_1`. Ese ID identifica el embalse en ambas variantes.
5. Elige **Ingresos con CMg (USD)**, **Gap relativo hidráulico** `0.0001` (equivale al 0,01 %) y **Valor terminal** `2000` USD/hm³ para ese embalse. Pulsa **Guardar cambios en «…»**.
6. Si aún trabajas solo en Análisis, pulsa **Activar producción**, configura resolución **1 h**, zona **America/Santiago** y anclaje `2026-11-25T00:00:00-03:00`. Pulsa **Crear variante de producción**. Si la producción ya está activa, abre **Producción** y comprueba que usa la base, los parámetros y la grilla previstos. El caso tiene una única variante operativa.

## 4. Correr hoy y repetir la operación cada día

1. Selecciona **Producción** y abre **Datos** para la variante operativa. Importa el CMg del apartado 2 al catálogo como proyección de precio en USD/MWh. Mapea `timestamp`, `duration_hours` y la columna de precio, conserva la zona de origen y anota la emisión y revisión. Selecciona el objeto **central Río del Bosque**, el rol **CMg de la central** y vincula la serie importada. Para trabajar con una fuente proyectada vigente, selecciona **Usar proyectada** en **Fuentes por entrada**. Importa también `afluente_piloto.csv` en m³/s y vincúlalo al embalse **Laguna del Bosque** con el rol **Afluente natural**. [Carga y vinculación de series](./carga_y_matcheo_series_tiempo.md) · [Uso del CMg por central en la mesa](../mesa_optimizacion/guia_usuario.md).
2. Vuelve a **Producción → Preparar ejecución**. Comprueba el objetivo de ingresos, el valor terminal, el gap y la resolución del apartado 3. El valor terminal permite al modelo reservar agua para después del horizonte.
3. Introduce **Inicio de ejecución (UTC)** y **Fin de ejecución (exclusivo, UTC)** según la tabla. Las siete fechas del piloto usan UTC−03:00. La primera ventana cubre el resto de hoy y mañana. Las siguientes cubren dos días completos cada una, siempre que haya pronóstico. Para una repetición en otra estación, convierte ambas medianoches con `America/Santiago`.

   | Día que operas | Inicio UTC | Fin excluido UTC | Horas que optimizas | Horas que aplicas |
   | --- | --- | --- | ---: | ---: |
   | Mié 25 nov | 25 nov 21:00 | 27 nov 03:00 | 30 | 6 |
   | Jue 26 nov | 26 nov 03:00 | 28 nov 03:00 | 48 | 24 |
   | Vie 27 nov · día del análisis | 27 nov 03:00 | 29 nov 03:00 | 48 | 24 |
   | Sáb 28 nov | 28 nov 03:00 | 30 nov 03:00 | 48 | 24 |
   | Dom 29 nov | 29 nov 03:00 | 1 dic 03:00 | 48 | 24 |
   | Lun 30 nov | 30 nov 03:00 | 2 dic 03:00 | 48 | 24 |
   | Mar 1 dic | 1 dic 03:00 | 3 dic 03:00 | 48 | 24 |

4. Con el inicio elegido, pulsa **Editar estados iniciales**, selecciona **Laguna del Bosque** y escribe **2** en **Ajuste manual** (hm³) para la primera jornada. Indica como motivo `Apertura simulada del piloto` y pulsa **Guardar ajuste**. Verifica el volumen efectivo y cierra el editor. Pulsa **Validar red hidráulica**, comprueba el período, el afluente y el primer precio y pulsa **Ejecutar red hidráulica**. Anota el ID que entrega la aplicación junto al alias `OP-20261125`. Abre los archivos de la corrida, descarga `dispatch.csv` y `summary.json` y comprueba el estado de terminación del solver.
5. **Cierra el día aplicado.** En `dispatch.csv`, filtra desde el inicio hasta la medianoche local siguiente, excluida. Suma `hydro_revenue_usd` para obtener las ventas previstas y `total_hydro_power_mw × duration_hours` para los MWh. Lee `total_hydro_storage_hm3` de la **última fila aplicada**. La fila está fechada al inicio del intervalo y el volumen es el de su cierre. Por ejemplo, en `OP-20261125` la fila **26 nov 02:00 UTC** representa las 23:00–00:00 locales y te da la apertura del 26. El campo `final_storage_hm3` de `summary.json` corresponde al final de **todo** el horizonte.
6. **Prepara el día siguiente.** En la misma variante de producción actualiza la emisión del CMg para la nueva ventana y comprueba la cobertura del afluente. El archivo constante del piloto ya cubre toda la semana. En **Preparar ejecución**, indica el nuevo rango. En **Editar estados iniciales** carga el volumen medido a la hora exacta de apertura o, para esta central ficticia, guarda como ajuste manual el cierre aplicado del paso 5. Anota como motivo el ID de la corrida de origen y que el estado es simulado. Comprueba la apertura efectiva, valida y ejecuta. Repite hasta el 1 de diciembre.
7. Usa solo el tramo aplicado de cada corrida para sumar el beneficio de la semana. Las horas futuras superpuestas se vuelven a optimizar. Cuando el Coordinador publique el CMg definitivo, puedes valorar el despacho guardado con `Σ(MWh del plan aplicado × CMg real de la misma hora)`. Con generación medida, la misma cuenta da las ventas observadas. [CMg real del Coordinador](https://www.coordinador.cl/costos-marginales/).

## 5. Medir el beneficio de ampliar el embalse el viernes 27

**En este piloto, el beneficio operativo del día es la venta de energía en USD.** Se suponen costos variables de generación y penalidades de vertimiento iguales a cero. El valor del agua retenida se informa aparte. Una evaluación de inversión también necesitaría el costo de la ampliación y resultados de un período más largo.

1. Ejecuta `OP-20261127` con capacidad **4 hm³**. Esta es la referencia **A**. Guarda su apertura en hm³, archivo de afluentes, versión exacta del CMg, intervalo UTC, resolución, condición terminal, valor del agua, gap e ID de corrida.
2. Desde **Producción → Copiar a análisis**, escribe `Sensibilidad 5 hm³`, revisa la variante y revisión de origen y pulsa **Duplicar variante guardada**. Hazlo después de guardar la apertura y las fuentes del 27. La copia tiene el mismo embalse, base, parámetros y vínculos. Vuelve a introducir exactamente el rango y la resolución de A en **Preparar ejecución**. Comprueba el estado efectivo de apertura y las revisiones de precio y afluente, especialmente si alguna fuente recibe actualizaciones.
3. Con **Análisis · Sensibilidad 5 hm³** activa, ajusta solo el **volumen máximo del nodo Laguna del Bosque** a **5 hm³**. La pantalla **Editar activos hidráulicos** abre el diagrama compartido del escenario incluso en modo Análisis. Hoy la mesa carece de un campo de capacidad que guarde solo en la variante hidráulica. Usa el [procedimiento para guardar la capacidad](#7-guardar-la-capacidad-solo-en-la-variante-de-análisis). Si quieres evaluar exclusivamente los botones de la interfaz, anota en la bitácora que llegaste hasta aquí y qué campo esperabas encontrar.
4. Después de guardar el ajuste por API, recarga la mesa en B, comprueba de nuevo el período y la apertura y pulsa **Validar red hidráulica → Ejecutar red hidráulica**. En el `system_case_resolved.json` de cada corrida busca `hydraulic_network.nodes`, el ID del embalse y su campo `reservoir.storage_max_hm3`. Debes leer **4** en A y **5** en B. El volumen útil pasa de **3** a **4 hm³**, porque el mínimo sigue siendo **1 hm³**. El 28 regresa a **Producción** y arranca con el cierre aplicado de **A**.
5. Descarga los dos `dispatch.csv`. Para el **beneficio del 27**, filtra en ambos `2026-11-27 03:00 UTC ≤ timestamp < 2026-11-28 03:00 UTC`. Calcula **Δ beneficio = suma de ventas de B − suma de ventas de A**. Calcula también **Δ % = 100 × Δ beneficio / ventas de A** cuando las ventas de A sean positivas. Compara los MWh, vertimiento y volumen al cierre del día. Para convertir el vertimiento horario a hm³ usa `total_hydro_spill_flow_m3s × duration_hours × 0,0036`.
6. Para interpretar el resultado, busca en qué horas A llega a **4 hm³** y si B puede guardar agua para una hora más cara o reducir un vertimiento. Si ese límite tiene holgura en todo el despacho base, ampliar puede aportar **0 USD**. Si los volúmenes de cierre del 27 difieren, anota la diferencia en hm³ junto a las ventas. Para comparar la ventana **completa**, usa `objective_value_usd` en los dos `summary.json`. Incluye las ventas de todo el horizonte y el valor de su agua final. El ingreso previsto de un solo día puede bajar si la ampliación permite vender más al día siguiente.

### Control numérico que puedes reproducir antes de que llegue el 27

Este control aísla el efecto de guardar agua para las horas caras. Usa dos copias de **Análisis** con precios y afluentes sintéticos para el 27 de noviembre. Los resultados de operación con el programa de Puerto Montt dependerán de la emisión que descargues.

1. Desde producción usa **Copiar a análisis** y llama a la copia `Control 4 hm³`. En ella selecciona la ventana **27 nov 03:00 UTC** a **28 nov 03:00 UTC** y resolución **1 h**. En **Editar estados iniciales** guarda **3,856 hm³** para el instante de inicio. Con el procedimiento de la API de abajo, guarda en esa copia la condición terminal `equal_initial` y el máximo de **4 hm³**. Así ambos controles deben terminar con el mismo volumen. Prepara el afluente sintético con estos valores.

   ```csv
   timestamp,duration_hours,value_m3s
   2026-11-27T03:00:00Z,12,10
   2026-11-27T15:00:00Z,12,0
   ```

2. Prepara el CMg sintético con estos valores. Cada fila de los dos ejemplos representa 12 horas locales consecutivas.

   ```csv
   timestamp,duration_hours,price_usd_per_mwh
   2026-11-27T03:00:00Z,12,10
   2026-11-27T15:00:00Z,12,80
   ```

3. En **Datos** para la variante `Control 4 hm³`, importa y vincula estas dos series a los roles **Afluente natural** del embalse y **CMg de la central**, respectivamente. Usa nombres específicos del control y guarda sus revisiones. Si tu importador pide una grilla horaria, expande cada fila en doce filas consecutivas de una hora con el mismo valor. Verifica en la mesa los 24 precios y afluentes efectivos, la apertura de **3,856 hm³**, el objetivo de ingresos, el agua a **2000 USD/hm³** y el gap **0,0001**. Valida y ejecuta `CONTROL-4`. Luego usa **Análisis → Crear otra variante → Duplicar variante guardada**, llámala `Control 5 hm³` y cambia únicamente su capacidad a **5 hm³** por la misma API. Selecciona el mismo intervalo y resolución, valida y ejecuta `CONTROL-5`.
4. Compara los dos archivos de despacho con estos resultados del modelo Julia/HiGHS.

   | Resultado del día | Máximo 4 hm³ | Máximo 5 hm³ |
   | --- | ---: | ---: |
   | Volumen a las 12:00 locales | 4,000 hm³ | 4,288 hm³ |
   | Generación a 10 USD/MWh | 48 MWh | 0 MWh |
   | Generación a 80 USD/MWh | 24 MWh | 72 MWh |
   | Generación total / vertimiento | 72 MWh / 0 hm³ | 72 MWh / 0 hm³ |
   | Volumen al cierre | 3,856 hm³ | 3,856 hm³ |
   | **Beneficio operativo** | **2.400 USD** | **5.760 USD** |

   La ampliación aporta **3.360 USD (+140 %)** ese día. Permite trasladar **48 MWh** de la mañana a la tarde y capturar **70 USD/MWh** adicionales por ellos. El embalse ampliado solo necesita llegar a **4,288 hm³** para lograr ese resultado con estos aportes.

## 6. Bitácora para detectar qué mejorar

Guarda los CSV por ID de corrida. Completa una fila por jornada o variante. En la última columna anota la pantalla, la acción que intentaste, qué ocurrió y cuántos minutos o reintentos te costó.

| Día / corrida | Emisión CMg y versión del modelo | Capacidad / apertura (hm³) | MWh y beneficio del día (USD) | Cierre aplicado (hm³) | Dificultad observada |
| --- | --- | --- | --- | --- | --- |
| 25 nov · OP | | 4 / 2 | | | |
| 27 nov · A | | 4 / | | | |
| 27 nov · B | Misma emisión que A | 5 / misma apertura | | | |

Si la revisión informa falta de cobertura, compara el primer inicio y el fin de la última fila de **precios y afluentes** con el intervalo UTC solicitado. Si la ampliación da exactamente el mismo despacho, comprueba primero el máximo de almacenamiento alcanzado en A y el máximo permitido en la **versión ejecutada** de B. Si el embalse parece ganar o perder agua al cambiar de día, revisa qué fila de cierre usaste y si el plan se actualizó con una medición.

## 7. Guardar la capacidad solo en la variante de análisis

Este paso cubre el campo que falta en la interfaz. La API guarda una revisión de la variante con el ajuste en `parameters.components[id_del_embalse].storage_max_hm3`. Al preparar la corrida, el servidor toma la versión base y aplica los parámetros de esa variante al embalse.

1. Abre la **mesa de la copia de análisis** y guarda cualquier edición pendiente. En **Preparar ejecución → Componentes incluidos**, copia el ID que aparece entre el nombre del embalse y el tipo `reservoir`. En los ejemplos siguientes se usa `reservoir_1`. Sustitúyelo si tu embalse tiene otra clave.
2. En esa pestaña, abre las herramientas de desarrollador del navegador (**F12 → Consola**). Introduce esta función. Usa la sesión abierta, comprueba el nombre y el modo de la variante y conserva sus demás parámetros. Introducir la función solo la define.

   ```javascript
   async function ajustarEmbalse(nombreVariante, idEmbalse, cambios) {
     const escenario = location.pathname.match(/\/scenarios\/(\d+)\/mesa\/?$/)?.[1];
     const url = new URL(location.href);
     const caso = Number(url.searchParams.get("case"));
     const variante = Number(url.searchParams.get("variant"));
     if (!escenario || !caso || !variante) throw Error("Abre la copia desde el selector de la mesa.");
     const mesa = `/api/scenarios/${escenario}/mesa`;
     async function json(ruta, opciones) {
       const respuesta = await fetch(ruta, opciones);
       if (!respuesta.ok) throw Error(`HTTP ${respuesta.status} · ${await respuesta.text()}`);
       return respuesta.json();
     }
     const { context } = await json(`${mesa}?case_id=${caso}&variant_id=${variante}`);
     if (context.operating_mode !== "analysis" || context.variant_name !== nombreVariante) {
       throw Error("Selecciona la copia de análisis con el nombre indicado.");
     }
     const ruta = `${mesa}/variants/${variante}`;
     const { revision } = await json(`${ruta}?case_id=${caso}`);
     const { parameters, base_scenario_version_id } = revision.configuration;
     const { sources } = await json(`${mesa}/hydraulic-execution/sources?case_id=${caso}&variant_id=${variante}`);
     const base = sources.find(fuente => fuente.id === base_scenario_version_id);
     if (!base?.components.some(c => c.component_type === "reservoir" && c.entity_id === idEmbalse)) {
       throw Error("Comprueba la versión fuente y el ID del embalse en Componentes incluidos.");
     }
     parameters.components ??= {};
     parameters.components[idEmbalse] = { ...parameters.components[idEmbalse], ...cambios };
     const { csrf_token } = await json("/api/auth/csrf");
     const guardado = await json(ruta, {
       method: "PUT",
       headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf_token },
       body: JSON.stringify({ case_id: caso, expected_revision_id: revision.id,
         base_scenario_version_id, parameters })
     });
     return { variante: nombreVariante, revision: guardado.revision.id,
       embalse: idEmbalse, ajustes: guardado.revision.configuration.parameters.components[idEmbalse] };
   }
   ```

3. Para la comparación del 27, ejecuta la siguiente llamada con la pestaña situada en **Sensibilidad 5 hm³**.

   ```javascript
   await ajustarEmbalse("Sensibilidad 5 hm³", "reservoir_1", { storage_max_hm3: 5 });
   ```

4. Comprueba que la respuesta muestra el nombre de la copia, su nueva revisión y `storage_max_hm3: 5`. Si recibes un conflicto de revisión (HTTP 409), recarga la mesa y revisa los cambios antes de repetir. Recarga después del guardado y continúa en el apartado 5 con la ventana de A.

Para el **control sintético** del apartado 5, usa las siguientes llamadas en el momento indicado, cada una con su propia variante activa. Si recargaste la página, vuelve a definir la función del paso 2.

```javascript
// En Control 4 hm³, antes de validar y ejecutar CONTROL-4.
await ajustarEmbalse("Control 4 hm³", "reservoir_1", { storage_max_hm3: 4, terminal_condition: "equal_initial" });

// Después de duplicar Control 4 hm³, en la pestaña de Control 5 hm³.
await ajustarEmbalse("Control 5 hm³", "reservoir_1", { storage_max_hm3: 5 });
```
