# Ejecuciones y resultados

Recupera una corrida por su identificador, verifica su estado e interpreta sus resultados.

## Encontrar una corrida

En el escenario abre **Ejecuciones** y selecciona **Ejecución** con el número solicitado. Revisa la versión y la variante. Para saber qué fechas cubre, consulta los datos simulados y la procedencia. La fecha de creación indica cuándo se lanzó la corrida.

- **En cola** o **En ejecución**. Sigue el progreso de esa misma ejecución. La ausencia de una brecha de optimalidad en un modelo continuo puede ser normal.
- **Fallida**. Pulsa **Ver diagnóstico**, identifica la fase que falló y conserva el mensaje relevante. Evita repetir la ejecución sin conocer la causa.
- **Cancelada**. Comunica que la corrida se detuvo. No la uses como una solución completa.
- **Finalizada**. Comprueba el estado de terminación del optimizador y los límites aplicados antes de afirmar que la solución es óptima.

## Interpretar y comunicar

1. En **Detalle técnico y auditoría**, revisa **Procedencia de esta ejecución**, **Series de entrada** y los archivos disponibles. Usa las revisiones de la corrida aunque el modelo haya cambiado.
2. Comprueba unidades y resolución. Por ejemplo, una generación media de 4 MW durante media hora equivale a 2 MWh. A 60 USD/MWh representa 120 USD brutos. Distingue ese ingreso de costos, penalizaciones y valor del agua.
3. Informa el identificador, el período con zona horaria, la unidad y la fuente de cada cifra. Señala ausencias de datos. Para descargar series de vistas usa la [mesa](/docs/agents/mesa-optimizacion.md).

**Comparar esta ejecución** abre la [comparación de corridas](/docs/agents/comparaciones.md). **Preparar informe** inicia un [borrador para el cliente](/docs/agents/informes.md).
