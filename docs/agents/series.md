# Series de tiempo y preparación

Importa datos, vincula una revisión a la variante y comprueba la cobertura temporal.

## Elegir o importar la serie

1. Abre **Datos** en el escenario. Identifica la variante, el componente y la necesidad concreta, por ejemplo demanda en MW, afluente en m³/s o precio en USD/MWh.
2. Consulta **Ver catálogo del proyecto** o, si está habilitado, **Catálogo de series**. Revisa unidad, origen, revisión, resolución y rango de cada candidata. Una coincidencia de nombre por sí sola es insuficiente.
3. Si necesitas importar y tienes autorización, usa **Importar series de tiempo**. Elige el archivo CSV o XLSX, indica la zona horaria y asigna las columnas de fecha, duración y valores. En **Revisión**, comprueba filas, unidades, huecos y duplicados antes de completar la importación.

## Asignar y verificar

- Si ves selectores de series, elige todas las fuentes requeridas y usa **Confirmar fuentes**.
- Si ves **Revisar fuente** o **Ver fuentes del componente**, sigue el enlace desde la necesidad del modelo. Para una fuente genérica puede hacer falta **Asociar fuente al objeto** y luego **Usar revisión en una variante**. Comprueba el objeto y la revisión fijada al regresar.

Importar una serie la incorpora al catálogo. Asociarla a un objeto permite utilizarla allí. Fijar la revisión determina los valores que usará la variante.

## Preparar una corrida

Elige inicio y fin exclusivo dentro de la cobertura común y pulsa **Revisar preparación**. Verifica la zona horaria y la duración de los intervalos. Si una fuente termina antes, pide los datos faltantes o acuerda un rango menor. Evita rellenar huecos sin autorización.

Cuando la preparación esté vigente y la ejecución esté autorizada, pulsa **Ejecutar variante** una vez. Anota el identificador y abre [Ejecuciones](/docs/agents/resultados.md) para seguir el progreso.
