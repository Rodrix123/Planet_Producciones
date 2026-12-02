// Pruebas de la instalación reproducible de TODA la base del proyecto (docs/base-de-datos/instalacion.md).
//
// Ejecutan los archivos REALES de las migraciones de las dos carpetas (test/helpers/instalacionProyecto.ts)
// sobre un Postgres embebido (PGlite). Comprueban que una base nueva queda igual a la de Supabase
// (reproducida a partir de la exportación del 2026-11-30 y de las consultas del 1 y el 2 de diciembre)
// y que la migración de reconciliación no cambia nada en Supabase. No necesitan internet ni
// credenciales y nunca tocan la base real.
//
// Ejecutar:  npm run test --workspace apps/server

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { aplicar, migracion, type Paso } from './helpers/instalacionPersonal';
import {
    RECONCILIACION,
    REVERSA_RECONCILIACION,
    SOLO_PRODUCCION,
    esquemaDe,
    rutaProyectoDesdeCero,
    rutaProyectoSupabaseActual
} from './helpers/instalacionProyecto';

/** Columnas de profiles que existen en Supabase, vacías y sin uso, y que la historia propone retirar (D8). */
const SOLO_EN_SUPABASE = /profiles \| (key|bank_account|CC|profiles_key_key|profiles_bank_account_key|profiles_CC_key)\b/;

async function base(pasos: Paso[]): Promise<PGlite> {
    const pg = await PGlite.create();
    await aplicar(pg, pasos);
    return pg;
}

async function valor<T = unknown>(pg: PGlite, sql: string): Promise<T> {
    const r = await pg.query<Record<string, T>>(sql);
    assert.equal(r.rows.length, 1, `Se esperaba 1 fila de: ${sql}`);
    return Object.values(r.rows[0])[0];
}

/** El esquema sin lo que solo tiene Supabase a propósito (las tres columnas de profiles). */
function sinLoPropioDeSupabase(esquema: Record<string, string[]>): Record<string, string[]> {
    return Object.fromEntries(Object.entries(esquema).map(([k, filas]) => [k, filas.filter((f) => !SOLO_EN_SUPABASE.test(f))]));
}

describe('Instalación de la base completa del proyecto', () => {
    it('instala desde cero con los archivos reales de las dos carpetas, en el orden en que se crearon', async () => {
        const pg = await base(rutaProyectoDesdeCero());

        assert.equal(await valor(pg, `select count(*)::int from pg_tables where schemaname = 'public'`), 32);
        assert.equal(await valor(pg, `select relrowsecurity from pg_class where oid = 'public."PriceVariants"'::regclass`), true);
        assert.equal(await valor(pg, `select count(*)::int from information_schema.columns
                                      where table_schema = 'public' and table_name = 'quote' and column_name = 'address'`), 1);
        assert.equal(await valor(pg, `select count(*)::int from information_schema.columns
                                      where table_schema = 'public' and table_name = 'inventory_variants' and column_name like 'price%'`), 0);
        assert.equal(await valor(pg, `select is_nullable from information_schema.columns
                                      where table_schema = 'public' and table_name = 'events' and column_name = 'date'`), 'YES');
        // La tarea de borrado de eventos vencidos queda programada, como en Supabase (H4).
        assert.equal(await valor(pg, `select count(*)::int from cron.job where command ilike '%event_quote_verification%'`), 1);
    });

    it('una base nueva queda igual a la de Supabase, salvo las tres columnas sin uso de profiles (D8)', async () => {
        const nueva = await esquemaDe(await base(rutaProyectoDesdeCero()));
        const supabase = await esquemaDe(await base(rutaProyectoSupabaseActual()));

        assert.deepEqual(sinLoPropioDeSupabase(nueva), sinLoPropioDeSupabase(supabase));
        assert.equal(supabase.columnas.filter((f) => SOLO_EN_SUPABASE.test(f)).length, 3);
    });

    it('la reconciliación no cambia nada en una base como la de Supabase', async () => {
        const pg = await base(rutaProyectoSupabaseActual());
        const antes = await esquemaDe(pg);

        await aplicar(pg, [migracion(RECONCILIACION)]);

        assert.deepEqual(await esquemaDe(pg), antes);
    });

    it('la reconciliación se puede ejecutar dos veces', async () => {
        const pg = await base(rutaProyectoDesdeCero());
        const antes = await esquemaDe(pg);

        await aplicar(pg, [migracion(RECONCILIACION)]);

        assert.deepEqual(await esquemaDe(pg), antes);
    });

    it('la reversa deshace la reconciliación en una base nueva', async () => {
        const pg = await base(rutaProyectoDesdeCero());
        const reconciliada = await esquemaDe(pg);

        await aplicar(pg, [migracion(REVERSA_RECONCILIACION)]);
        assert.equal(await valor(pg, `select to_regclass('public."PriceVariants"') is null`), true);
        assert.equal(await valor(pg, `select count(*)::int from information_schema.columns
                                      where table_schema = 'public' and table_name = 'inventory_variants' and column_name = 'price'`), 1);

        await aplicar(pg, [migracion(RECONCILIACION)]);
        assert.deepEqual(await esquemaDe(pg), reconciliada);
    });

    it('la reversa se niega en una base con precios, como la de Supabase, y no cambia nada', async () => {
        const pg = await base(rutaProyectoSupabaseActual());
        await pg.exec(`
            insert into public.inventory (id, name, type) values (1, 'Tarima', 'Tarimas');
            insert into public.inventory_variants (id, inventory_id, simple_description) values (1, 1, '5 x 5');
            insert into public."PriceVariants" (id_variant, quantity, price) values (1, 1, 3800000);`);
        const antes = await esquemaDe(pg);

        await assert.rejects(aplicar(pg, [migracion(REVERSA_RECONCILIACION)]), /solo para una base nueva/);

        assert.deepEqual(await esquemaDe(pg), antes);
        assert.equal(await valor(pg, `select count(*)::int from public."PriceVariants"`), 1);
    });

    it('las migraciones de datos de octubre solo sirven en la base de producción', async () => {
        // Por eso la ruta desde cero no las ejecuta: exigen las variantes del catálogo real.
        const pg = await base(rutaProyectoDesdeCero());

        await assert.rejects(aplicar(pg, [migracion(SOLO_PRODUCCION[0])]), /Se esperaba eliminar 12 variantes/);
    });
});
