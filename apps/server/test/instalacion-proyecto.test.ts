// Pruebas de la instalación reproducible de TODA la base del proyecto (docs/base-de-datos/instalacion.md).
//
// Ejecutan los archivos REALES de las migraciones de las dos carpetas (test/helpers/instalacionProyecto.ts)
// sobre un Postgres embebido (PGlite). Comprueban que una base nueva queda igual a la de Supabase
// (reproducida a partir de la exportación del 2026-11-30 y de las consultas del 1 y el 2 de diciembre),
// que la reconciliación no cambia nada en Supabase y que las Fases 1 y 2 de la reorganización solo
// actúan cuando es seguro. No necesitan internet ni credenciales y nunca tocan la base real.
//
// Ejecutar:  npm run test --workspace apps/server

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { aplicar, migracion, type Paso } from './helpers/instalacionPersonal';
import {
    FASE_1,
    FASE_2,
    FASE_3,
    RECONCILIACION,
    REVERSA_FASE_1,
    REVERSA_FASE_2,
    REVERSA_FASE_3,
    REVERSA_RECONCILIACION,
    SOLO_PRODUCCION,
    VISTA_PREVIA_FASE_2,
    VISTA_PREVIA_FASE_3,
    esquemaDe,
    rutaProyectoDesdeCero,
    rutaProyectoHasta,
    rutaProyectoSupabaseActual,
    rutaProyectoSupabaseAntesDeLaFase1,
    rutaProyectoSupabaseAntesDeLaFase2,
    rutaProyectoSupabaseAntesDeLaFase3
} from './helpers/instalacionProyecto';

const HASTA_LA_RECONCILIACION = () => rutaProyectoHasta('20261202120000_reconciliar_esquema_con_supabase.sql');
const HASTA_LA_FASE_1 = () => rutaProyectoHasta('20261202130000_limpieza_fase1.sql');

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

/** Las 9 columnas de logística que events repetía de quote (H2) y que la Fase 2 deja solo en quote. */
const LOGISTICA = ['client_id', 'event_type', 'venue_id', 'transportation_id', 'date', 'hour', 'address',
    'venue_nombre_manual', 'venue_direccion_manual'];

