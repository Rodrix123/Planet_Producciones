# Base de datos del módulo de personal

Cómo se instala y se actualiza la parte de la base que usa la asignación de personal a eventos
(historia de usuario 2), qué protege y qué problemas conocidos quedan fuera de este módulo.

Estado medido el 2026-12-01 a partir de una exportación de metadatos de Supabase y de conteos
agregados de solo lectura. Ninguna prueba se ejecutó contra Supabase. Ese mismo día se aplicaron
en Supabase la 0013 y la 0014, y sus consultas de verificación dieron lo esperado.

## Migraciones del módulo

Las migraciones del módulo viven en `supabase/migrations/`. Se aplican a mano en el SQL Editor de
Supabase; ninguna herramienta lleva su historial.

| Archivo | Qué hace |
|---|---|
| `0008_perfiles_ciudades_pqrs.sql` | `profiles.nombre` y `profiles.correo`, `venue.city`, lugar escrito a mano |
| `0009_recrear_empleados_3_categorias.sql` | La nómina (`empleados`) con 3 tipos de contrato |
| `0010_disponibilidad_personal_whatsapp.sql` | `convocatorias`, `mensajes_whatsapp_entrantes` y 7 columnas en `event_staff` (convocatoria y respuesta). Es la versión del commit `b2ce345`, la que está en Supabase |
| `0011_asignacion_personal.sql` | Rol `trabajador` y `events.hora_fin` |
| `0012_etapas_personal.sql` | `event_staff.etapas` (carga, organización, desmonte) |
| `0013_proteger_asignaciones_personal.sql` | Borrar una convocatoria ya no borra asignaciones (`RESTRICT`); correo opcional; 3 tipos de contrato también en bases nuevas; `quote.hour` |
| `0014_permisos_personal.sql` | Permisos mínimos de `event_staff`, `convocatorias` y `mensajes_whatsapp_entrantes` |

El módulo también usa `packages/db/supabase/migrations/20261130110000_horarios_por_actividad_en_eventos.sql`
(horario de cada actividad). Antes se llamaba `20261130120000`; cambió de versión el 2026-12-02 porque
coincidía con `20261130120000_rls_en_config.sql`. Es la misma migración, ya aplicada.

La integración con WhatsApp, Meta y n8n está aplazada. Su modelo de datos (0010) se conserva porque
la asignación lo usa, pero no hay rutas ni servicios de WhatsApp.

Los dos archivos con prefijo `0010` no dependen entre sí: el otro es el precio de las cotizaciones.
No se renombran porque ya están aplicados.

## Orden de instalación

### Base nueva (desde cero)

1. Lo que trae un proyecto de Supabase: esquema `auth` y roles `anon`, `authenticated` y `service_role`.
2. `packages/db/supabase/migrations/20260925150600_esquema.sql` y `20260926140400_rls_policies.sql`.
3. Todas las de `supabase/migrations/` desde la `0004`, en orden de nombre, hasta la `0014`.
4. `packages/db/supabase/migrations/20261130110000_horarios_por_actividad_en_eventos.sql`.

`apps/server/test/instalacion-personal.test.ts` ejecuta exactamente esta ruta con los archivos
reales; la lista está en `apps/server/test/helpers/instalacionPersonal.ts`. Esto instala **el
módulo de personal**, no el proyecto completo. Para toda la base, ver `instalacion.md`.

### Base actual de Supabase

Tiene aplicadas todas las del módulo: de la 0004 a la 0014 y la 20261130110000 (aplicada cuando se
llamaba 20261130120000). No falta ninguna.

La 0013 y la 0014 se aplicaron el 2026-12-01, en este orden:

1. Avisar al equipo: la base es compartida.
2. Pegar completa la `0013_proteger_asignaciones_personal.sql` en el SQL Editor y ejecutarla.
3. Ejecutar las consultas de VERIFICACIÓN del final del archivo.
4. Repetir los pasos 2 y 3 con la `0014_permisos_personal.sql`.

La verificación dio lo esperado:

- la clave de `event_staff.convocatoria_id` quedó en `RESTRICT`;
- `profiles.correo` es opcional y `quote.hour` existe;
- en `event_staff` solo quedan las políticas de administrador y desarrollador;
- `anon` no tiene permisos en las tablas del módulo, y nadie de la API tiene `TRUNCATE`,
  `REFERENCES` ni `TRIGGER`;
- las 20 asignaciones siguen intactas.

En Supabase la 0013 solo cambió la clave de `event_staff.convocatoria_id`: el correo ya era
opcional, `empleados` ya tenía los 3 tipos y `quote.hour` ya existía. No había convocatorias, así
que ninguna fila quedó afectada.

Volver a ejecutar las dos no cambia nada.

Si alguien vuelve a ejecutar `20260926140400_rls_policies.sql`, recrea las políticas que quita la
0014: hay que volver a aplicar la 0014.

### Base con la primera versión de la 0010

La primera versión creaba `convocatoria_destinatarios` y `empleados.es_logistica`. Al aplicar la
0010 actual:

- si esas tablas están vacías, las reemplaza;
- si tienen datos, se detiene sin cambiar nada. Hay que revisarlos a mano antes de seguir.

Con la primera versión, la 0011 no se puede aplicar.

### Esquema parcial o desconocido

La 0013 y la 0014 comprueban primero lo que esperan encontrar: tablas, columnas, que la clave
foránea sea exactamente la de la 0010 y que haya RLS activo. Si algo no coincide, se detienen con un
error y no cambian nada (cada una es un solo bloque).

