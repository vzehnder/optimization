# MESA-MOD-004 · Resolver el estado inicial desde datos reales corregidos

Status: Done
Responsable: Codex · inicio y cierre 2026-11-17
Type: AFK
Triage: ready-for-agent
Source: [Decisiones aprobadas](../decisiones.md)
User stories covered: HU-04
Fecha de creación: 2026-11-17

## What to build

Permitir vincular el estado observado de cada componente que lo requiera y obtener el valor inicial de la corrida desde su serie real efectiva. Mostrar la fuente y el instante en la preparación, permitir el ajuste manual y ejecutar con ese valor validado. Cubrir energía almacenada BESS y volumen inicial de embalses en los contratos ya soportados.

## Acceptance criteria

- [x] El usuario puede vincular una medición real compatible al estado inicial de un activo mediante identidad, magnitud, unidad y convención temporal explícitas.
- [x] La preparación muestra el valor efectivo correspondiente al inicio del horizonte y distingue original de ajuste manual.
- [x] Un ajuste manual válido para ese inicio prevalece y queda registrado en la capa manual de esa variante; no se escribe sobre la medición original.
- [x] Sin real o ajuste manual válido para el inicio, el control de ejecución y la API indican el activo y estado faltante y no crean una corrida aparentemente ejecutable.
- [x] No se infiere el estado a partir de proyecciones, resultados óptimos previos, cero, una lectura antigua ni un promedio de estados. La convención inicio/fin se valida explícitamente.
- [x] Los parámetros iniciales heredados se presentan como tales; no se etiquetan como mediciones ni se convierten en ajustes de duración ilimitada. El usuario puede introducir el valor manual para el inicio requerido.
- [x] Se validan límites físicos y unidades de BESS e hidro. Cota y volumen no se intercambian sin una conversión explícita admitida por el modelo.
- [x] La misma preparación de estado sirve en producción y análisis, y queda disponible para los disparos programados; cambiar de horizonte obliga a resolver el nuevo inicio.
- [x] El documento ejecutable y su snapshot contienen exactamente el estado mostrado, su fecha y procedencia; posteriores correcciones de la medición no lo alteran.
- [x] Pruebas con BESS y embalses demuestran lectura real, prioridad manual, retirada de ajuste, ausencia, límite inválido y cambio de fecha; al menos los recorridos de materialización afectados se verifican con el motor real.

## Blocked by

- [MESA-MOD-002](./MESA-MOD-002-editar-reales-con-capas-original-manual-efectiva.md)

## Demostración de cierre

Preparar una corrida con un volumen real, corregirlo en la tabla y ejecutar con el corregido; cambiar el inicio a una fecha sin dato y comprobar el bloqueo y su recuperación mediante un ajuste explícito.

Implementado mediante ciclos TDD sobre S1/S2. La demostración hidráulica vincula
10 hm³, corrige a 9 hm³ y ejecuta con Julia desde el navegador. El recorrido
eléctrico muestra ausencia al cambiar el inicio y la recupera con cero explícito.

[Evidencia, pruebas, capturas y límites](../evidencia/MESA-MOD-004.md).
[Guía de uso](../guia_uso.md#estado-inicial-de-cada-corrida) y
[tracker actualizado](../tracker.md). PostgreSQL no se verificó por entorno
no disponible; se reutiliza el esquema existente y se probaron los contratos
semánticos aditivos en SQLite.
