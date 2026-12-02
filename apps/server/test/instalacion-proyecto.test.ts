// Pruebas de la instalación reproducible de TODA la base del proyecto (docs/base-de-datos/instalacion.md).
//
// Ejecutan los archivos REALES de las migraciones de las dos carpetas (test/helpers/instalacionProyecto.ts)
// sobre un Postgres embebido (PGlite). Comprueban que una base nueva queda igual a la de Supabase
// (reproducida a partir de la exportación del 2026-11-30 y de las consultas del 1 y el 2 de diciembre),
// que la reconciliación no cambia nada en Supabase y que la Fase 1 de la limpieza solo actúa cuando
// es seguro. No necesitan internet ni credenciales y nunca tocan la base real.
//
// Ejecutar:  npm run test --workspace apps/server

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { aplicar, migracion, type Paso } from './helpers/instalacionPersonal';
import {
    FASE_1,
    RECONCILIACION,
    REVERSA_FASE_1,
    REVERSA_RECONCILIACION,
    SOLO_PRODUCCION,
    esquemaDe,
    rutaProyectoDesdeCero,
    rutaProyectoHasta,
    rutaProyectoSupabaseActual,
    rutaProyectoSupabaseAntesDeLaFase1
} from './helpers/instalacionProyecto';

const HASTA_LA_RECONCILIACION = () => rutaProyectoHasta('20261202120000_reconciliar_esquema_con_supabase.sql');

/** Las 10 tablas y la vista que elimina la Fase 1 (D3). */
const ELIMINADAS = ['components', 'inventory_components', 'unavailability_inventory', 'vehicles', 'package', 'package_items',
    'dispatch', 'dispatch_audit', 'dispatch_items', 'dispatch_stock_items', 'events_dispatch'];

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

const cuantasExisten = (pg: PGlite, nombres: string[]) =>
    valor<number>(pg, `select count(*)::int from information_schema.tables
                       where table_schema = 'public' and table_name in (${nombres.map((n) => `'${n}'`).join(', ')})`);

/** La Fase 1, con la confirmación de que components e inventory_components ya se archivaron en CSV. */
const FASE_1_CONFIRMADA: Paso = {
    nombre: 'Fase 1 con el archivo confirmado',
    sql: `select set_config('planet.componentes_archivados', 'si', false);\n${migracion(FASE_1).sql}`
};

describe('Instalación de la base completa del proyecto', () => {
    it('instala desde cero con los archivos reales de las dos carpetas, en el orden en que se crearon', async () => {
        const pg = await base(rutaProyectoDesdeCero());

        assert.equal(await valor(pg, `select count(*)::int from pg_tables where schemaname = 'public'`), 22);
        assert.equal(await valor(pg, `select relrowsecurity from pg_class where oid = 'public."PriceVariants"'::regclass`), true);
        assert.equal(await valor(pg, `select count(*)::int from information_schema.columns
                                      where table_schema = 'public' and table_name = 'quote' and column_name = 'address'`), 1);
        assert.equal(await valor(pg, `select count(*)::int from information_schema.columns
                                      where table_schema = 'public' and table_name = 'inventory_variants' and column_name like 'price%'`), 0);
        assert.equal(await valor(pg, `select is_nullable from information_schema.columns
                                      where table_schema = 'public' and table_name = 'events' and column_name = 'date'`), 'YES');
        // La tarea de borrado de eventos vencidos queda programada, como en Supabase (H4, decisión D4).
        assert.equal(await valor(pg, `select count(*)::int from cron.job where command ilike '%event_quote_verification%'`), 1);
    });

    it('una base nueva queda igual a la de Supabase de hoy, que ya tiene la Fase 1', async () => {
        const nueva = await esquemaDe(await base(rutaProyectoDesdeCero()));
        const supabase = await esquemaDe(await base(rutaProyectoSupabaseActual()));

        assert.deepEqual(nueva, supabase);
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
        const pg = await base(HASTA_LA_RECONCILIACION());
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
        const pg = await base(HASTA_LA_RECONCILIACION());

        await assert.rejects(aplicar(pg, [migracion(SOLO_PRODUCCION[0])]), /Se esperaba eliminar 12 variantes/);
    });
});