La única excepción es `empleados`. Si su restricción es la antigua y hay empleados con
`sin_contrato`, la 0013 la deja como está, avisa y aplica lo demás. Hay que decidir a qué tipo pasan
esos empleados y volver a ejecutarla.

## `quote.hour`

El módulo lee `quote.hour`: es la hora de inicio cuando el evento no tiene la suya. En Supabase se
agregó a mano y ninguna migración la creaba. Desde el 2026-12-01 la crea la 0013 si falta, con
autorización. Si existe con un tipo distinto de `time`, la 0013 se detiene sin cambiar nada.

## Qué protege la base

- **Borrar una convocatoria con personal falla** con el código `23001` (`restrict_violation`). Las
  convocatorias se cancelan (`estado = 'CANCELADA'`), no se borran; así lo hacía también el flujo de
  WhatsApp. Borrar un evento con convocatorias ya estaba impedido.
- **El personal de eventos tiene cuenta solo con su celular.** `profiles.correo` es opcional; las
  cuentas del panel siguen necesitando correo para iniciar sesión en Supabase Auth.
- **Solo la administradora asigna**, también en la base. La API lo exige con
  `requireRole('administrador')`. Por la API pública de Supabase, en las tablas del módulo solo
  quedan las políticas de administrador y desarrollador. `anon` no tiene permisos, y nadie de la API
  tiene `TRUNCATE`, `REFERENCES` ni `TRIGGER`. El servidor no depende de RLS: entra como `postgres`
  o `service_role`.

## Decisiones tomadas el 2026-12-01

- **Convocatorias PENDIENTE o RECHAZADO:** siguen impidiendo asignar a mano a esa persona en ese
  evento, por la clave `(event_id, profile_id)`. No se cambia esta regla. En Supabase no hay
  ninguna (las 20 filas de `event_staff` son manuales).
- **`mensajes_whatsapp_entrantes.convocatoria_id`** sigue con `ON DELETE SET NULL`. Borrar una
  convocatoria sin personal conserva los mensajes, sin enlace. Hoy no hay mensajes.
- **`event_staff.profile_id`** sigue con `ON DELETE CASCADE`. Borrar una cuenta en
  "Cuentas de acceso" borra sus asignaciones. Pasarla a `RESTRICT` cambiaría ese menú y requiere
  otra decisión.

## Problemas conocidos fuera de este módulo (no corregidos)

- **`event_quote_verification()`** (desde la Fase 2 de la base lee la fecha de la cotización, con la
  misma regla) borra los eventos pasados sin confirmar o sin pagar del todo y,
  por la cascada, también su personal asignado, incluso confirmado. Si alguno de esos eventos tiene
  convocatorias, falla entera. El 2026-12-01 ningún evento con personal cumplía la condición.
- **Permisos globales:** resuelto. `20261201130000_sin_acceso_publico_a_tablas.sql`, aplicada en
  Supabase (comprobado el 2026-12-02), quitó todos los permisos de `anon` y `authenticated` sobre las
  tablas, también para las tablas futuras.
- **`is_staff()`** vale para cualquier cuenta con perfil, incluido `trabajador`. La usan 36
  políticas en 19 tablas: catálogo, despachos, stock, pagos y otras. Ejemplo:
  `unavailability_users_staff_select` deja a cualquier cuenta leer los días no disponibles de todos.
  Desde la `20261201130000` estas políticas ya no dan acceso por la API, porque esos roles no tienen
  permisos; quedan como segunda barrera.
- **Precios de las cotizaciones:**
  - `set_updated_at_event_quote()` usa `NEW.event_id`, que `quote_items` no tiene.
  - `update_total_quote()` suma el valor nuevo en un `UPDATE` sin restar el anterior.
  - `PriceVariants` la crea, en una base nueva, la reconciliación `20261202120000` (ver `instalacion.md`).
- **Diferencias entre las migraciones y la base de Supabase:** resueltas por la reconciliación
  `20261202120000`, salvo `profiles.key`, `bank_account` y `CC`, que solo existen en Supabase y la
  historia propone retirar (decisión D8). La 0004 sigue sin poder aplicarse después de la 0001-0003,
  por eso la ruta empieza en la 0004.
- **Historial de Supabase:** solo registra 6 migraciones de `packages/db`. La 20261101, la 20261107
  y la 20261130 están aplicadas pero sin registrar. **No usar `supabase db push`** sin decidir antes
  cómo reparar ese historial: volvería a ejecutarlas, y la 20261101 volvería a copiar datos.

Desde el 2026-12-02 el proyecto completo también se puede instalar desde cero: ver `instalacion.md`.

## Pruebas

- `apps/server/test/instalacion-personal.test.ts` cubre:
  - la instalación desde cero;
  - la actualización de la base de Supabase tal como estaba antes de la 0013 y la 0014,
    reproducida y comparada con la exportación tabla por tabla;
  - la base con la primera versión de la 0010;
  - los esquemas desconocidos;
  - la conservación de los datos;
  - los permisos por rol;
  - los problemas originales sin las correcciones.
- `apps/server/test/asignaciones.test.ts`, bloque "Regresiones sobre una base instalada con la ruta
  documentada", cubre:
  - trabajador sin correo;
  - reintentos tras fallos de Auth y del perfil;
  - solicitudes simultáneas;
  - medianoche y varias etapas;
  - permisos de la API;
  - independencia de WhatsApp.
- `apps/server/test/modelo-convocatorias.test.ts` prueba la 0010: su modelo, la actualización desde
  la primera versión y su idempotencia.

Ejecutar: `npm run test --workspace apps/server`. Usan PGlite en memoria, sin credenciales.
