# Instalar la base de datos del proyecto

Cómo se construye la base de datos completa del proyecto, desde cero o sobre la de Supabase, y cómo
añadir una migración nueva sin romper esa ruta. Es la fuente única del esquema (decisión D2 de la
historia «Organización y reducción de redundancias de la base de datos»).

Estado del 2026-12-02, comprobado comparando una instalación desde cero con la exportación de
metadatos de Supabase del 2026-11-30 (columnas, restricciones, índices, triggers, funciones, políticas
y RLS) y con consultas de solo lectura del 1 y el 2 de diciembre. Ninguna prueba se ejecutó contra
Supabase.

## Dónde están las migraciones

| Carpeta | Qué contiene |
|---|---|
| `packages/db/supabase/migrations/` | Las migraciones con versión de fecha y hora (`AAAAMMDDhhmmss_nombre.sql`). Es la carpeta de la CLI de Supabase (`packages/db/supabase/config.toml`) |
| `supabase/migrations/` | Las migraciones numeradas `0001` a `0014`. La CLI no la usa: se aplican a mano. La `0001` a la `0003` son historia: la `0004` reconstruye sobre el esquema real y no puede aplicarse después de ellas. La `0010` se repite a propósito (ver `modulo-personal.md`) |
| `packages/db/supabase/respaldos/` | La reversa de cada migración (`*.revertir.sql`) |
| `packages/db/supabase/consultas/` | Consultas de solo lectura para ejecutar en Supabase antes de aplicar una migración (vista previa de lo que cambiará) |
| `packages/db/supabase/historico/` | Archivos que ya no se ejecutan, como `esquema.sql`, un borrador del esquema inicial que no compila |

## Base nueva (desde cero)

1. Lo que trae un proyecto de Supabase: el esquema `auth`, los roles `anon`, `authenticated` y
   `service_role`, y la extensión `pg_cron`.
2. Las migraciones siguientes, en este orden, que es el orden en que se crearon:

   | # | Archivo |
   |---:|---|
   | 1 | `packages/db/supabase/migrations/20260925150600_esquema.sql` |
   | 2 | `packages/db/supabase/migrations/20260926140400_rls_policies.sql` |
   | 3 | `packages/db/supabase/migrations/20260930140400_updated_at_triggers.sql` |
   | 4 | `supabase/migrations/0004_adaptar_esquema_real.sql` |
   | 5 | `supabase/migrations/0005_columnas_adicionales.sql` |
   | 6 | `supabase/migrations/0006_historial_nombre.sql` |
   | 7 | `supabase/migrations/0007_fix_trigger_total_quote.sql` |
   | 8 | `supabase/migrations/0008_perfiles_ciudades_pqrs.sql` |
   | 9 | `supabase/migrations/0009_recrear_empleados_3_categorias.sql` |
   | 10 | `supabase/migrations/0010_disponibilidad_personal_whatsapp.sql` |
   | 11 | `supabase/migrations/0010_trigger_price_variants.sql` |
   | 12 | `packages/db/supabase/migrations/20261101120000_datos_del_cliente_en_cotizacion.sql` |
   | 13 | `supabase/migrations/0011_asignacion_personal.sql` |
   | 14 | `packages/db/supabase/migrations/20261107120000_elementos_adicionales_en_cotizacion.sql` |
   | 15 | `supabase/migrations/0012_etapas_personal.sql` |
   | 16 | `packages/db/supabase/migrations/20261130110000_horarios_por_actividad_en_eventos.sql` |
   | 17 | `packages/db/supabase/migrations/20261130120000_rls_en_config.sql` |
   | 18 | `supabase/migrations/0013_proteger_asignaciones_personal.sql` |
   | 19 | `supabase/migrations/0014_permisos_personal.sql` |
   | 20 | `packages/db/supabase/migrations/20261201120000_columnas_para_datos_cifrados.sql` |
   | 21 | `packages/db/supabase/migrations/20261201130000_sin_acceso_publico_a_tablas.sql` |
   | 22 | `packages/db/supabase/migrations/20261202120000_reconciliar_esquema_con_supabase.sql` |
   | 23 | `packages/db/supabase/migrations/20261202130000_limpieza_fase1.sql` |
   | 24 | `packages/db/supabase/migrations/20261203120000_logistica_solo_en_quote.sql` |
   | 25 | `packages/db/supabase/migrations/20261203160000_precio_guardado_por_linea.sql` |

3. **No se ejecutan** las tres migraciones de datos de octubre:
   `20261012120000_variantes_sin_cantidades_price_variants.sql`, `20261012130000_cargar_price_variants.sql`
   y `20261012140000_unidad_con_cantidad_en_price_variants.sql`. Trabajan con identificadores del
   catálogo de producción (las variantes 203, 205…) y se detienen si no los encuentran, así que solo
   sirven en la base de Supabase, donde ya están aplicadas. Sus cambios de estructura los recoge la
   reconciliación (paso 22).
4. El catálogo inicial (inventario, variantes, precios, sedes y transporte) se carga con
   `npm run seed:catalogo --workspace apps/server`, que escribe los precios en `"PriceVariants"`.
   No usar `packages/db/supabase/catalogo_inventario.sql`: está desactualizado e inserta en
   `inventory_variants.price_variants`, una columna que ya no existe.

El resultado es igual a la base de Supabase: columnas, restricciones, índices, triggers, funciones,
políticas y RLS.

