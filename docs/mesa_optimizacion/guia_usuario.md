# Usar la mesa de optimización

La mesa está disponible para analistas y administradores desde **Escenario →
Mesa**, a la derecha de **Resumen**. Conserva el caso y la
variante seleccionados. En una versión hidráulica promovida también puedes usar
**Preparar versión en la mesa**. Los recorridos de escenario, diagrama y detalle
de ejecución siguen disponibles.

Dentro de la mesa, **Cómo usar la mesa** abre una guía sin perder tus selecciones.

## Configurar y guardar cuatro vistas

1. Elige **Filas: 2** y **Columnas: 2**. Cada pestaña admite entre 1 y 6 filas y
   columnas. Usa **Agregar vista** o **Agregar aquí** en una celda libre.
2. En **Configurar**, elige título, componente y señales. Los nombres repetidos
   se distinguen por identidad; cada señal conserva su unidad.
3. Pulsa **Elegir espacio**. Marca una celda o dos esquinas opuestas para formar
   un rectángulo y pulsa **Usar este espacio**, luego **Aplicar**. Las celdas
   ocupadas muestran el nombre de su vista. No se permite invadirlas, tampoco
   cuando están dentro de un rectángulo cuyas esquinas están libres.
4. Alterna **Gráfico** y **Tabla** en cada vista. Puedes repetir un componente
   para observar magnitudes distintas.
5. Usa **Guardar mesa** y recarga para recuperar tu configuración. Cada pestaña
   conserva su cuadrícula y posiciones. Para reducir filas o columnas, mueve o
   reduce primero las vistas que quedarían fuera. Una cuadrícula llena bloquea
   **Agregar vista** hasta liberar espacio o ampliar sus dimensiones.

El selector funciona con clics o con Tab, flechas y Enter. **Cancelar selección**
conserva el espacio anterior; **Cancelar** descarta toda la edición de la vista.
Las configuraciones anteriores se recuperan automáticamente. Si tenían vistas
ocultas, ampliar la cuadrícula vuelve a ubicarlas en celdas libres. En pantallas
pequeñas las vistas se apilan, conservando sus posiciones para escritorio.

Guardar mesa conserva la disposición personal de ese caso. Para guardar valores
hay que entrar al editor de la serie; para cambiar activos, al editor hidráulico.

## Ejes Y y altura de los gráficos

En **Configurar**, marca las series del componente y elige para cada una
**Primario · izquierda** o **Secundario · derecha**. Puedes agregar todas las
series disponibles a cualquiera de los dos ejes. Las series de cada eje comparten
su escala numérica; si mezclas unidades, la etiqueta indica **Múltiples unidades**
y las enumera. Los valores conservan sus unidades originales.

En centrales y unidades puedes marcar **Costo marginal · USD/MWh**; se asigna
inicialmente al eje secundario. Con una ejecución seleccionada se muestra el
precio de su snapshot, también en Antes, Comparar y Después. Sin ejecución se
consulta el CMg propio de la central guardado en la variante; cada unidad usa
el de su central. En la tabla de una central, **Preparación actual** muestra
el **CMg de la variante** junto al **CMg de la corrida** cuando hay un precio
editable. Pulsa **Editar CMg**, ingresa los precios en **Ajuste manual** y
pulsa **Guardar cambios**. Los precios de la corrida se conservan.
Si falta el precio,
la serie permanece seleccionable y muestra un estado sin datos.

En embalses puedes agregar **Afluentes totales · m3/s** junto con **Aporte natural**
y las demás series. Suma, por intervalo, el aporte natural, los caudales de llegada
de los tramos entrantes y las descargas directas de las unidades. Usa la red de la
ejecución seleccionada y respeta los tiempos de tránsito, sin duplicar descargas
que llegan por un tramo. Requiere una ejecución con datos completos; también
permite comparar dos ejecuciones y exportar la suma.

Arrastra el control del borde derecho de una fila hacia abajo para agrandar los
gráficos que la ocupan. No hay un límite fijo de altura y la página se desplaza al llegar al
borde de la ventana. También puedes enfocar la barra y usar las flechas arriba y
abajo. La distribución sigue determinando el ancho. **Guardar mesa** conserva
los ejes y las alturas; **Detalle y procedencia de las series** muestra los
orígenes de las señales de un gráfico combinado.

Los gráficos agrupan automáticamente las muestras según el ancho disponible y
el período visible. Caudales, potencias, niveles, precios y estados almacenados
usan promedio ponderado por duración; las cantidades por intervalo, como energía
generada, volumen aportado o costos, usan suma. La barra del gráfico indica la
resolución y el método. La tabla conserva los valores originales y muestra inicio
y valor, sin columna de fecha fin.

