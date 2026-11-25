# MESA-XLSX-006 · Convertir cotas, volúmenes y caudales mínimos al descargar

Estado `Done` · Tipo `AFK` · Triage `ready-for-agent` · [Tracker](../tracker.md)

## What to build

Al precargar la plantilla, representar la cota y el volumen de embalse en el instante inicial de cada fila. Conservar la exigencia de caudal mínimo en toda la duración de la fila. La regla se elige por el tipo de variable asociado a la columna, incluso cuando un caudal medio y uno mínimo comparten unidad.

## Acceptance criteria

- [x] **Cota y volumen al refinar.** Se usa la muestra exacta si existe. Para un instante intermedio se interpola linealmente según el tiempo transcurrido entre las dos muestras válidas consecutivas que lo rodean. Cotas de 100 m a las 08:00 y 102 m a las 09:00 producen 100,5 m a las 08:15 y 101 m a las 08:30.
- [x] **Cota y volumen al agrupar.** Se toma el estado en el instante inicial de la fila. Cuatro cotas de 100 m, 100,5 m, 101 m y 101,5 m en los cuartos de la hora de las 08:00 dan **100 m** en la fila horaria. En una conversión de 20 a 30 minutos, si el volumen vale 12 hm³ a las 08:20 y 18 hm³ a las 08:40, la fila de las 08:30 comienza con **15 hm³**.
- [x] Una muestra exacta basta para escribir el estado en ese instante. Donde haría falta extrapolar o atravesar una muestra ausente, se deja vacía la celda correspondiente. Las marcas de estado se interpretan según el instante que representan en el origen.
- [x] **Caudal mínimo exigido.** Cada subintervalo contenido en un tramo recibe su exigencia. Si una celda abarca varios tramos, se guarda la mayor exigencia con solape positivo. Mínimos de 5, 5, 8 y 5 m³/s en cuatro cuartos dan **8 m³/s** en la hora. Una exigencia que entra en vigor justo al terminar la celda pertenece a la siguiente.
- [x] Para el caudal mínimo se exige cobertura completa de la celda. Un tramo ausente deja la celda vacía. Un mínimo explícito de cero es válido. Con orígenes cada 20 minutos y destinos cada 30, una exigencia elevada entre 08:20 y 08:40 se conserva en ambos destinos que la tocan.
- [x] Una prueba descarga y abre el libro hidráulico desde el escenario. Verifica la selección de regla por variable, las unidades y los resultados numéricos anteriores, e incluye huecos en los estados y en el mínimo. La prueba utiliza pares de resoluciones distintos de 1 hora y 15 minutos.

## Blocked by

- [MESA-XLSX-004 · Precargar desde otra variante](MESA-XLSX-004-precargar-variante.md)

## Verificación

Desde **Datos**, la descarga de 20 a 30 minutos da 15 hm³ a las 08:30 entre dos volúmenes de 12 y 18 hm³. En el mismo libro, un aporte de 10, 40 y 70 m³/s da medias de 20 y 60 m³/s, mientras un mínimo de 5, 8 y 5 m³/s exige 8 m³/s en ambas filas. La prueba abre también el libro a 15 minutos y comprueba los ceros y las celdas vacías de cada hoja. [Pruebas de navegador](../../../../frontend/e2e/mesa-variant-template.spec.ts)

Dos cotas horarias de 100 y 102 m producen 100, 100,5, 101 y 101,5 m en los cuatro cuartos de la primera hora. Al subir esos cuartos con mínimos de 5, 5, 8 y 5 m³/s, la descarga horaria empieza en 100 m y exige 8 m³/s. Una exigencia de 11 m³/s que empieza a las 09:00 aparece en la hora siguiente. [Prueba de ida y vuelta](../../../../frontend/e2e/mesa-variant-template.spec.ts)

Las pruebas HTTP comprueban que un ajuste manual modifica la interpolación de los estados vecinos, que una lectura exacta basta por sí sola y que un período ausente interrumpe la interpolación con ambas convenciones de fecha. [Plantillas](../../../../tests/test_mesa_variant_template.py) · [Mediciones y ajustes](../../../../tests/test_mesa_operational_comparison.py)
