// Ruta reproducible de instalación del módulo de personal (docs/base-de-datos/modulo-personal.md).
//
// Ejecuta los archivos REALES de las migraciones, en el orden documentado, sobre un Postgres
// embebido (PGlite). Así las pruebas no dependen de tablas escritas a mano que podrían ocultar una
// incompatibilidad entre migraciones. Solo para pruebas: nunca se ejecuta contra Supabase.

import fs from 'node:fs';
import path from 'node:path';
import type { PGlite } from '@electric-sql/pglite';

const RAIZ_REPO = path.resolve(__dirname, '..', '..', '..', '..');

export interface Paso {
    nombre: string;
    sql: string;
}

/** Un archivo de migración del repositorio (ruta relativa a la raíz) como paso de la instalación. */
export function migracion(archivo: string): Paso {
    return { nombre: path.basename(archivo), sql: fs.readFileSync(path.join(RAIZ_REPO, archivo), 'utf8') };
}

/** Lo que Supabase ya trae y las migraciones dan por hecho: el esquema auth, auth.uid() y los roles de la API. */
export const SUPABASE: Paso = {
    nombre: 'lo que trae Supabase (auth y roles de la API)',
    sql: `
        create schema if not exists auth;
        create table auth.users (
            id uuid primary key default gen_random_uuid(),
            email text unique,
            phone text unique,
            raw_app_meta_data jsonb not null default '{}'::jsonb,
            raw_user_meta_data jsonb not null default '{}'::jsonb,
            last_sign_in_at timestamptz
        );
        -- Como en Supabase, el usuario de la sesión sale del JWT; aquí, de un ajuste de la sesión.
        create function auth.uid() returns uuid language sql stable
            as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
        create role anon nologin;
        create role authenticated nologin;
        create role service_role nologin bypassrls;
        grant usage on schema public, auth to anon, authenticated, service_role;
        -- Las tablas nuevas de public nacen con todos los privilegios para los roles de la API.
        alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    `
};

/** Primera versión de la 0010 (3 tablas nuevas), tal como se ejecutó en Supabase el 2026-10-12. */
export const PRIMERA_VERSION_0010: Paso = {
    nombre: '0010 (primera versión)',
    sql: fs.readFileSync(path.join(__dirname, '..', 'fixtures', '0010_version_anterior.sql'), 'utf8')
};

const BASE = [
    'packages/db/supabase/migrations/20260925150600_esquema.sql',
    'packages/db/supabase/migrations/20260926140400_rls_policies.sql'
];

const MODULO = [
    'supabase/migrations/0004_adaptar_esquema_real.sql',
    'supabase/migrations/0005_columnas_adicionales.sql',
    'supabase/migrations/0006_historial_nombre.sql',
    'supabase/migrations/0007_fix_trigger_total_quote.sql',
    'supabase/migrations/0008_perfiles_ciudades_pqrs.sql',
    'supabase/migrations/0009_recrear_empleados_3_categorias.sql',
    'supabase/migrations/0010_disponibilidad_personal_whatsapp.sql',
    'supabase/migrations/0010_trigger_price_variants.sql',
    'supabase/migrations/0011_asignacion_personal.sql',
    'supabase/migrations/0012_etapas_personal.sql',
    'supabase/migrations/0013_proteger_asignaciones_personal.sql',
    'supabase/migrations/0014_permisos_personal.sql',
    'packages/db/supabase/migrations/20261130110000_horarios_por_actividad_en_eventos.sql'
];

/** La ruta documentada para instalar el módulo desde cero. */
export function rutaDesdeCero(): Paso[] {
    return [SUPABASE, ...BASE.map(migracion), ...MODULO.map(migracion)];
}

/**
 * Una base como la de Supabase hoy (exportación del 2026-11-30): la ruta hasta la 20261130, SIN la
 * 0013 ni la 0014, con su historia (la 0010 se aplicó primero en su primera versión y luego en la
 * actual; empleados se eliminó y la 0009 la recreó) y las diferencias medidas en la exportación.
 */
export function rutaSupabaseActual(): Paso[] {
    let ruta = rutaDesdeCero();
    ruta = cambiarPaso(ruta, '0013_proteger_asignaciones_personal.sql', []);
    ruta = cambiarPaso(ruta, '0014_permisos_personal.sql', []);
    ruta = cambiarPaso(ruta, '0009_recrear_empleados_3_categorias.sql', [
        { nombre: 'historia: empleados eliminada por un proceso externo (ver la 0009)', sql: 'drop table public.empleados;' },
        migracion('supabase/migrations/0009_recrear_empleados_3_categorias.sql')
    ]);
    ruta = cambiarPaso(ruta, '0010_disponibilidad_personal_whatsapp.sql', [
        PRIMERA_VERSION_0010,
        migracion('supabase/migrations/0010_disponibilidad_personal_whatsapp.sql')
    ]);
    ruta = cambiarPaso(ruta, '0008_perfiles_ciudades_pqrs.sql', [
        migracion('supabase/migrations/0008_perfiles_ciudades_pqrs.sql'),
        {
            nombre: 'diferencias medidas en Supabase (columnas que ninguna migración crea u opcionales)',
            sql: `alter table public.profiles
                      alter column nombre drop not null,
                      alter column correo drop not null,
                      add column key text unique,
                      add column bank_account text unique,
                      add column "CC" double precision unique;
                  alter table public.events alter column date drop not null, alter column hour drop not null;
                  alter table public.quote add column hour time;`
        }
    ]);
    return ruta;
}

/** Sustituye el paso `nombre` por `nuevos` (una lista vacía lo quita). Falla si el paso no está. */
export function cambiarPaso(ruta: Paso[], nombre: string, nuevos: Paso[]): Paso[] {
    const i = ruta.findIndex((p) => p.nombre === nombre);
    if (i < 0) throw new Error(`La ruta no tiene el paso ${nombre}`);
    return [...ruta.slice(0, i), ...nuevos, ...ruta.slice(i + 1)];
}

/** Ejecuta los pasos en orden; si uno falla, el error dice cuál. */
export async function aplicar(pg: PGlite, pasos: Paso[]): Promise<void> {
    for (const p of pasos) {
        try {
            await pg.exec(p.sql);
        } catch (error) {
            throw Object.assign(new Error(`Falló el paso "${p.nombre}": ${(error as Error).message}`), {
                code: (error as { code?: string }).code,
                paso: p.nombre
            });
        }
    }
}