Pulsa **Ampliar** en un gráfico o tabla para que ocupe la ventana. La vista
ampliada permite alternar **Gráfico/Tabla** y usar los controles habituales.
**Restaurar** o **Escape** devuelve el panel a su posición y tamaño originales.
Ampliar y restaurar conserva el zoom del gráfico y no cambia la distribución
guardada de la mesa.

Pasa el cursor sobre el gráfico para consultar valores, unidades e intervalos.
Arrastra sobre un período para ampliarlo; la agrupación se recalcula para mostrar
más detalle. **Restablecer zoom** recupera todo el período. Con el gráfico enfocado,
las flechas recorren los valores; **Mayús + flechas** selecciona y **Enter** amplía.
**Escape** restablece la vista. Este zoom es local al gráfico. Al cambiar el
inicio o fin de ejecución, todos los gráficos se ajustan al nuevo intervalo
`[inicio, fin)` y se restablece su zoom, sin validar ni ejecutar. Se respeta la
zona horaria de ejecución (UTC en la preparación hidráulica). Fechas inválidas
conservan el último período válido mientras ambas fechas tengan valor;
al vaciar las fechas se muestran todos los datos. Un período sin muestras muestra
un estado sin datos. Las tablas de preparación también siguen este período.

En **Tabla**, la primera columna contiene la fecha y cada serie seleccionada
ocupa una columna con su unidad. La fecha queda fija al usar **Desplazar series**
o la barra horizontal. Se conservan los valores originales, sin agregarlos; un
intervalo sin valor en una serie se muestra como **—**.

## Editar, preparar y ejecutar

El selector **Variante de entrada** elige la preparación que vas a modificar.
La corrida elegida para los gráficos es independiente: un enlace con `variant`
y `run` conserva ambas selecciones. Antes de cambiar de variante con parámetros
pendientes, elige **Guardar y cambiar**, **Descartar y cambiar** o **Seguir editando**.
El guardado conserva el ID de la variante y agrega una revisión inmutable; un
guardado idéntico conserva la revisión vigente. Si otra sesión guardó primero,
recarga la revisión actual antes de continuar.

En una tabla con entrada editable, pulsa el valor o **Editar entrada** en su
columna, modifica los valores,
escribe un motivo y confirma el alcance antes de **Guardar cambios en «variante»**. Un conflicto
conserva el borrador y permite compararlo con la revisión actual. Los resultados
de una corrida son de solo lectura. El editor muestra la variante de destino y
las fechas seleccionadas; al guardar conserva los valores fuera del período y
publica una revisión vinculada a esa variante. No sobrescribe las otras variantes
ni los snapshots de ejecuciones anteriores.

En el caso eléctrico, **Parámetros de la variante** permite guardar los valores
de las baterías sin ejecutar. Abre **Preparar ejecución**, elige inicio, fin exclusivo, zona y
resolución, y pulsa **Validar preparación**. Por ejemplo, desde las 00:00 hasta
las 02:00 de un mismo día cubre dos intervalos de una hora. La cobertura y la
resolución deben corresponder a las entradas. **Ejecutar caso eléctrico** se
habilita con una preparación válida; editar las entradas o el período exige
validar otra vez.

En ambas preparaciones, **Timeout de la corrida (segundos)** fija el tiempo
máximo del cálculo: por defecto son 300 segundos (5 minutos). Por ejemplo,
usa 1800 para permitir hasta 30 minutos. Debe ser un entero mayor que cero;
no incluye la espera en cola ni la validación previa. Cambiarlo exige volver
a validar y queda registrado en el avance de esa corrida, sin crear una
revisión de la variante ni duplicar la versión de las mismas entradas.

La red hidráulica ejecuta siempre la variante seleccionada desde **Preparar ejecución**. La primera vez,
selecciona la red promovida que servirá de base y guarda la asociación. Sus
entradas se heredan expresamente; los vínculos guardados en la variante sustituyen
las entradas correspondientes. El objetivo, el gap y el valor terminal
del agua por embalse, en USD/hm³, se guardan con **Guardar cambios en «variante»**.
Guarda o descarta los parámetros pendientes antes de validar. La base permanece
asociada al volver a ejecutar y no sigue las ediciones posteriores del diagrama.

