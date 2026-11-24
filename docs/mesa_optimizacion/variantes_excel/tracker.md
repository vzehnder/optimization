# Variantes de análisis con plantillas Excel

Desglose aprobado el 24 de noviembre de 2026. MESA-XLSX-001 a MESA-XLSX-004 están completados (`Done`). El siguiente issue es MESA-XLSX-005, convertir precios, potencias y caudales medios al descargar. MESA-XLSX-005 y MESA-XLSX-006 son de tipo `AFK` y llevan el triage `ready-for-agent`.

Desde **Datos** del escenario, el analista elige fechas, resolución y una de dos plantillas. La limpia trae las series de entrada que corresponden al modelo, con sus unidades, componentes y fechas. La precargada trae además los valores de la variante de origen elegida, convertidos a la resolución solicitada según la variable. Al subir el libro con un nombre, se crea una variante de análisis independiente, limitada a las fechas de la planilla. Una celda borrada, una fila de valores vacíos y una columna vacía conservan su ausencia al guardar y preparar la variante.

| Issue | Entrega verificable | Depende de |
| --- | --- | --- |
| [MESA-XLSX-001 · Descargar la plantilla limpia](issues/MESA-XLSX-001-plantilla-limpia.md) | Descargar un libro con varias hojas y con las fechas y los componentes del escenario. | — |
| [MESA-XLSX-002 · Crear la variante al subir la plantilla](issues/MESA-XLSX-002-importar-variante.md) | Abrir en la mesa una variante nueva con los números y los vacíos del libro. | 001 |
| [MESA-XLSX-003 · Ejecutar un período de la variante importada](issues/MESA-XLSX-003-ejecutar-periodo.md) | Ejecutar fechas cubiertas y localizar la entrada que falta si el período elegido la requiere. | 002 |
| [MESA-XLSX-004 · Precargar desde otra variante](issues/MESA-XLSX-004-precargar-variante.md) | Descargar los valores de la revisión elegida para las fechas solicitadas a igual resolución. | 001 |
| [MESA-XLSX-005 · Convertir precios, potencias y caudales medios](issues/MESA-XLSX-005-convertir-series-de-intervalo.md) | Descargar series de intervalo en otra grilla conservando su valor medio por duración. | 004 |
| [MESA-XLSX-006 · Convertir cotas, volúmenes y caudales mínimos](issues/MESA-XLSX-006-convertir-estados-y-minimos.md) | Descargar estados al inicio de cada intervalo y conservar la exigencia máxima de caudal mínimo. | 004 |

## Reglas de conversión al precargar

Las reglas se eligen por el significado de la serie. Se aplican a cualquier par de resoluciones admitidas, incluidos pares que no sean múltiplos entre sí. Los solapes y las distancias entre muestras se calculan por tiempo transcurrido. En Excel, el analista recibe valores numéricos que puede editar o borrar.

| Serie | Al refinar la resolución | Al agrupar intervalos |
| --- | --- | --- |
| Precio, demanda, potencia disponible, caudal medio | Mantener cada valor dentro de su intervalo de origen. Si una celda cruza un límite, ponderar los tramos por duración. | Promediar ponderando la duración cubierta por cada valor. |
| Cota y volumen de embalse | Interpolar linealmente entre muestras consecutivas válidas en el instante de inicio de cada fila. | Tomar el estado al inicio. Si este cae entre dos muestras consecutivas válidas, interpolar en ese instante. |
| Caudal mínimo exigido | Mantener la exigencia de cada tramo. Si una celda abarca dos exigencias, tomar la mayor. | Tomar el máximo de los tramos con solape positivo. |

Una media o un máximo requieren cobertura de todo el intervalo de destino. Para un estado basta la muestra del instante inicial o las dos muestras contiguas que permiten calcularlo. Un vacío que impida ese cálculo se conserva. El remuestreo se hace al descargar la plantilla precargada. Subirla guarda lo que dejó el analista en cada celda.

## Comprobación del flujo completo

Desde una variante con datos anuales, descargar enero a otra resolución. Cambiar un caudal del lunes a cero, borrar un precio requerido del martes y subir el libro como «Enero ajustado». Al reabrir, el lunes muestra el cero y se puede ejecutar si sus demás entradas están completas. La preparación del martes identifica el precio faltante. La nueva variante termina en enero y la de origen conserva tanto el precio borrado en Excel como sus datos de febrero.

La preparación y ejecución siguen el flujo de la mesa y registran la revisión importada. [Variantes y corridas](../variantes_y_corridas.md) · [Modos de producción y análisis](../modos_produccion_analisis/guia_uso.md)
