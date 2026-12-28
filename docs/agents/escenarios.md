# Escenarios y variantes

Identifica el caso y la variante de entrada antes de preparar una optimización.

## Qué representa cada elemento

- El **proyecto** agrupa escenarios y recursos compartidos.
- El **escenario** reúne el modelo, sus versiones y el historial de corridas.
- El **caso** identifica la configuración de trabajo. Una **variante** selecciona las entradas para esa configuración. Dos variantes pueden usar revisiones diferentes de una misma señal.
- Una **versión** conserva una instantánea ejecutable. Una **ejecución** o corrida es un intento de resolver una versión. Registra ambos identificadores por separado.

## Recorrido por el escenario

1. Lee **Resumen**. Comprueba el estado del modelo y la última ejecución. Para revisar una corrida anterior entra directamente en [Ejecuciones](/docs/agents/resultados.md).
2. Usa [Modelo](/docs/agents/modelo.md) para configurar componentes. Para una red hidráulica detallada abre **Avanzado** y luego [Diagrama hidráulico](/docs/agents/hidraulica.md).
3. En **Datos**, elige la variante y sus [fuentes](/docs/agents/series.md). Define el período, revisa la preparación y comprueba las advertencias.
4. Si está disponible, [Mesa de optimización](/docs/agents/mesa-optimizacion.md) permite preparar, ejecutar, consultar y comparar dentro del mismo caso.

Al cambiar de pantalla, comprueba la selección activa. Una variante predeterminada puede ser distinta de la que pidió el usuario. Si la preparación quedó desactualizada, vuelve a revisarla antes de ejecutar.
