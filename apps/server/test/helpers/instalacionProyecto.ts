// Ruta reproducible de instalación de TODA la base del proyecto (docs/base-de-datos/instalacion.md).
//
// Como instalacionPersonal.ts, ejecuta los archivos REALES de las migraciones de las dos carpetas
// (packages/db/supabase/migrations y supabase/migrations), en el orden en que se crearon, sobre un
// Postgres embebido (PGlite). Solo para pruebas: nunca se ejecuta contra Supabase.

import type { PGlite } from '@electric-sql/pglite';
import { migracion, SUPABASE, type Paso } from './instalacionPersonal';

/** pg_cron no existe en PGlite: lo mínimo para que la tarea de 20260930140400 se pueda programar. */
export const PG_CRON: Paso = {
    nombre: 'pg_cron simulado (Supabase lo trae; PGlite no)',
    sql: `
        create schema if not exists cron;
        create table cron.job (jobid bigserial primary key, jobname text unique, schedule text, command text);
        create function cron.schedule(nombre text, horario text, orden text) returns bigint language sql as $$
            insert into cron.job (jobname, schedule, command) values (nombre, horario, orden)
            on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command
            returning jobid $$;
    `
};

/** El paso sin la línea que instala pg_cron (en las pruebas la reemplaza PG_CRON). */
function sinExtensionPgCron(paso: Paso): Paso {
    return { ...paso, sql: paso.sql.replace(/CREATE EXTENSION IF NOT EXISTS pg_cron;/i, '-- pg_cron: ver PG_CRON') };
}

/**
 * Migraciones de datos que solo sirven en la base de producción: trabajan con identificadores del
 * catálogo real (variantes 203, 205…) y se detienen si no los encuentran. En una base nueva no se
 * ejecutan; sus cambios de estructura los recoge la reconciliación.
 */
export const SOLO_PRODUCCION = [
    'packages/db/supabase/migrations/20261012120000_variantes_sin_cantidades_price_variants.sql',
    'packages/db/supabase/migrations/20261012130000_cargar_price_variants.sql',
    'packages/db/supabase/migrations/20261012140000_unidad_con_cantidad_en_price_variants.sql'
];

/** Las migraciones de la ruta, en el orden en que se crearon (la reconciliación va aparte, al final). */
const RUTA = [
    'packages/db/supabase/migrations/20260925150600_esquema.sql',
    'packages/db/supabase/migrations/20260926140400_rls_policies.sql',
    'packages/db/supabase/migrations/20260930140400_updated_at_triggers.sql',
    'supabase/migrations/0004_adaptar_esquema_real.sql',
    'supabase/migrations/0005_columnas_adicionales.sql',
    'supabase/migrations/0006_historial_nombre.sql',
    'supabase/migrations/0007_fix_trigger_total_quote.sql',
    'supabase/migrations/0008_perfiles_ciudades_pqrs.sql',
    'supabase/migrations/0009_recrear_empleados_3_categorias.sql',
    'supabase/migrations/0010_disponibilidad_personal_whatsapp.sql',
    'supabase/migrations/0010_trigger_price_variants.sql',
    'packages/db/supabase/migrations/20261101120000_datos_del_cliente_en_cotizacion.sql',
    'supabase/migrations/0011_asignacion_personal.sql',
    'packages/db/supabase/migrations/20261107120000_elementos_adicionales_en_cotizacion.sql',
    'supabase/migrations/0012_etapas_personal.sql',
    'packages/db/supabase/migrations/20261130110000_horarios_por_actividad_en_eventos.sql',
    'packages/db/supabase/migrations/20261130120000_rls_en_config.sql',
    'supabase/migrations/0013_proteger_asignaciones_personal.sql',
    'supabase/migrations/0014_permisos_personal.sql',
    'packages/db/supabase/migrations/20261201120000_columnas_para_datos_cifrados.sql',
    'packages/db/supabase/migrations/20261201130000_sin_acceso_publico_a_tablas.sql'
];

