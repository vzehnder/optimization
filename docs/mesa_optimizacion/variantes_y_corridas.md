# Variantes editables y versiones ejecutables

La identidad de la variante, su revisión guardada, la versión ejecutable y la
corrida se registran por separado. El despliegue requiere reiniciar FastAPI y
compilar el frontend; `AnalystStore` instala las tablas nuevas e inicializa una
revisión con la configuración comprobable de cada variante existente. No cambia
los IDs de versiones, corridas, resultados, diagramas ni publicaciones anteriores.

## Persistencia y concurrencia

- `case_input_variant_revisions` conserva configuración, padre, autor, fecha,
  campos modificados y huella. Un trigger impide actualizar revisiones.
- `case_input_variant_heads` apunta a la revisión vigente. El guardado verifica
  `expected_revision_id` bajo el bloqueo de variante y actualiza ambos registros
  en la misma transacción. Los lotes canónicos incluyen esa revisión en su ETag;
  la edición de series lleva también `expected.variant_revision_id`.
- `mesa_executable_versions` impone unicidad por escenario, caso, variante
  (o versión fuente explícita) y huella de equivalencia. Conserva además la
  representación canónica completa para comprobar coincidencias.
- `variant_revision_executions` admite que varias revisiones usen la misma
  versión. La procedencia de cada corrida registra la revisión realmente usada.
- `mesa_run_receipts` impone unicidad por escenario, actor y clave de solicitud.
  Repetir una clave con otro contenido devuelve 409; una intención nueva usa
  otra clave y crea otra corrida, aunque el cálculo anterior haya fallado.

SQLite usa `BEGIN IMMEDIATE`; PostgreSQL bloquea escenario, variante y fuentes.
Tras validar con Julia se resuelve de nuevo la preparación dentro de la
transacción. Cualquier conflicto revierte versión, asociaciones y corrida.
La cola recibe el ID después del commit.

La equivalencia normaliza números sin redondearlos e instantes con offset a UTC.
Incluye documento efectivo, base, procedencia exacta de series, período,
resolución y contrato. Usuario, hora de solicitud, clave y disposición visual
quedan fuera. La huella de vigencia incluye la revisión preparada y es distinta
de la equivalencia: revertir un parámetro puede reutilizar una versión sin
eliminar la revisión que documenta esa reversión.

## Lectura y edición

`GET /api/scenarios/{id}/mesa/variants` lista las identidades del caso.
`GET /api/scenarios/{id}/mesa/variants/{variant_id}` entrega la revisión vigente.
`PUT` guarda base y parámetros usando `expected_revision_id`; no ejecuta Julia.
Las fuentes canónicas conservan ID de revisión y huella; las fuentes del catálogo
legado incluyen una copia sellada de los valores en la revisión. Una fuente
desactualizada bloquea la preparación y requiere revisar su vínculo.

La edición de tablas publica una copia local o una revisión de esa copia dentro
de la misma transacción que actualiza el vínculo y el historial de la variante.
Conserva las muestras fuera del intervalo visible. Un guardado sin diferencias
no publica nuevas revisiones. El formulario de Datos envía también la revisión
esperada al modificar vínculos legados de una variante con historial.

Los dos lanzadores devuelven `run_id`, `variant_revision_id`,
`scenario_version_id` y `scenario_version_reused`. La vía hidráulica con
`source_scenario_version_id` continúa disponible sin inferir una variante.
Por variante, la base guardada determina topología y parámetros iniciales;
las series heredadas o vinculadas usan el mismo resolvedor para vista previa y
ejecución. Se mantienen los remuestreos hidráulicos explícitos y las reglas
temporales eléctricas.

El CMg hidráulico se vincula a cada `hydraulic_plant` con el rol
`hydraulic_plant_price`, como serie de la variante. La preparación escribe
`plant_price_usd_per_mwh` por período y exige cobertura para todas las centrales
modeladas. Julia usa ese precio para cada unidad de la central y suma sus
ingresos; los archivos por unidad conservan el CMg y el ingreso respectivos.
Las entradas antiguas con un precio común siguen siendo legibles. Los gráficos
y las comparaciones históricas consultan el precio de cada central en el snapshot.

La mesa prepara únicamente la variante seleccionada. La API histórica por
`source_scenario_version_id` sigue disponible para consumidores anteriores.
`scripts/seed_example_plant_prices.py --scenario ID --variant ID` permite cargar
series sintéticas en un ejemplo explícito, conservando vínculos de CMg existentes.

## Verificación

Desde la raíz, con `DATABASE_URL=sqlite:///:memory:`:

```powershell
.venv\Scripts\python.exe -m unittest tests.test_mesa_variant_revisions tests.test_mesa_editing tests.test_mesa_execution tests.test_mesa_hydraulic_execution tests.test_mesa_history
```

`MESA_POSTGRES_TEST_URL` habilita el mismo contrato en PostgreSQL. Debe apuntar a
una instancia de pruebas con permiso para crear bases: cada prueba crea y elimina
su propia base, incluidas las conexiones concurrentes.

Desde `frontend`:

```powershell
npm.cmd run api:check
npm.cmd run check
npm.cmd run build
node node_modules/@playwright/test/cli.js test -c playwright.mesa.config.ts mesa-variants.spec.ts
```

La aceptación de navegador selecciona «Seca», guarda el valor del agua, recarga,
protege una edición pendiente al cambiar de variante, ejecuta dos veces con Julia
y abre ambas corridas desde el historial. Comprueba IDs de versión y revisión y
el valor persistido en el documento ejecutable.
