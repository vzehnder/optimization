# Mesa de optimización

Configura vistas, prepara una corrida eléctrica o hidráulica y recupera resultados anteriores.

## Leer y organizar la mesa

Abre **Mesa de optimización** desde el escenario. Verifica el caso, el modo y la variante activa. Si buscas un resultado existente, entra primero en **Historial de ejecuciones** y comprueba el identificador. Para estudiar cambios, verifica el destino en Análisis antes de guardar valores que puedan afectar a Producción.

- En **Organizar mesa**, agrega una vista en una celda libre. En **Configurar**, elige componente, series y ejes. Distingue las unidades, especialmente al combinar generación y precio.
- Alterna **Gráfico** y **Tabla**. Para leer valores exactos usa la tabla, ya que el gráfico puede agrupar intervalos. **Guardar mesa** conserva la distribución personal. Editar una entrada es una operación independiente que cambia la preparación.
- **Cómo usar la mesa** ofrece ayuda dentro de la aplicación. Si se necesita una nueva red, revisa [Simulación hidráulica](/docs/agents/hidraulica.md).

## Preparar y ejecutar

1. Pulsa **Preparar ejecución**. Comprueba el inicio, el fin exclusivo, la zona horaria, las fuentes y el estado inicial. En hidráulica verifica también la red activa y los parámetros de los embalses.
2. Usa **Validar preparación** para el caso eléctrico o **Validar red hidráulica** para la red. Resuelve las entradas faltantes y vuelve a validar tras cualquier cambio.
3. Si la orden incluye lanzar la corrida, pulsa **Ejecutar caso eléctrico** o **Ejecutar red hidráulica**. Registra el número de ejecución. Si se pierde la conexión, consulta el historial antes de enviar otra solicitud.

## Consultar y exportar

Selecciona la corrida completada y una referencia compatible para [comparar](/docs/agents/comparaciones.md). **Período de consulta** recorta el histórico mostrado sin cambiar la preparación. Comprueba el rango y las series visibles antes de **Exportar CSV de vistas visibles**. Vuelve a **Preparación actual** para ver las entradas vigentes.