El CMg se consulta y edita en las vistas de la mesa. En **Configurar vista**,
elige la central y selecciona la serie de **CMg (USD/MWh)**. Cambia a **Tabla**
y pulsa un valor o **Editar entrada** en esa columna para cambiar sus precios
sin modificar los de las demás centrales ni otras variantes. La misma vista
permite alternar a **Gráfico**. Para vincular una fuente ya guardada, abre
**Datos** del escenario y usa el rol **CMg de la central**.
Los ingresos se calculan con la generación de cada central y su propio precio.
Una configuración por central incompleta bloquea la validación e identifica la
central faltante. Las ejecuciones antiguas conservan sus precios originales.

Elige rango UTC, resolución, objetivo y opciones económicas requeridas.
Revisa cualquier remuestreo indicado antes de **Validar red hidráulica** y
**Ejecutar red hidráulica**. La red v3 se ejecuta por este camino; el hidro simple
v2 participa en el caso eléctrico.

Si el escenario contiene una red hidráulica y también un borrador eléctrico,
la mesa usa la red hidráulica para preparar y ejecutar. El borrador eléctrico se
conserva en su editor; sus componentes y vínculos pendientes no se mezclan con los
de la red. Esto también se aplica al recargar la mesa sin un run seleccionado.
Desde **Preparar ejecución hidráulica** puedes revisar los componentes de la
versión fuente, validar el período, ejecutar y consultar los
resultados sin salir de la mesa. La vista previa muestra los primeros 12
intervalos; la validación comprueba la cobertura del período completo.

Las fechas y la resolución pertenecen a la preparación de ejecución: cambiar
noviembre por diciembre no agrega revisiones de variante. Cada clic deliberado
en **Ejecutar** crea una corrida. Si las entradas completas y su procedencia
coinciden con una preparación anterior, reutiliza su versión ejecutable, incluso
al volver a noviembre. Cada corrida conserva sus resultados y archivos propios.
Un reintento tras perder conexión recupera la solicitud ya aceptada.

El avance distingue cola, ejecución, guardado, éxito y fallo. Puedes recargar para
recuperar el mismo run. Si se pierde la conexión, usa **Reintentar conexión**;
una corrida fallida conserva las entradas y explica el error, sin ofrecer salidas.

## Comparar, recuperar y exportar

Tras completar la ejecución, usa **Ver resultados en la mesa** o su equivalente
hidráulico. **Antes**, **Comparar** y **Después** consultan el snapshot ejecutado:
editar hoy no altera esos valores históricos. **Preparación actual** vuelve a
las entradas del caso.

Para comparar salidas, selecciona una **Ejecución de referencia** compatible.
**Sin referencia previa** significa que no existe un antes ni una diferencia
para esa salida. La Δ es después menos antes, solo entre el mismo objeto,
magnitud, unidad e intervalos. El volumen inicial de un embalse es un parámetro;
no se presenta como una trayectoria histórica.

**Historial de ejecuciones → Consultar** recupera una corrida completada y su
procedencia. También lista todas las revisiones guardadas, su autor, fecha y
cambios, incluso las que tienen cero corridas. Dentro de cada revisión se agrupan
las corridas por versión ejecutable y período; **Abrir corrida #…** muestra los
valores que usó esa corrida. Los históricos sin asociación documentada se
conservan bajo **Sin variante registrada** y siguen accesibles por su enlace.
**Período de consulta** recorta el histórico en UTC, con fin exclusivo,
sin modificar el período preparado para ejecutar. **Todo el run** restaura el
rango completo. **Exportar CSV de vistas visibles** descarga las señales y el
rango consultados, con unidades, identidades, estados y orígenes. Una ausencia
se conserva como ausencia, sin convertirla en cero.

## Agregar activos y series manuales

En una red v3, **Editar activos hidráulicos** permite usar un activo existente o
crear un embalse/central. Completa límites, curvas, aportes, unidades y conexiones;
un borrador incompleto no se puede promover. Guarda el diagrama, genera el preview
y promueve una versión. **Preparar versión en la mesa** permite ejecutarla. Una
edición posterior necesita otra versión promovida para llegar a la simulación.

**Crear serie manual** publica una serie de apoyo asociada a un objeto. Agrégala
a una vista y usa **Gestionar serie manual** para editarla. El apoyo no participa
en el modelo. **Vincular revisión publicada** requiere un destino compatible,
motivo y confirmación; reemplaza esa entrada y exige revalidar. Este vínculo se
ofrece para variantes eléctricas e hidro simple v2. En red v3, usa el editor y
la versión promovida para cambiar entradas ejecutables.

## Teclado y pantalla estrecha

Tab recorre los controles. Flechas izquierda/derecha, Inicio y Fin cambian de
pestaña. Los diálogos devuelven el foco al cerrar; Escape respeta la confirmación
de cambios pendientes. A 390 px las vistas se apilan y las tablas conservan su
desplazamiento local, sin ensanchar toda la página.
