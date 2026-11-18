# MESA-MOD-006 · Construir la serie continua de resultados de producción

Status: Done
Responsable: Codex · inicio y cierre 2026-11-18
Type: AFK
Triage: ready-for-agent
Source: [Decisiones aprobadas](../decisiones.md)
User stories covered: HU-06
Fecha de creación: 2026-11-17

## What to build

Después de una corrida de producción exitosa y validada, incorporar su horizonte completo a las series operativas de salida. El usuario consulta una serie continua por activo y variable, compuesta por las corridas vigentes en cada intervalo, con huecos explícitos y procedencia. Persistir los valores de forma independiente de los archivos completos de cada corrida para permitir su retención posterior.

## Acceptance criteria

- [x] La mesa consulta y representa la salida consolidada por activo, variable y rango; las fechas nunca optimizadas permanecen vacías, sin cero ni interpolación ficticios.
- [x] Una corrida válida aporta todo su horizonte alineado a la grilla fija de producción, reemplaza los intervalos solapados que le corresponden y conserva los demás.
- [x] La procedencia de cada intervalo identifica corrida, snapshot, instante y orden de solicitud. La identidad del activo y señal, no su nombre o posición, determina la serie afectada.
- [x] La secuencia de solicitudes de producción se persiste. Por intervalo gana la solicitud más reciente entre las corridas válidas completadas; una más antigua que termina tarde no revierte valores posteriores.
- [x] Una corrida antigua que termina tarde puede completar intervalos no cubiertos por otra posterior. Una solicitud posterior fallida o cancelada no desplaza resultados válidos.
- [x] Consolidar valida el conjunto requerido de resultados y publica la actualización atómicamente. Un resultado incompleto o incompatible no produce una sustitución parcial silenciosa.
- [x] Los reintentos son idempotentes. Un fallo entre fin del solver y consolidación deja estado observable y recuperación posible, conservando íntegra la serie anterior.
- [x] Solo corridas con propósito persistido de producción pueden consolidar. Análisis, réplicas y cambios de selección en la interfaz no pueden escribir en esta serie.
- [x] Los valores consolidados se leen sin depender de conservar el archivo histórico completo de cada corrida fuente. Las referencias a run y snapshot permanecen válidas.
- [x] Un cambio de topología o de señales no reutiliza identidades retiradas ni conserva una salida antigua como si fuera un resultado nuevo dentro del horizonte; se conserva procedencia y se explican las incompatibilidades.
- [x] Pruebas verifican valores literales de R1 días 1–7 y R2 días 5–10: 1–4 de R1, 5–10 de R2, con sus hashes/procedencias; cubren orden inverso de finalización, fallo, reintento, huecos y ejecución eléctrica e hidráulica.
- [x] La recarga de gráficos y tablas muestra los mismos intervalos y valores. El éxito del solver y el estado de consolidación se distinguen cuando esta aún está pendiente o falló.

## Blocked by

- [MESA-MOD-003](./MESA-MOD-003-combinar-reales-y-proyecciones-por-entrada.md)
- [MESA-MOD-004](./MESA-MOD-004-resolver-estado-inicial-real-corregible.md)

## Demostración de cierre

Ejecutar dos horizontes solapados y consultar una ventana más larga: comprobar los tramos conservados, reemplazados y vacíos, y repetir con finalización fuera de orden.

Se aplicó la [definición de terminado y validación](../decisiones.md#validación-y-definición-de-terminado), se registró la [evidencia TDD, capturas y límites](../evidencia/MESA-MOD-006.md) y se actualizó el [tracker](../tracker.md). PostgreSQL queda sin verificación por entorno no disponible, conforme a la definición de terminado.