describe('Fase 1 de la limpieza (20261202130000)', () => {
    it('en una base como la de Supabase elimina las 10 tablas y la vista, retira las columnas de profiles y agrega las restricciones', async () => {
        const pg = await base(rutaProyectoSupabaseAntesDeLaFase1());
        assert.equal(await cuantasExisten(pg, ELIMINADAS), 11);

        await aplicar(pg, [migracion(FASE_1)]);

        assert.equal(await cuantasExisten(pg, ELIMINADAS), 0);
        assert.equal(await valor(pg, `select count(*)::int from information_schema.columns
                                      where table_schema = 'public' and table_name = 'profiles' and column_name in ('key', 'bank_account', 'CC')`), 0);
        assert.equal(await valor(pg, `select count(*)::int from pg_constraint where conname in
            ('PriceVariants_id_variant_quantity_key', 'PriceVariants_price_quantity_check', 'unavailability_users_id_user_date_key', 'role_name_key')`), 4);
        // El trigger de quote_items (H10) se queda: se corrige en la Fase 3, junto con el total.
        assert.equal(await valor(pg, `select count(*)::int from information_schema.triggers
                                      where event_object_table = 'quote_items' and trigger_name = 'set_updated_at'`), 1);
    });

    it('si components tiene filas, se detiene sin cambiar nada hasta que se confirme su archivo en CSV', async () => {
        const pg = await base(rutaProyectoSupabaseAntesDeLaFase1());
        await pg.exec(`insert into public.components (name, price) values ('Consola con efectos', 0)`);
        const antes = await esquemaDe(pg);

        await assert.rejects(aplicar(pg, [migracion(FASE_1)]), /Expórtala a CSV/);
        assert.deepEqual(await esquemaDe(pg), antes);

        await aplicar(pg, [FASE_1_CONFIRMADA]);
        assert.equal(await cuantasExisten(pg, ['components', 'inventory_components']), 0);
    });

    for (const [caso, datos, error] of [
        ['una tabla que debía estar vacía tiene datos', `insert into public.vehicles (plate, type) values ('ABC123', 'Camión')`, /vehicles tiene 1 filas/],
        ['profiles.key tiene datos', `
            insert into auth.users (id) values ('00000000-0000-0000-0000-000000000001');
            insert into public.profiles (id, role_id, nombre, key)
                values ('00000000-0000-0000-0000-000000000001', (select id from public.role where name = 'trabajador'), 'Ana', 'llave-de-pago')`, /profiles\.key tiene 1 valores/],
        ['hay precios repetidos', `
            insert into public.inventory (id, name, type) values (1, 'Tarima', 'Tarimas');
            insert into public.inventory_variants (id, inventory_id, simple_description) values (1, 1, '5 x 5');
            insert into public."PriceVariants" (id_variant, quantity, price) values (1, 1, 3800000), (1, 1, 4000000)`, /precios repetidos/]
    ] as const) {
        it(`se detiene sin cambiar nada si ${caso}`, async () => {
            const pg = await base(rutaProyectoSupabaseAntesDeLaFase1());
            await pg.exec(datos);
            const antes = await esquemaDe(pg);

            await assert.rejects(aplicar(pg, [FASE_1_CONFIRMADA]), error);

            assert.deepEqual(await esquemaDe(pg), antes);
        });
    }

    it('se puede ejecutar dos veces', async () => {
        const pg = await base(rutaProyectoDesdeCero()); // ya la incluye
        const antes = await esquemaDe(pg);

        await aplicar(pg, [migracion(FASE_1)]);

        assert.deepEqual(await esquemaDe(pg), antes);
    });

    it('la reversa deja la base de Supabase como estaba antes de la Fase 1', async () => {
        const pg = await base(rutaProyectoSupabaseAntesDeLaFase1());
        const antes = await esquemaDe(pg);

        await aplicar(pg, [migracion(FASE_1), migracion(REVERSA_FASE_1)]);

        assert.deepEqual(await esquemaDe(pg), antes);
    });
});