`apps/server/test/instalacion-proyecto.test.ts` ejecuta exactamente esta ruta con los archivos reales,
sobre PGlite. La lista está en `apps/server/test/helpers/instalacionProyecto.ts`. Como PGlite no tiene
`pg_cron`, la prueba lo simula con lo mínimo para que `cron.schedule` funcione.

Todas las pruebas del servidor usan esta misma ruta: no hay esquemas escritos a mano. Las que prueban
una migración concreta parten de `rutaProyectoAntesDe(migración)`, que reproduce la base de Supabase
justo antes de ella, con los cambios que ya se habían hecho desde el panel.

## Base actual de Supabase

- Tiene aplicadas todas las migraciones de la lista hasta la 21, de la 23 a la 25 y las tres migraciones de datos
  de octubre. La 22 no hace falta allí (ver el punto siguiente).
- La reconciliación (paso 22) **no cambia nada en Supabase**: cada paso comprueba antes si hace falta.
  Lo prueba `instalacion-proyecto.test.ts` sobre una simulación de la base de Supabase. Aplicarla allí
  solo serviría para dejarla registrada, y requiere autorización (CLAUDE.md).
- Su reversa (`respaldos/20261202120000_reconciliar_esquema_con_supabase.revertir.sql`) es solo para
  una base nueva: en Supabase borraría `"PriceVariants"` y `quote.address`. Para impedirlo, se detiene
  sin cambiar nada si encuentra precios o direcciones.
- **La Fase 1 (paso 23) se aplicó el 2026-12-02** y sus tres verificaciones dieron lo esperado: ya no
  existen las 10 tablas sin uso ni la vista `events_dispatch`, están las 4 restricciones nuevas y
  `profiles` ya no tiene `key`, `bank_account` ni `"CC"`. Antes se exportaron a CSV `components` e
  `inventory_components`, fuera del repositorio. Su reversa, solo si hiciera falta, es
  `respaldos/20261202130000_limpieza_fase1.revertir.sql`, más esos CSV.
- **La Fase 2 (paso 24) se aplicó el 2026-12-03** y sus cuatro verificaciones dieron lo esperado:
  `events` ya no tiene las 9 columnas de logística, que viven solo en `quote`; las dos funciones leen
  `quote.date`; la tarea `day_verification` sigue igual y ningún evento quedó sin fecha. Antes se
  ejecutó `consultas/20261203120000_logistica_solo_en_quote.vista_previa.sql`, se exportaron `events`
  y `quote` a CSV, fuera del repositorio, y se comprobó que nada más en la base usaba esas columnas.
  El servidor anterior a esta fase lee esas columnas y no funciona con esta base. Su reversa es
  `respaldos/20261203120000_logistica_solo_en_quote.revertir.sql`, más esos CSV. Después de aplicarla, la
  reconciliación (paso 22) ya no se puede volver a ejecutar: busca `events.date`, que ya no existe; se
  detiene con un error sin cambiar nada.
- **La Fase 3 (paso 25) se aplicó el 2026-12-03** y sus cinco verificaciones dieron lo esperado: las 4
  columnas nuevas, ninguna cotización descuadrada, 8 con ajuste (las mismas de la vista previa), los 4
  triggers y las 2 claves en `RESTRICT`. Cada cotización guarda lo que cobra por cada parte
  (`quote_items.precio`, `quote.transporte_precio`, `quote.ajuste_total`) y la base mantiene el total
  como su suma; no cambió ningún total. Antes se ejecutó
  `consultas/20261203160000_precio_guardado_por_linea.vista_previa.sql` y se guardó el texto de las dos
  funciones que reescribe, idéntico al de la reversa. El servidor anterior a esta fase cuenta dos veces
  un cambio de transporte y deja descuadrado el total de «Nuevo evento». Su reversa es
  `respaldos/20261203160000_precio_guardado_por_linea.revertir.sql`.
- **Historial de la CLI:** Supabase solo tiene registradas las 6 primeras migraciones de
  `packages/db/supabase/migrations`, de la `20260925150600` a la `20261012140000`. Las demás se
  aplicaron a mano. **No usar `supabase db push`** contra Supabase sin reparar antes ese historial:
  volvería a ejecutar las no registradas, y la `20261101120000` volvería a copiar datos.

## Migración nueva

1. Créala en `packages/db/supabase/migrations/` con una versión de fecha y hora que no exista.
   Antes de unir ramas, comprueba que no haya versiones repetidas:
   `ls packages/db/supabase/migrations | sed 's/_.*//' | sort | uniq -d` no debe mostrar nada.
2. Hazla idempotente (`IF NOT EXISTS`, comprobaciones previas) y guarda su reversa en
   `packages/db/supabase/respaldos/`.
3. Añádela al final de la ruta en `apps/server/test/helpers/instalacionProyecto.ts`, y también en
   `instalacionPersonal.ts` si la usa el módulo de personal. Ejecuta `npm run test --workspace apps/server`.
4. Aplícala a mano en el SQL Editor de Supabase, con autorización y avisando al equipo, y actualiza
   este documento.

## Problemas conocidos

- **La CLI no puede instalar desde cero** (`supabase db reset`): no lee `supabase/migrations/` y las
  migraciones de datos de octubre fallan sin el catálogo de producción. La ruta desde cero es la de
  esta guía.
- Los hallazgos pendientes de la base, como la tarea que borra eventos vencidos o el precio que no se
  guarda por línea, están en `docs/base-de-datos/diagnostico-reorganizacion-2026-12-01.md`.