export const RECONCILIACION = 'packages/db/supabase/migrations/20261202120000_reconciliar_esquema_con_supabase.sql';
export const REVERSA_RECONCILIACION = 'packages/db/supabase/respaldos/20261202120000_reconciliar_esquema_con_supabase.revertir.sql';
export const FASE_1 = 'packages/db/supabase/migrations/20261202130000_limpieza_fase1.sql';
export const REVERSA_FASE_1 = 'packages/db/supabase/respaldos/20261202130000_limpieza_fase1.revertir.sql';
export const FASE_2 = 'packages/db/supabase/migrations/20261203120000_logistica_solo_en_quote.sql';
export const REVERSA_FASE_2 = 'packages/db/supabase/respaldos/20261203120000_logistica_solo_en_quote.revertir.sql';
/** Consulta de solo lectura que cuenta lo que copiaría la Fase 2 (para ejecutarla antes en Supabase). */
export const VISTA_PREVIA_FASE_2 = 'packages/db/supabase/consultas/20261203120000_logistica_solo_en_quote.vista_previa.sql';
export const FASE_3 = 'packages/db/supabase/migrations/20261203160000_precio_guardado_por_linea.sql';
export const REVERSA_FASE_3 = 'packages/db/supabase/respaldos/20261203160000_precio_guardado_por_linea.revertir.sql';
/** Consulta de solo lectura que cuenta cómo quedarían las cotizaciones con la Fase 3. */
export const VISTA_PREVIA_FASE_3 = 'packages/db/supabase/consultas/20261203160000_precio_guardado_por_linea.vista_previa.sql';

/** La ruta documentada para instalar la base del proyecto desde cero. */
export function rutaProyectoDesdeCero(): Paso[] {
    return [SUPABASE, PG_CRON, ...RUTA.map((f) => sinExtensionPgCron(migracion(f))), migracion(RECONCILIACION), migracion(FASE_1),
        migracion(FASE_2), migracion(FASE_3)];
}

/** La ruta desde cero hasta la migración `archivo` incluida (su nombre, sin carpeta). */
export function rutaProyectoHasta(archivo: string): Paso[] {
    const ruta = rutaProyectoDesdeCero();
    const i = ruta.findIndex((p) => p.nombre === archivo);
    if (i < 0) throw new Error(`La ruta no tiene la migración ${archivo}`);
    return ruta.slice(0, i + 1);
}

/**
 * Lo que Supabase ya tenía antes de la 0013, hecho desde el panel, y que en una base nueva hace la
 * 0013 (docs/base-de-datos/modulo-personal.md): quote.hour, correo opcional y los 3 tipos de contrato.
 */
const ANTES_DE_LA_0013: Paso = {
    nombre: 'cambios del panel que en una base nueva hace la 0013',
    sql: `
        alter table public.quote add column if not exists hour time;
        alter table public.profiles alter column correo drop not null;
        alter table public.empleados drop constraint if exists empleados_tipo_contrato_check;
        alter table public.empleados add constraint empleados_tipo_contrato_check
            check (tipo_contrato in ('con_contrato', 'freelance_fijo', 'freelance_no_fijo'));
    `
};

/**
 * Una base como la de Supabase justo antes de la migración `archivo` (su nombre, sin carpeta), para
 * probar esa migración tal como la encontró la base real: las migraciones anteriores más los cambios
 * que ya se habían hecho desde el panel. Sirve desde la 0009 en adelante (los cambios del panel tocan
 * columnas que crea la 0008).
 */
export function rutaProyectoAntesDe(archivo: string): Paso[] {
    const ruta = [SUPABASE, PG_CRON, ...RUTA.map((f) => sinExtensionPgCron(migracion(f)))];
    const i = ruta.findIndex((p) => p.nombre === archivo);
    if (i < 0) throw new Error(`La ruta no tiene la migración ${archivo}`);
    return [...ruta.slice(0, i), CAMBIOS_DESDE_EL_PANEL, ANTES_DE_LA_0013];
}

/**
 * Lo que se hizo en Supabase desde el panel y ninguna migración recoge. Medido en la exportación de
 * metadatos del 2026-11-30 y en las consultas del 1 y el 2 de diciembre.
 */
