# Modelo eléctrico y reglas

Configura componentes, comprueba sus conexiones y valida el modelo guardado.

## Editar el modelo

1. En el escenario, abre **Modelo**. Identifica los buses, los activos conectados y las señales necesarias. Para embalses, tramos y centrales en cascada usa el [diagrama hidráulico](/docs/agents/hidraulica.md).
2. Revisa las capacidades y los límites de intercambio. En una batería (BESS), distingue potencia de carga y descarga en MW de energía almacenada en MWh. Comprueba el estado inicial, límites, eficiencias y condición final.
3. Si el usuario autorizó los cambios, usa **Guardar modelo**. Si hay cambios ajenos o un conflicto, vuelve a leer la versión guardada antes de editar otra vez.
4. En **Caso generado**, usa **Generar preview** cuando esté disponible. Con los cambios guardados, **Validar con Julia** comprueba el caso. Revisa el componente señalado por cada error y repite la validación tras corregirlo.

## Reglas y ejecución

Si el componente tiene reglas, comprueba a qué objeto se aplican, sus unidades, las señales usadas y la vigencia temporal. Una regla editada puede necesitar otra prueba y una nueva aplicación a la variante. Revisa el cumplimiento en los resultados de esa corrida.

Para ejecutar la variante, vuelve a [Datos](/docs/agents/series.md). **Promover version** crea una versión para el recorrido manual y requiere una validación vigente. Comprueba con el usuario qué recorrido necesita antes de promover.
