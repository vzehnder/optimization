# MESA-MOD-010 · Programar optimizaciones periódicas con horizonte móvil

Status: Done
Responsable: Codex · inicio y cierre 2026-11-18
Type: AFK
Triage: ready-for-agent
Source: [Decisiones aprobadas](../decisiones.md)
User stories covered: HU-10
Fecha de creación: 2026-11-17

## What to build

Permitir configurar desde producción la frecuencia y el horizonte móvil de sus optimizaciones, consultar los disparos y ejecutar también bajo demanda. Reutilizar programación, disparador, cola y motor existentes, haciendo que cada disparo siga el mismo resolvedor de entradas, snapshot, consolidación y retención de la ejecución manual.

## Acceptance criteria

- [x] La mesa permite crear, consultar, actualizar, pausar y reanudar la programación autorizada de producción con frecuencia soportada, zona, anclaje e intervalo de horizonte móvil visibles.
- [x] La programación identifica la única variante operativa y respeta su resolución y grilla; no genera variantes por disparo ni permite apuntar una programación operativa a análisis o réplica.
- [x] Cada disparo determina su rango concreto y resuelve las originales vigentes válidas, ajustes persistentes, políticas por entrada y estados iniciales correspondientes a ese inicio.
- [x] Una nueva original válida puede alimentar el siguiente disparo sin perder ajustes. Los controles de revisión, vigencia, cobertura, compatibilidad y límites se conservan; no se ejecuta silenciosamente con una revisión obsoleta.
- [x] Se reutiliza el mismo camino semántico de preparación y snapshot que en una corrida manual, incluyendo reglas de componentes cuando apliquen; el disparo añade su propia procedencia de programación.
- [x] Falta de estado inicial, huecos, fuente inválida o conflicto deja un disparo fallido con causa visible, sin modificar la salida vigente ni desactivar silenciosamente la programación.
- [x] La mesa muestra último/próximo disparo, rango resuelto, corrida, estado y error. La configuración y la ejecución respetan los permisos existentes de programación.
- [x] Las corridas manuales adicionales y las automáticas comparten el orden persistido de producción, las reglas de solapamiento y la política de retención; una finalización tardía no revierte resultados posteriores.
- [x] Reintentos del disparador no duplican el mismo disparo lógico ni su consolidación. Pausar y reanudar no dispara de golpe un historial de corridas atrasadas sin una política visible y compatible con la programación existente.
- [x] La frecuencia y el anclaje explican si representan intervalos transcurridos o una hora local; las fechas de disparo y el horizonte se verifican ante cambios de hora, sin asumir que todos los días locales duran 24 horas.
- [x] Pruebas recorren al menos dos disparos con cambio de original y un ajuste persistente, una ejecución manual intermedia, un fallo por datos faltantes y un reintento; verifican snapshots, tramos consolidados y retención.
- [x] Se documenta y verifica el mecanismo real que invoca el planificador existente; guardar una programación en la UI no se presenta como ejecución automática si falta configurar ese disparador.

## Blocked by

- [MESA-MOD-009](./MESA-MOD-009-retirar-salidas-reemplazadas-y-conservar-snapshots.md)

## Demostración de cierre

Programar una optimización diaria con horizonte de siete días, ejecutar dos disparos y una corrida manual intermedia, observar la actualización de tramos y el historial; provocar un faltante y recuperarlo sin perder resultados vigentes.

El disparador CLI ejecutó dos horizontes eléctricos de 168 horas desde una base
aislada. La corrida manual intermedia terminó después del segundo disparo.
De las 192 horas consultadas, una quedó atribuida al primer disparo, 23 a la
corrida manual y 168 al segundo. Se conservó el ajuste tras actualizar la fuente,
se retiró la salida histórica reemplazada y el faltante del tercer inicio dejó
intacta la serie. El disparo posterior volvió a completarse con el estado corregido.

La mesa hidráulica mostró la corrida completada en Chromium. Se comprobó la
compilación de una regla publicada para el horizonte del disparo y la reutilización
de una misma corrida tras una interrupción de la cola.
En el cambio de hora de Santiago, Julia completó las dos horas locales repetidas
y la consulta de producción devolvió los dos intervalos con su procedencia.
[Guía de uso e instalación](../guia_uso.md#programar-producción-con-horizonte-móvil) ·
[Evidencia y alcance de las pruebas](../evidencia/MESA-MOD-010.md) · [Tracker](../tracker.md).