const columnasDeLogistica = (pg: PGlite, tabla: 'events' | 'quote') =>
    valor<number>(pg, `select count(*)::int from information_schema.columns
                       where table_schema = 'public' and table_name = '${tabla}'
                         and column_name in (${LOGISTICA.map((c) => `'${c}'`).join(', ')})`);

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
        // La logística del evento vive solo en la cotización (Fase 2).
        assert.equal(await columnasDeLogistica(pg, 'events'), 0);
        assert.equal(await columnasDeLogistica(pg, 'quote'), 9);
        // Cada cotización guarda lo que cobra por cada parte (Fase 3).
        assert.equal(await valor(pg, `select count(*)::int from information_schema.columns
                                      where table_schema = 'public' and (table_name, column_name) in
                                        (('quote_items', 'precio'), ('quote', 'transporte_precio'), ('quote', 'ajuste_total'), ('quote', 'precio_cambiado_en'))`), 4);
        // La tarea de borrado de eventos vencidos queda programada, como en Supabase (H4, decisión D4).
        assert.equal(await valor(pg, `select count(*)::int from cron.job where command ilike '%event_quote_verification%'`), 1);
    });

    it('una base nueva queda igual a la de Supabase de hoy (con las Fases 1, 2 y 3)', async () => {
        const nueva = await esquemaDe(await base(rutaProyectoDesdeCero()));
        const supabase = await esquemaDe(await base(rutaProyectoSupabaseActual()));

        assert.deepEqual(nueva, supabase);
    });

    it('la reconciliación no cambia nada en una base como la de Supabase antes de la Fase 2', async () => {
        // Desde la Fase 2, events ya no tiene la fecha que la reconciliación vuelve opcional.
        const pg = await base(rutaProyectoSupabaseAntesDeLaFase2());
        const antes = await esquemaDe(pg);

        await aplicar(pg, [migracion(RECONCILIACION)]);

        assert.deepEqual(await esquemaDe(pg), antes);
    });

    it('la reconciliación se puede ejecutar dos veces', async () => {
        // Hasta la Fase 1: desde la Fase 2, events ya no tiene la fecha que la reconciliación vuelve opcional.
        const pg = await base(HASTA_LA_FASE_1());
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

/** La Fase 2, con la confirmación de que events y quote ya se archivaron en CSV. */
const FASE_2_CONFIRMADA: Paso = {
    nombre: 'Fase 2 con el archivo confirmado',
    sql: `select set_config('planet.eventos_archivados', 'si', false);\n${migracion(FASE_2).sql}`
};

/**
 * Eventos como los de Supabase antes de la Fase 2: una fecha distinta en el evento, la hora 00:00 de
 * relleno, un evento con datos propios distintos, una sede «Otro» escrita en el evento (el caso de H2) y
 * un evento antiguo sin logística propia.
 */
const EVENTOS_ANTES_DE_LA_FASE_2 = `
    insert into public.users (id, email, name) values (901, 'ana@correo.co', 'Ana'), (902, 'beto@correo.co', 'Beto');
    insert into public.venue (id, name) values (901, 'Club Campestre');
    insert into public.transportation (id, city, price) values (901, 'Medellín', 450000), (902, 'Rionegro', 300000);
    insert into public.quote (id, client_id, date, hour, event_type, venue_id, transportation_id) values
        (1, 901, '2026-12-10', null,    'Grado',  901,  901),
        (2, 901, '2027-01-15', '15:00', 'Grado',  null, 901),
        (3, 901, '2027-02-01', null,    'Grado',  901,  null),
        (4, 901, '2027-03-01', '10:00', 'Fiesta', 901,  901),
        (5, 902, '2027-04-01', null,    'Grado',  null, null);
    insert into public.events (id, quote_id, client_id, date, hour, event_type, venue_id, transportation_id,
                               address, venue_nombre_manual, venue_direccion_manual) values
        (1, 1, 901,  '2026-12-24', '00:00', 'Grado', 901,  901,  null,              null,              null),
        (2, 2, 902,  '2027-01-15', '18:00', 'Boda',  null, 902,  'Calle 10 # 5-20', null,              null),
        (3, 3, null, '2027-02-01', '00:00', null,    null, null, null,              'Finca La Prueba', 'Vereda El Rosario'),
        (4, 4, null, null,         '00:00', '',      null, null, null,              null,              null);`;

interface CotizacionFila {
    id: number;
    date: string | null;
    hour: string | null;
    event_type: string | null;
    client_id: number | null;
    transportation_id: number | null;
    venue_id: number | null;
    venue_nombre_manual: string | null;
    venue_direccion_manual: string | null;
    address: string | null;
}

async function cotizaciones(pg: PGlite): Promise<CotizacionFila[]> {
    return (await pg.query<CotizacionFila>(`
        select id::int, date::text, hour::text, event_type, client_id::int, transportation_id::int, venue_id::int,
               venue_nombre_manual, venue_direccion_manual, address
        from public.quote order by id`)).rows;
}

describe('Fase 2: la logística del evento vive solo en quote (20261203120000)', () => {
    it('copia a la cotización lo que el evento tenía distinto (gana el evento, D5) y elimina las 9 columnas de events', async () => {
        const pg = await base(rutaProyectoSupabaseAntesDeLaFase2());
        await pg.exec(EVENTOS_ANTES_DE_LA_FASE_2);
        const antes = await cotizaciones(pg);

        await aplicar(pg, [FASE_2_CONFIRMADA]);

        const [q1, q2, q3, q4, q5] = await cotizaciones(pg);
        assert.deepEqual(q1, { ...antes[0], date: '2026-12-24' }); // la hora 00:00 era relleno: no se copia
        assert.deepEqual(q2, { ...antes[1], hour: '18:00:00', event_type: 'Boda', client_id: 902, transportation_id: 902, address: 'Calle 10 # 5-20' });
        // El lugar pasa como bloque: la sede «Otro» del evento reemplaza al Club Campestre de la cotización.
        assert.deepEqual(q3, { ...antes[2], venue_id: null, venue_nombre_manual: 'Finca La Prueba', venue_direccion_manual: 'Vereda El Rosario' });
        // Un evento sin datos propios no cambia nada; tampoco una cotización sin evento.
        assert.deepEqual(q4, antes[3]);
        assert.deepEqual(q5, antes[4]);

        assert.equal(await columnasDeLogistica(pg, 'events'), 0);
        assert.equal(await valor(pg, `select count(*)::int from public.events`), 4);
    });

    it('la vista previa cuenta exactamente lo que la migración copia', async () => {
        const pg = await base(rutaProyectoSupabaseAntesDeLaFase2());
        await pg.exec(EVENTOS_ANTES_DE_LA_FASE_2);
        const vista = (await pg.query<Record<string, number>>(migracion(VISTA_PREVIA_FASE_2).sql)).rows[0];
        const antes = await cotizaciones(pg);

        await aplicar(pg, [FASE_2_CONFIRMADA]);

        const despues = await cotizaciones(pg);
        const cambiaron = (...columnas: (keyof CotizacionFila)[]) =>
            despues.filter((q, i) => columnas.some((c) => q[c] !== antes[i][c])).length;
        assert.deepEqual(
            Object.fromEntries(Object.entries(vista).map(([k, v]) => [k, Number(v)])),
            {
                eventos: 4,
                eventos_con_datos: 4,
                fecha: cambiaron('date'),
                hora: cambiaron('hour'),
                horas_de_relleno: 3,
                tipo: cambiaron('event_type'),
                cliente: cambiaron('client_id'),
                transporte: cambiaron('transportation_id'),
                lugar: cambiaron('venue_id', 'venue_nombre_manual', 'venue_direccion_manual'),
                direccion: cambiaron('address'),
                eventos_sin_fecha: 0
            }
        );
        assert.deepEqual([cambiaron('date'), cambiaron('hour'), cambiaron('venue_id', 'venue_nombre_manual', 'venue_direccion_manual')], [1, 1, 1]);
    });

    it('si events tiene datos, se detiene sin cambiar nada hasta que se confirme su archivo en CSV', async () => {
        const pg = await base(rutaProyectoSupabaseAntesDeLaFase2());
        await pg.exec(EVENTOS_ANTES_DE_LA_FASE_2);
        const esquema = await esquemaDe(pg);
        const datos = await cotizaciones(pg);

        await assert.rejects(aplicar(pg, [migracion(FASE_2)]), /4 eventos tienen fecha, hora o lugar propios\. Exporta events y quote a CSV/);

        assert.deepEqual(await esquemaDe(pg), esquema);
        assert.deepEqual(await cotizaciones(pg), datos);
    });

    it('se detiene sin cambiar nada si events tiene solo algunas de las 9 columnas', async () => {
        const pg = await base(rutaProyectoSupabaseAntesDeLaFase2());
        await pg.exec(`alter table public.events drop column address`);
        const esquema = await esquemaDe(pg);

        await assert.rejects(aplicar(pg, [FASE_2_CONFIRMADA]), /events tiene 8 de las 9 columnas/);

        assert.deepEqual(await esquemaDe(pg), esquema);
    });

    it('se puede ejecutar dos veces', async () => {
        const pg = await base(rutaProyectoSupabaseActual()); // como Supabase hoy, que ya la tiene
        const antes = await esquemaDe(pg);

        await aplicar(pg, [migracion(FASE_2)]);

        assert.deepEqual(await esquemaDe(pg), antes);
    });

    it('la reversa deja la base de Supabase como estaba antes de la Fase 2 y llena las columnas desde la cotización', async () => {
        const pg = await base(rutaProyectoSupabaseAntesDeLaFase2());
        await pg.exec(EVENTOS_ANTES_DE_LA_FASE_2);
        const antes = await esquemaDe(pg);

        await aplicar(pg, [FASE_2_CONFIRMADA, migracion(REVERSA_FASE_2)]);

        assert.deepEqual(await esquemaDe(pg), antes);
        const eventos = (await pg.query<{ id: number; date: string; venue_nombre_manual: string | null; hour: string | null }>(
            `select id::int, date::text, venue_nombre_manual, hour::text from public.events order by id`)).rows;
        assert.deepEqual(eventos.map((e) => [e.id, e.date, e.venue_nombre_manual, e.hour]), [
            [1, '2026-12-24', null, null],
            [2, '2027-01-15', null, '18:00:00'],
            [3, '2027-02-01', 'Finca La Prueba', null],
            [4, '2027-03-01', null, '10:00:00']
        ]);
    });

    it('la tarea diaria day_verification borra los mismos eventos que antes, ahora con la fecha de la cotización (D4)', async () => {
        // Con 365 días: se borran los vencidos sin confirmar o sin pagar completos; se quedan el vencido
        // pagado, el pasado dentro del plazo y el futuro. El 16 tiene en la cotización otra fecha:
        // antes valía la del evento, y la Fase 2 la copia a la cotización (D5).
        const eventos = `
            insert into public.config (key, value) values ('fecha_maxima_separacion_evento', '365');
            insert into public.quote (id, total, date) values
                (11, 1000, current_date - 400), (12, 1000, current_date - 400), (13, 1000, current_date - 400),
                (14, 1000, current_date - 100), (15, 1000, current_date + 30), (16, 1000, current_date - 10);
            insert into public.events (id, quote_id, confirmed, total_paid, date) values
                (11, 11, false, 0, current_date - 400), (12, 12, true, 500, current_date - 400),
                (13, 13, true, 1000, current_date - 400), (14, 14, false, 0, current_date - 100),
                (15, 15, false, 0, current_date + 30), (16, 16, false, 0, current_date - 400);`;
        const quedan = async (conFase2: boolean) => {
            const pg = await base(rutaProyectoSupabaseAntesDeLaFase2());
            await pg.exec(eventos);
            if (conFase2) await aplicar(pg, [FASE_2_CONFIRMADA]);
            await pg.exec(`select public.event_quote_verification()`);
            return (await pg.query<{ id: number }>(`select id::int from public.events order by id`)).rows.map((r) => r.id);
        };

        assert.deepEqual(await quedan(false), [13, 14, 15]);
        assert.deepEqual(await quedan(true), [13, 14, 15]);
    });

    it('la regla de fecha máxima lee la fecha de la cotización, con el mismo mensaje', async () => {
        const pg = await base(rutaProyectoDesdeCero());
        await pg.exec(`
            insert into public.config (key, value) values ('fecha_maxima_separacion_evento', '365');
            insert into public.quote (id, date) values (21, current_date + 400), (22, current_date + 300);`);

        await assert.rejects(pg.exec(`insert into public.events (quote_id) values (21)`),
            /La fecha del evento no puede ser mayor a 365 días a partir de hoy/);
        await pg.exec(`insert into public.events (quote_id) values (22)`);
        assert.equal(await valor(pg, `select count(*)::int from public.events`), 1);
    });
});

/**
 * Cotizaciones como las de Supabase antes de la Fase 3, creadas con los triggers de entonces (el total
 * suma el precio vigente de cada servicio al guardarlo):
 *   1 recibida, con transporte y dos servicios        5 evento con un pago (en firme)
 *   2 evento finalizado, tramo exacto de 8 mesas      6 evento creado desde «Nuevo evento»: transporte sin cobrar
 *   3 contrato enviado (en firme)                     7 cancelada (en firme)
 *   4 de octubre, sin servicios guardados             8 con un elemento adicional
 */
const COTIZACIONES_ANTES_DE_LA_FASE_3 = `
    insert into public.inventory (id, name, type) values (901, 'Piso', 'PISO'), (902, 'Mesas', 'MOBILIARIO');
    insert into public.inventory_variants (id, inventory_id, simple_description) values (901, 901, '5 x 5'), (902, 902, 'Mesa cóctel');
    insert into public."PriceVariants" (id_variant, quantity, price) values (901, 1, 3800000), (902, 1, 40000), (902, 8, 280000);
    insert into public.transportation (id, city, price) values (901, 'Manizales', 450000);
    insert into public.quote (id, total, estado, transportation_id) values
        (1, 450000, 'en_revision', 901), (2, 0, 'finalizada', null), (3, 450000, 'finalizada', 901),
        (4, 2500000, 'en_revision', 901), (5, 0, 'finalizada', null), (6, 0, 'finalizada', 901),
        (7, 0, 'cancelada', null), (8, 0, 'en_revision', null);
    insert into public.quote_items (quote_id, variant_id, quantity) values
        (1, 901, 1), (1, 902, 10), (2, 902, 8), (3, 901, 1), (5, 902, 10), (6, 901, 1), (7, 902, 10), (8, 902, 10);
    insert into public.quote_extra_items (quote_id, name, quantity, unit_price) values (8, 'Planta eléctrica', 2, 500000);
    insert into public.events (id, quote_id, contrato_enviado_en, total_paid) values
        (2, 2, null, 0), (3, 3, now(), 0), (5, 5, null, 100000), (6, 6, null, 0);`;

/** Los totales de las 8 cotizaciones de COTIZACIONES_ANTES_DE_LA_FASE_3, en orden. */
const TOTALES_ANTES_DE_LA_FASE_3 = [4650000, 280000, 4250000, 2500000, 400000, 3800000, 400000, 1400000];

const totales = async (pg: PGlite) =>
    (await pg.query<{ total: string }>(`select total from public.quote order by id`)).rows.map((r) => Number(r.total));

/** Cotizaciones cuyo total no es la suma de sus partes guardadas (debe ser 0 siempre). */
const sinCuadrar = (pg: PGlite) => valor<number>(pg, `
    select count(*)::int from public.quote q
     where q.total <> q.transporte_precio + q.ajuste_total
           + coalesce((select sum(precio) from public.quote_items where quote_id = q.id), 0)
           + coalesce((select sum(quantity * unit_price) from public.quote_extra_items where quote_id = q.id), 0)`);

/** Una base como la de Supabase antes de la Fase 3, con cotizaciones de cada caso, y la Fase 3 aplicada. */
async function baseConLaFase3(): Promise<PGlite> {
    const pg = await base(rutaProyectoSupabaseAntesDeLaFase3());
    await pg.exec(COTIZACIONES_ANTES_DE_LA_FASE_3);
    await aplicar(pg, [migracion(FASE_3)]);
    return pg;
}

describe('Fase 3: cada cotización guarda lo que cobra (20261203160000)', () => {
    it('guarda el precio de cada parte sin cambiar ningún total; lo que no se explica queda como ajuste', async () => {
        const pg = await baseConLaFase3();

        assert.deepEqual(await totales(pg), TOTALES_ANTES_DE_LA_FASE_3);
        const partes = (await pg.query<{ id: number; transporte: string; ajuste: string; cambiado: string | null }>(
            `select id::int, transporte_precio as transporte, ajuste_total as ajuste, precio_cambiado_en as cambiado
             from public.quote order by id`)).rows;
        assert.deepEqual(partes.map((q) => [q.id, Number(q.transporte), Number(q.ajuste), q.cambiado]), [
            [1, 450000, 0, null], [2, 0, 0, null], [3, 450000, 0, null],
            [4, 450000, 2050000, null], // de octubre: sin servicios guardados, su total es casi todo ajuste
            [5, 0, 0, null], [6, 450000, -450000, null], // «Nuevo evento» no cobraba el transporte
            [7, 0, 0, null], [8, 0, 0, null]
        ]);
        const lineas = (await pg.query<{ quote_id: number; precio: string }>(
            `select quote_id::int, precio from public.quote_items where quote_id in (1, 2) order by quote_id, variant_id`)).rows;
        assert.deepEqual(lineas.map((l) => [l.quote_id, Number(l.precio)]), [[1, 3800000], [1, 400000], [2, 280000]]);
        assert.equal(await sinCuadrar(pg), 0);
    });

    it('la vista previa cuenta exactamente cómo quedan las cotizaciones', async () => {
        const pg = await base(rutaProyectoSupabaseAntesDeLaFase3());
        await pg.exec(COTIZACIONES_ANTES_DE_LA_FASE_3);
        const vista = (await pg.query<Record<string, number>>(migracion(VISTA_PREVIA_FASE_3).sql)).rows[0];

        await aplicar(pg, [migracion(FASE_3)]);

        assert.deepEqual(Object.fromEntries(Object.entries(vista).map(([k, v]) => [k, Number(v)])), {
            cotizaciones: 8,
            con_servicios: await valor<number>(pg, `select count(distinct quote_id)::int from public.quote_items`),
            cuadran: await valor<number>(pg, `select count(*)::int from public.quote where ajuste_total = 0`),
            sin_cuadrar: await valor<number>(pg, `select count(*)::int from public.quote where ajuste_total <> 0`),
            sin_servicios_con_ajuste: 1,
            ajuste_negativo: await valor<number>(pg, `select count(*)::int from public.quote where ajuste_total < 0`),
            suma_ajustes: await valor<number>(pg, `select sum(ajuste_total)::int from public.quote`),
            en_firme: await valor<number>(pg, `select count(*)::int from public.quote q where public.cotizacion_congelada(q.id)`),
            lineas: 8,
            lineas_sin_precio: 0
        });
        assert.deepEqual([vista.sin_cuadrar, vista.ajuste_negativo, vista.en_firme].map(Number), [2, 1, 3]);
    });

    it('si cambia un precio del catálogo, lo actualiza en las que no están en firme y lo anota en su historial', async () => {
        const pg = await baseConLaFase3();

        await pg.exec(`update public."PriceVariants" set price = 4000000 where id_variant = 901 and quantity = 1`);

        // Sube $200.000 en la recibida (1) y en el evento sin contrato ni pagos (6); el contrato enviado (3) se queda.
        assert.deepEqual(await totales(pg), [4850000, 280000, 4250000, 2500000, 400000, 4000000, 400000, 1400000]);
        const historial = (await pg.query<{ quote_id: number; antes: { total: number; lineas: { nombre: string; precio: number }[] }; despues: { total: number; lineas: { precio: number }[] } }>(
            `select quote_id::int, items_antes as antes, items_despues as despues from public.quote_historial
             where tipo = 'cambio_precio' order by quote_id`)).rows;
        assert.deepEqual(historial.map((h) => [h.quote_id, h.antes.total, h.despues.total, h.antes.lineas[0].nombre, h.antes.lineas[0].precio, h.despues.lineas[0].precio]), [
            [1, 4650000, 4850000, '5 x 5', 3800000, 4000000],
            [6, 3800000, 4000000, '5 x 5', 3800000, 4000000]
        ]);
        assert.equal(await valor(pg, `select count(*)::int from public.quote where precio_cambiado_en is not null`), 2);

        // Un tramo exacto solo toca las líneas de esa cantidad; el precio por unidad, las demás.
        await pg.exec(`update public."PriceVariants" set price = 300000 where id_variant = 902 and quantity = 8`);
        await pg.exec(`update public."PriceVariants" set price = 50000 where id_variant = 902 and quantity = 1`);
        // 1 y 8 suben $100.000 (10 mesas); 2 sube $20.000 (tramo de 8); el pago (5) y la cancelada (7) se quedan.
        assert.deepEqual(await totales(pg), [4950000, 300000, 4250000, 2500000, 400000, 4000000, 400000, 1500000]);
        assert.equal(await sinCuadrar(pg), 0);
    });

    it('si cambia el precio de un transporte, lo actualiza con la misma regla', async () => {
        const pg = await baseConLaFase3();

        await pg.exec(`update public.transportation set price = 500000 where id = 901`);

        // Suben $50.000 la 1, la 4 y la 6; el contrato enviado (3) conserva su transporte.
        assert.deepEqual(await totales(pg), [4700000, 280000, 4250000, 2550000, 400000, 3850000, 400000, 1400000]);
        assert.equal(await valor(pg, `select count(*)::int from public.quote_historial where tipo = 'cambio_precio'`), 3);
        assert.equal(await sinCuadrar(pg), 0);
    });

    it('el total siempre es la suma de sus partes: servicios, transporte, adicionales y ajuste (H3, H10)', async () => {
        const pg = await baseConLaFase3();

        // Quitar un servicio cuyo precio subió resta lo que se cobró (H3).
        await pg.exec(`update public."PriceVariants" set price = 9000000 where id_variant = 901 and quantity = 1`);
        await pg.exec(`delete from public.quote_items where quote_id = 3 and variant_id = 901`);
        assert.equal(await valor(pg, `select total::int from public.quote where id = 3`), 450000);
        // Cambiar la cantidad de una línea ya no falla y cobra la nueva cantidad (H10).
        await pg.exec(`update public.quote_items set quantity = 12 where quote_id = 8 and variant_id = 902`);
        assert.equal(await valor(pg, `select precio::int from public.quote_items where quote_id = 8`), 480000);
        // Cambiar o quitar el transporte, el ajuste o los adicionales ajusta el total.
        await pg.exec(`update public.quote set transportation_id = null where id = 1`);
        await pg.exec(`update public.quote set ajuste_total = 0 where id = 4`);
        await pg.exec(`delete from public.quote_extra_items where quote_id = 8`);
        assert.deepEqual((await totales(pg)).filter((_, i) => [0, 3, 7].includes(i)), [9850000 - 450000, 450000, 480000]);
        // Una cotización nueva guarda su transporte y lo demás de su total queda como ajuste.
        await pg.exec(`insert into public.quote (id, total, transportation_id) values (9, 450000, 901)`);
        await pg.exec(`insert into public.quote_items (quote_id, variant_id, quantity) values (9, 902, 8)`);
        assert.deepEqual(Object.values((await pg.query(`select total::int, transporte_precio::int, ajuste_total::int from public.quote where id = 9`)).rows[0]),
            [730000, 450000, 0]);
        assert.equal(await sinCuadrar(pg), 0);
    });

    it('un ajuste negativo nunca deja el total por debajo de 0 ni impide cambiar un precio', async () => {
        const pg = await base(rutaProyectoSupabaseAntesDeLaFase3());
        await pg.exec(COTIZACIONES_ANTES_DE_LA_FASE_3);
        // La 10 se cotizó con 10 mesas a $40.000 y después la mesa subió a $50.000: queda con ajuste -$100.000.
        await pg.exec(`insert into public.quote (id, total, estado) values (10, 0, 'en_revision')`);
        await pg.exec(`insert into public.quote_items (quote_id, variant_id, quantity) values (10, 902, 10)`);
        await pg.exec(`update public."PriceVariants" set price = 50000 where id_variant = 902 and quantity = 1`);
        await aplicar(pg, [migracion(FASE_3)]);
        assert.equal(await valor(pg, `select ajuste_total::int from public.quote where id = 10`), -100000);

        // Bajar la mesa a $5.000 la dejaría en -$50.000: el cambio de precio se guarda y su total queda en 0.
        await pg.exec(`update public."PriceVariants" set price = 5000 where id_variant = 902 and quantity = 1`);
        assert.deepEqual(Object.values((await pg.query(`select total::int, ajuste_total::int from public.quote where id = 10`)).rows[0]), [0, -50000]);
        // Quitar todos los servicios del evento de «Nuevo evento» (ajuste -$450.000) tampoco falla.
        await pg.exec(`delete from public.quote_items where quote_id = 6`);
        assert.equal(await valor(pg, `select total::int from public.quote where id = 6`), 0);
        assert.equal(await sinCuadrar(pg), 0);
    });

    it('ya no se puede borrar un servicio del catálogo que está en una cotización', async () => {
        const pg = await baseConLaFase3();

        await assert.rejects(pg.exec(`delete from public.inventory_variants where id = 901`), /quote_items_variant_id_fkey/);
        await assert.rejects(pg.exec(`delete from public.inventory where id = 902`), /inventory_variants_inventory_id_fkey/);
        assert.equal(await valor(pg, `select count(*)::int from public.quote_items`), 8);
    });

    it('se detiene sin cambiar nada si la base tiene solo algunas de las columnas nuevas', async () => {
        const pg = await base(rutaProyectoSupabaseAntesDeLaFase3());
        await pg.exec(`alter table public.quote add column ajuste_total numeric(10, 2) not null default 0`);
        const antes = await esquemaDe(pg);

        await assert.rejects(aplicar(pg, [migracion(FASE_3)]), /tiene 1 de las 4 columnas nuevas/);

        assert.deepEqual(await esquemaDe(pg), antes);
    });

    it('se puede ejecutar dos veces sin volver a llenar los precios', async () => {
        const pg = await baseConLaFase3();
        await pg.exec(`update public."PriceVariants" set price = 4000000 where id_variant = 901 and quantity = 1`);
        const esquema = await esquemaDe(pg);
        const datos = await totales(pg);

        await aplicar(pg, [migracion(FASE_3)]);

        assert.deepEqual(await esquemaDe(pg), esquema);
        assert.deepEqual(await totales(pg), datos);
        // El contrato enviado conserva su precio cotizado aunque la migración se repita.
        assert.equal(await valor(pg, `select precio::int from public.quote_items where quote_id = 3`), 3800000);
    });

    it('la reversa deja la base como estaba antes de la Fase 3 y no cambia ningún total', async () => {
        const pg = await base(rutaProyectoSupabaseAntesDeLaFase3());
        await pg.exec(COTIZACIONES_ANTES_DE_LA_FASE_3);
        const antes = await esquemaDe(pg);

        await aplicar(pg, [migracion(FASE_3)]);
        await pg.exec(`update public.transportation set price = 500000 where id = 901`);
        const conLaFase3 = await totales(pg);
        await aplicar(pg, [migracion(REVERSA_FASE_3)]);

        assert.deepEqual(await esquemaDe(pg), antes);
        assert.deepEqual(await totales(pg), conLaFase3);
        // Los cambios de precio quedan en el historial como comentarios.
        assert.equal(await valor(pg, `select count(*)::int from public.quote_historial where tipo = 'comentario' and comentario like 'Cambio de precio del catálogo%'`), 3);
    });
});