export const CAMBIOS_DESDE_EL_PANEL: Paso = {
    nombre: 'cambios hechos en Supabase desde el panel',
    sql: `
        create table public."PriceVariants" (
            id         bigint generated by default as identity primary key,
            id_variant bigint not null references public.inventory_variants (id) on update cascade on delete cascade,
            quantity   bigint not null,
            price      numeric not null,
            updated_at timestamptz not null default now()
        );
        alter table public."PriceVariants" enable row level security;
        alter table public.quote add column address text;
        alter table public.events alter column date drop not null, alter column hour drop not null;
        alter table public.profiles
            alter column nombre drop not null,
            add column key text unique,
            add column bank_account text unique,
            add column "CC" double precision unique;
        alter table public.inventory_variants drop column price;
        alter table public.events
            drop constraint events_client_id_fkey,
            add constraint events_client_id_fkey foreign key (client_id) references public.users (id),
            drop constraint events_venue_id_fkey,
            add constraint events_venue_id_fkey foreign key (venue_id) references public.venue (id),
            drop constraint events_transportation_id_fkey,
            add constraint events_transportation_id_fkey foreign key (transportation_id) references public.transportation (id);
    `
};

/**
 * Una base como la de Supabase antes de la Fase 1 (hasta el 2026-12-02): la misma ruta, sin la
 * reconciliación, con los cambios del panel. Sirve para probar la Fase 1 tal como la encontró.
 */
export function rutaProyectoSupabaseAntesDeLaFase1(): Paso[] {
    return [SUPABASE, PG_CRON, ...RUTA.map((f) => sinExtensionPgCron(migracion(f))), CAMBIOS_DESDE_EL_PANEL];
}

/**
 * Una base como la de Supabase antes de la Fase 2 (hasta el 2026-12-03): con la Fase 1 ya aplicada.
 * Sirve para probar la Fase 2 tal como la encontró.
 */
export function rutaProyectoSupabaseAntesDeLaFase2(): Paso[] {
    return [...rutaProyectoSupabaseAntesDeLaFase1(), migracion(FASE_1)];
}

/**
 * Una base como la de Supabase antes de la Fase 3 (hasta el 2026-12-03): con las Fases 1 y 2 ya
 * aplicadas. Sirve para probar la Fase 3 tal como la encontró.
 */
export function rutaProyectoSupabaseAntesDeLaFase3(): Paso[] {
    return [...rutaProyectoSupabaseAntesDeLaFase2(), migracion(FASE_2)];
}

/**
 * Una base como la de Supabase hoy: la Fase 1 se aplicó el 2026-12-02, y las Fases 2 y 3 el
 * 2026-12-03 (las tres verificadas con las consultas del final de cada migración).
 */
export function rutaProyectoSupabaseActual(): Paso[] {
    return [...rutaProyectoSupabaseAntesDeLaFase3(), migracion(FASE_3)];
}

/** Todo lo que define el esquema public, en un formato que se puede comparar entre dos bases. */
export async function esquemaDe(pg: PGlite): Promise<Record<string, string[]>> {
    // El mismo orden que sort() sin comparador (por unidades de código): solo tiene que ser igual en las dos bases.
    const filas = async (sql: string) =>
        (await pg.query<Record<string, unknown>>(sql)).rows.map((f) => Object.values(f).map((v) => String(v).replace(/\s+/g, ' ')).join(' | '))
            .sort((a, b) => (a < b ? -1 : Number(a > b)));
    return {
        columnas: await filas(`
            select table_name, column_name, data_type, is_nullable, coalesce(column_default, ''), is_identity
            from information_schema.columns where table_schema = 'public'`),
        restricciones: await filas(`
            select c.relname, con.conname, pg_get_constraintdef(con.oid)
            from pg_constraint con join pg_class c on c.oid = con.conrelid join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'public' and con.contype in ('p', 'f', 'u', 'c', 'x')`),
        indices: await filas(`select tablename, indexname, indexdef from pg_indexes where schemaname = 'public'`),
        triggers: await filas(`
            select event_object_table, trigger_name, event_manipulation, action_timing, action_statement
            from information_schema.triggers where trigger_schema = 'public'`),
        funciones: await filas(`
            select p.proname, pg_get_functiondef(p.oid) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.prokind = 'f'`),
        politicas: await filas(`select tablename, policyname, cmd, roles::text, coalesce(qual, ''), coalesce(with_check, '') from pg_policies where schemaname = 'public'`),
        rls: await filas(`
            select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'public' and c.relkind = 'r'`)
    };
}
