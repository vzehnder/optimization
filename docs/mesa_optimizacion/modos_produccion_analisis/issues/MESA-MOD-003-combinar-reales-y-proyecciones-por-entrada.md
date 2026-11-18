# MESA-MOD-003 · Combinar reales y proyecciones por entrada

Status: Done
Responsable: Codex · inicio 2026-11-17
Type: AFK
Triage: ready-for-agent
Source: [Decisiones aprobadas](../decisiones.md)
User stories covered: HU-03
Fecha de creación: 2026-11-17

## What to build

Extender las tres capas a datos proyectados y permitir configurar por cada entrada de una variante la política «Prioridad real» o «Usar proyectada». Completar selección de fuentes, edición, vista previa, ejecución y snapshot en producción y análisis. El usuario debe poder entender por qué se eligió cada valor y reproducirlo aunque después cambien las fuentes.

## Acceptance criteria

- [x] Cada entrada admite fuentes real y proyectada compatibles, con capas manuales independientes para ambas clases; se reutilizan las herramientas de carga existentes.
- [x] La política predeterminada «Prioridad real» elige real efectiva por intervalo y, cuando falte, proyectada efectiva; ausencia en ambas bloquea la ejecución si la entrada es requerida.
- [x] «Usar proyectada» elige proyectada efectiva aunque exista real. Si falta la proyectada necesaria, se informa el faltante sin sustituirla silenciosamente por real.
- [x] La política se guarda por variante y por entrada; una corrida puede combinar aportes con prioridad real y precios proyectados.
- [x] Las capas manuales se resuelven antes de elegir entre real y proyectada. Un real manual disponible tiene prioridad en «Prioridad real» aunque falte la medición original.
- [x] La tabla y los gráficos identifican real, proyección, ajuste y ausencia sin presentar una proyección de respaldo como dato medido.
- [x] Preparación y ejecución coinciden y congelan política, valores, clases realmente elegidas por intervalo, revisiones, hashes y transformaciones explícitas aplicadas.
- [x] Las reglas se aplican a las entradas exógenas de los contratos eléctricos e hidráulicos existentes; no cambian los límites del motor ni autorizan proyecciones como estado inicial.
- [x] Actualizar originales válidas reevalúa la selección y preserva ajustes. La corrida anterior sigue usando su snapshot y no cambia al cargar nuevos reales.
- [x] Las pruebas cubren selección mixta, prioridad real con respaldo, proyección forzada, ajustes en ambas clases, huecos y actualización concurrente, incluyendo un recorrido de configuración/recarga/ejecución en cada modo.

## Blocked by

- [MESA-MOD-002](./MESA-MOD-002-editar-reales-con-capas-original-manual-efectiva.md)

## Demostración de cierre

Ejecutar con aportes reales y precios proyectados; cargar después reales antes ausentes y verificar que cambia la siguiente preparación, mientras el snapshot de la corrida anterior permanece idéntico.

Aplicar la [definición de terminado y validación](../decisiones.md#validación-y-definición-de-terminado), registrar la evidencia al implementar y actualizar el [tracker](../tracker.md). Este issue no está implementado ni verificado todavía.
