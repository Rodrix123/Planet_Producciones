// Pruebas de la instalación reproducible del módulo de personal (docs/base-de-datos/modulo-personal.md).
//
// Ejecutan los archivos REALES de las migraciones (test/helpers/instalacionPersonal.ts) sobre un
// Postgres embebido (PGlite) con datos sintéticos. Cubren los cuatro escenarios: instalación desde
// cero, actualización de la base actual de Supabase (reproducida a partir de la exportación del
// 2026-11-30), base con la primera versión de la 0010 y esquemas parciales o desconocidos. No
// necesitan internet ni credenciales y nunca tocan la base real.
//
// Ejecutar:  npm run test --workspace apps/server

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import {
    PRIMERA_VERSION_0010,
    aplicar,
    cambiarPaso,
    migracion,
    rutaDesdeCero,
    rutaSupabaseActual,
    type Paso
} from './helpers/instalacionPersonal';

const M0010 = '0010_disponibilidad_personal_whatsapp.sql';
const M0013 = '0013_proteger_asignaciones_personal.sql';
const M0014 = '0014_permisos_personal.sql';
const TABLAS_MODULO = ['event_staff', 'convocatorias', 'mensajes_whatsapp_entrantes'];

// ---------------------------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------------------------

async function base(pasos: Paso[]): Promise<PGlite> {
    const pg = await PGlite.create();
    await aplicar(pg, pasos);
    return pg;
}

/** Los pasos de la ruta anteriores a `nombre` (para reproducir una base a medio migrar). */
function antesDe(ruta: Paso[], nombre: string): Paso[] {
    const i = ruta.findIndex((p) => p.nombre === nombre);
    assert.ok(i >= 0, `La ruta no tiene el paso ${nombre}`);
    return ruta.slice(0, i);
}

async function filas<T = any>(pg: PGlite, sql: string, params: unknown[] = []): Promise<T[]> {
    return (await pg.query<T>(sql, params)).rows;
}

async function valor<T = any>(pg: PGlite, sql: string, params: unknown[] = []): Promise<T> {
    const r = await filas<Record<string, T>>(pg, sql, params);
    assert.equal(r.length, 1, `Se esperaba 1 fila de: ${sql}`);
    return Object.values(r[0])[0];
}

/** Comprueba que la operación falla con el código SQLSTATE indicado. */
async function debeFallar(operacion: Promise<unknown>, codigo: string, texto?: RegExp): Promise<void> {
    await assert.rejects(operacion, (error: { code?: string; message: string }) => {
        assert.equal(error.code, codigo, `Código ${error.code}: ${error.message}`);
        if (texto) assert.match(error.message, texto);
        return true;
    });
}

const definicionFk = (pg: PGlite) =>
    valor<string>(pg, `select pg_get_constraintdef(oid) from pg_constraint
                        where conrelid = 'public.event_staff'::regclass and conname = 'event_staff_convocatoria_id_fkey'`);

const correoEsOpcional = async (pg: PGlite) =>
    (await valor<string>(pg, `select is_nullable from information_schema.columns
                               where table_schema = 'public' and table_name = 'profiles' and column_name = 'correo'`)) === 'YES';

/** Tipo y nulabilidad de quote.hour, o null si la columna no existe. */
const columnaHoraCotizacion = async (pg: PGlite) =>
    (await filas<{ data_type: string; is_nullable: string }>(pg, `select data_type, is_nullable from information_schema.columns
                                                                  where table_schema = 'public' and table_name = 'quote' and column_name = 'hour'`))[0] ?? null;

const definicionContrato = (pg: PGlite) =>
    valor<string>(pg, `select pg_get_constraintdef(oid) from pg_constraint
                        where conrelid = 'public.empleados'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%tipo_contrato%'`);

const politicasEventStaff = async (pg: PGlite) =>
    (await filas<{ policyname: string }>(pg, `select policyname from pg_policies where schemaname = 'public' and tablename = 'event_staff' order by 1`)).map((p) => p.policyname);

async function privilegios(pg: PGlite, rol: string): Promise<Record<string, string[]>> {
    const r = await filas<{ tabla: string; privilegios: string[] }>(
        pg,
        `select table_name as tabla, array_agg(privilege_type::text order by privilege_type) as privilegios
           from information_schema.role_table_grants
          where table_schema = 'public' and grantee = $1 and table_name = any($2)
          group by 1 order by 1`,
        [rol, TABLAS_MODULO]
    );
    return Object.fromEntries(r.map((x) => [x.tabla, x.privilegios]));
}

/** Estructura que tocan la 0013 y la 0014: restricciones, políticas y permisos de las tablas del módulo. */
async function fotoEsquema(pg: PGlite): Promise<unknown> {
    return {
        restricciones: await filas(pg, `select conrelid::regclass::text as tabla, conname, pg_get_constraintdef(oid) as def
                                          from pg_constraint
                                         where conrelid in ('public.event_staff'::regclass, 'public.profiles'::regclass, 'public.empleados'::regclass)
                                         order by 1, 2`),
        correoOpcional: await correoEsOpcional(pg),
        politicas: await filas(pg, `select tablename, policyname, cmd, qual, with_check from pg_policies
                                     where schemaname = 'public' and tablename = any($1) order by 1, 2`, [TABLAS_MODULO]),
        anon: await privilegios(pg, 'anon'),
        authenticated: await privilegios(pg, 'authenticated')
    };
}

/** Todos los datos que el módulo debe conservar, en un orden estable. */
async function fotoDatos(pg: PGlite): Promise<unknown> {
    const json = (sql: string) => valor(pg, `select coalesce(json_agg(t), '[]'::json) from (${sql}) t`);
    return {
        asignaciones: await json(`select * from public.event_staff order by event_id, profile_id`),
        convocatorias: await json(`select * from public.convocatorias order by id`),
        mensajes: await json(`select * from public.mensajes_whatsapp_entrantes order by wa_message_id`),
        horarios: await json(`select id, hour, hora_fin, carga_inicio, carga_fin, organizacion_inicio, organizacion_fin,
                                     desmonte_inicio, desmonte_fin from public.events order by id`),
        cotizaciones: await json(`select id, estado, hour from public.quote order by id`),
        perfiles: await json(`select id, role_id, nombre, correo from public.profiles order by id`),
        roles: await json(`select id, name from public.role order by id`),
        empleados: await json(`select id, nombre, telefono, tipo_contrato, activo from public.empleados order by id`),
        noDisponibles: await json(`select * from public.unavailability_users order by id`)
    };
}

/** Ejecuta `trabajo` con la sesión de la API de Supabase: anon o authenticated con ese usuario. */
async function comoSesion<T>(pg: PGlite, usuario: string | null, trabajo: () => Promise<T>): Promise<T> {
    await pg.query(`select set_config('request.jwt.claim.sub', $1, false)`, [usuario ?? '']);
    await pg.exec(`set role ${usuario ? 'authenticated' : 'anon'}`);
    try {
        return await trabajo();
    } finally {
        await pg.exec('reset role');
        await pg.query(`select set_config('request.jwt.claim.sub', '', false)`);
    }
}

interface Datos {
    perfiles: Record<'admin' | 'secretaria' | 'jefe' | 'tania' | 'tomas' | 'teo', string>;
    eventos: Record<'boda' | 'feria' | 'pasado', number>;
    convocatorias: Record<'enviada' | 'borrador', string>;
}

/**
 * Datos sintéticos con todo lo que se debe conservar: asignaciones manuales con y sin etapa,
 * confirmaciones y respuestas pendientes de una convocatoria, horarios por actividad que cruzan la
 * medianoche, mensajes recibidos y días no disponibles. Nombres, correos y celulares son ficticios.
 */
async function sembrar(pg: PGlite): Promise<Datos> {
    await pg.exec(`insert into public.role (name) select x from unnest(array['administrador', 'secretaria', 'jefe_logistica', 'desarrollador']) x
                    where not exists (select 1 from public.role r where r.name = x)`);
    const cuenta = async (rol: string, nombre: string, correo: string | null, telefono: string | null) => {
        const id = await valor<string>(pg, `insert into auth.users (email, phone) values ($1, $2) returning id::text`, [correo, telefono]);
        await pg.query(`insert into public.profiles (id, role_id, nombre, correo) values ($1, (select id from public.role where name = $2), $3, $4)`,
            [id, rol, nombre, correo]);
        return id;
    };
    const perfiles = {
        admin: await cuenta('administrador', 'Ada Administradora', 'ada@ejemplo.test', null),
        secretaria: await cuenta('secretaria', 'Sara Secretaria', 'sara@ejemplo.test', null),
        jefe: await cuenta('jefe_logistica', 'Jaime Jefe', 'jaime@ejemplo.test', null),
        tania: await cuenta('trabajador', 'Tania Trabajadora', null, '573000000101'),
        tomas: await cuenta('trabajador', 'Tomás Trabajador', null, '573000000102'),
        teo: await cuenta('trabajador', 'Teo Trabajador', null, '573000000103')
    };
    await pg.exec(`insert into public.empleados (nombre, telefono, tipo_contrato) values
                   ('Tania Trabajadora', '3000000101', 'con_contrato'),
                   ('Tomás Trabajador', '3000000102', 'freelance_fijo'),
                   ('Teo Trabajador', '3000000103', 'freelance_no_fijo')`);

    const evento = async (dias: number, hora: string, horaFin: string | null) => {
        const cotizacion = await valor<number>(pg, `insert into public.quote (estado, hour) values ('finalizada', $1::time) returning id`, [hora]);
        return Number(await valor(pg,
            `insert into public.events (quote_id, confirmed, date, hour, hora_fin)
             values ($1, true, (now() at time zone 'America/Bogota')::date + $2::int, $3::time, $4::time) returning id`,
            [cotizacion, dias, hora, horaFin]));
    };
    const eventos = { boda: await evento(5, '18:00', '23:00'), feria: await evento(6, '20:00', '04:00'), pasado: await evento(-4, '09:00', '12:00') };
    // Feria: Carga de 20:00 a 23:00 y Desmonte de 01:00 a 04:00 del día siguiente
    await pg.query(
        `update public.events
            set carga_inicio    = (date + time '20:00') at time zone 'America/Bogota',
                carga_fin       = (date + time '23:00') at time zone 'America/Bogota',
                desmonte_inicio = (date + 1 + time '01:00') at time zone 'America/Bogota',
                desmonte_fin    = (date + 1 + time '04:00') at time zone 'America/Bogota'
          where id = $1`,
        [eventos.feria]
    );

    await pg.query(
        `insert into public.event_staff (event_id, profile_id, etapas) values
            ($1, $4, '{carga}'), ($1, $5, null), ($2, $4, '{carga,desmonte}'), ($3, $6, '{organizacion}')`,
        [eventos.boda, eventos.feria, eventos.pasado, perfiles.tania, perfiles.tomas, perfiles.teo]
    );

    const enviada = await valor<string>(pg,
        `insert into public.convocatorias (event_id, hora_inicio, hora_fin, estado, envio_iniciado_en)
         values ($1, '20:00', '04:00', 'ENVIADA', now()) returning id::text`, [eventos.feria]);
    const borrador = await valor<string>(pg,
        `insert into public.convocatorias (event_id, hora_inicio, hora_fin) values ($1, '18:00', '23:00') returning id::text`, [eventos.boda]);
    await pg.query(
        `insert into public.event_staff (event_id, profile_id, convocatoria_id, estado_respuesta, respondido_en, estado_envio, wa_message_id, enviado_en, etapas) values
            ($1, $2, $4, 'CONFIRMADO', now(), 'ENVIADO', 'wamid.saliente.1', now(), '{desmonte}'),
            ($1, $3, $4, 'PENDIENTE', null, 'ENVIADO', 'wamid.saliente.2', now(), null)`,
        [eventos.feria, perfiles.tomas, perfiles.teo, enviada]
    );
    await pg.query(
        `insert into public.mensajes_whatsapp_entrantes
            (wa_message_id, telefono_remitente, tipo, contenido, contexto_wa_message_id, recibido_en, convocatoria_id, profile_id, respuesta, resultado) values
            ('wamid.entrante.1', '+573000000102', 'button', 'Confirmo', 'wamid.saliente.1', now(), $1, $2, 'CONFIRMADO', 'APLICADO'),
            ('wamid.entrante.2', '+573000000101', 'text', 'Hola', null, now(), $3, null, null, 'NO_ASOCIADO')`,
        [enviada, perfiles.tomas, borrador]
    );
    await pg.query(`insert into public.unavailability_users (id_user, date) values ($1, (now() at time zone 'America/Bogota')::date + 5)`, [perfiles.teo]);

    return { perfiles, eventos, convocatorias: { enviada, borrador } };
}

// ---------------------------------------------------------------------------------------------
// Escenario 1: instalación desde cero
// ---------------------------------------------------------------------------------------------

describe('Instalación del módulo de personal desde cero (ruta documentada)', () => {
    let pg: PGlite;
    before(async () => {
        pg = await base(rutaDesdeCero());
    });
    after(async () => pg.close());

    it('se aplica completa, en orden, y deja el rol "trabajador" una sola vez', async () => {
        assert.equal(Number(await valor(pg, `select count(*) from public.role where name = 'trabajador'`)), 1);
        for (const columna of ['convocatoria_id', 'estado_respuesta', 'etapas']) {
            assert.equal(Number(await valor(pg, `select count(*) from information_schema.columns
                                                  where table_schema = 'public' and table_name = 'event_staff' and column_name = $1`, [columna])), 1);
        }
    });

    it('borrar una convocatoria con personal queda impedido (ON DELETE RESTRICT)', async () => {
        assert.match(await definicionFk(pg), /ON DELETE RESTRICT/);
    });

    it('el personal de eventos puede tener perfil sin correo; el nombre sigue siendo obligatorio', async () => {
        assert.equal(await correoEsOpcional(pg), true);
        const id = await valor<string>(pg, `insert into auth.users (phone) values ('573000000201') returning id::text`);
        await pg.query(`insert into public.profiles (id, role_id, nombre) values ($1, (select id from public.role where name = 'trabajador'), 'Persona Ficticia')`, [id]);
        await debeFallar(pg.query(`insert into public.profiles (id) values ($1)`, [await valor<string>(pg, `insert into auth.users (phone) values ('573000000202') returning id::text`)]), '23502');
    });

    it('crea quote.hour (opcional, de tipo time), que el módulo usa si el evento no tiene hora', async () => {
        assert.deepEqual(await columnaHoraCotizacion(pg), { data_type: 'time without time zone', is_nullable: 'YES' });
    });

    it('empleados admite las 3 categorías de contrato (y ya no sin_contrato)', async () => {
        for (const tipo of ['con_contrato', 'freelance_fijo', 'freelance_no_fijo']) {
            await pg.query(`insert into public.empleados (nombre, tipo_contrato) values ('Empleado ficticio', $1)`, [tipo]);
        }
        await debeFallar(pg.query(`insert into public.empleados (nombre, tipo_contrato) values ('Empleado ficticio', 'sin_contrato')`), '23514');
    });

    it('event_staff solo conserva las políticas de administración y desarrollo; la API pública no tiene permisos de más', async () => {
        assert.deepEqual(await politicasEventStaff(pg), ['event_staff_admin_all', 'event_staff_dev_all']);
        assert.deepEqual(await privilegios(pg, 'anon'), {});
        const basicos = ['DELETE', 'INSERT', 'SELECT', 'UPDATE'];
        assert.deepEqual(await privilegios(pg, 'authenticated'), Object.fromEntries([...TABLAS_MODULO].sort().map((t) => [t, basicos])));
    });

    it('la 0013 y la 0014 se pueden ejecutar otra vez sin errores ni cambios', async () => {
        const antes = await fotoEsquema(pg);
        await aplicar(pg, [migracion(`supabase/migrations/${M0013}`), migracion(`supabase/migrations/${M0014}`)]);
        assert.deepEqual(await fotoEsquema(pg), antes);
    });
});

// ---------------------------------------------------------------------------------------------
// Los problemas originales: sin las correcciones se reproducen
// ---------------------------------------------------------------------------------------------

describe('Los problemas originales (rutas sin las correcciones)', () => {
    it('con la primera versión de la 0010 (la que tenía el repositorio), la 0011 no se puede aplicar', async () => {
        const pg = await PGlite.create();
        try {
            await assert.rejects(aplicar(pg, cambiarPaso(rutaDesdeCero(), M0010, [PRIMERA_VERSION_0010])), (error: { paso?: string; code?: string }) => {
                assert.equal(error.paso, '0011_asignacion_personal.sql');
                assert.equal(error.code, 'P0001');
                return true;
            });
        } finally {
            await pg.close();
        }
    });

    it('sin la 0013, la 0008 deja el correo obligatorio y el perfil de un trabajador no se puede crear', async () => {
        const pg = await base(cambiarPaso(rutaDesdeCero(), M0013, []));
        try {
            const id = await valor<string>(pg, `insert into auth.users (phone) values ('573000000301') returning id::text`);
            await debeFallar(
                pg.query(`insert into public.profiles (id, role_id, nombre) values ($1, (select id from public.role where name = 'trabajador'), 'Persona Ficticia')`, [id]),
                '23502'
            );
        } finally {
            await pg.close();
        }
    });

    it('sin la 0013, una base nueva no tiene quote.hour, que el módulo lee', async () => {
        const pg = await base(cambiarPaso(rutaDesdeCero(), M0013, []));
        try {
            assert.equal(await columnaHoraCotizacion(pg), null);
        } finally {
            await pg.close();
        }
    });

    it('en la base actual (sin la 0013), borrar una convocatoria borraba en cascada la confirmación y sus etapas', async () => {
        const pg = await base(rutaSupabaseActual());
        try {
            const datos = await sembrar(pg);
            await pg.query(`delete from public.convocatorias where id = $1`, [datos.convocatorias.enviada]);
            assert.equal(Number(await valor(pg, `select count(*) from public.event_staff where event_id = $1 and profile_id = $2`,
                [datos.eventos.feria, datos.perfiles.tomas])), 0);
        } finally {
            await pg.close();
        }
    });

    it('sin la 0014, cualquier cuenta con perfil insertaba asignaciones de otra persona y leía todas', async () => {
        const pg = await base(cambiarPaso(rutaDesdeCero(), M0014, []));
        try {
            const datos = await sembrar(pg);
            await comoSesion(pg, datos.perfiles.tania, async () => {
                await pg.query(`insert into public.event_staff (event_id, profile_id, etapas) values ($1, $2, '{carga}')`,
                    [datos.eventos.pasado, datos.perfiles.tomas]);
                assert.equal(Number(await valor(pg, `select count(*) from public.event_staff`)), 7);
            });
        } finally {
            await pg.close();
        }
    });
});

// ---------------------------------------------------------------------------------------------
// Escenario 2: actualización de la base actual de Supabase
// ---------------------------------------------------------------------------------------------

describe('Actualización de la base actual de Supabase (0013 y 0014 sobre el esquema exportado)', () => {
    let pg: PGlite;
    let datos: Datos;
    let antes: unknown;

    before(async () => {
        pg = await base(rutaSupabaseActual());
        datos = await sembrar(pg);
        // Como en Supabase: la clave todavía es CASCADE y el correo ya es opcional
        assert.match(await definicionFk(pg), /ON DELETE CASCADE/);
        assert.equal(await correoEsOpcional(pg), true);
        antes = await fotoDatos(pg);
        await aplicar(pg, [migracion(`supabase/migrations/${M0013}`), migracion(`supabase/migrations/${M0014}`)]);
    });
    after(async () => pg.close());

    it('conserva todo: asignaciones manuales, confirmaciones, etapas, horarios, convocatorias, mensajes, perfiles y nómina', async () => {
        assert.deepEqual(await fotoDatos(pg), antes);
        assert.match(await definicionFk(pg), /ON DELETE RESTRICT/);
    });

    it('ya no deja borrar una convocatoria con personal: falla y no cambia nada', async () => {
        // 23001 = restrict_violation (con ON DELETE RESTRICT Postgres no usa el 23503 de NO ACTION)
        await debeFallar(pg.query(`delete from public.convocatorias where id = $1`, [datos.convocatorias.enviada]), '23001', /event_staff_convocatoria_id_fkey/);
        assert.deepEqual(await fotoDatos(pg), antes);
    });

    it('aplicarlas otra vez no cambia ni el esquema ni los datos', async () => {
        const esquema = await fotoEsquema(pg);
        await aplicar(pg, [migracion(`supabase/migrations/${M0013}`), migracion(`supabase/migrations/${M0014}`)]);
        assert.deepEqual(await fotoEsquema(pg), esquema);
        assert.deepEqual(await fotoDatos(pg), antes);
    });

    it('una convocatoria sin personal se puede borrar y los mensajes que la citaban se conservan, sin enlace', async () => {
        await pg.query(`delete from public.convocatorias where id = $1`, [datos.convocatorias.borrador]);
        assert.equal(await valor(pg, `select convocatoria_id from public.mensajes_whatsapp_entrantes where wa_message_id = 'wamid.entrante.2'`), null);
    });

    it('quitar una asignación manual y volver a hacerla sigue funcionando', async () => {
        const borradas = await pg.query(`delete from public.event_staff where event_id = $1 and profile_id = $2`, [datos.eventos.boda, datos.perfiles.tomas]);
        assert.equal(borradas.affectedRows, 1);
        await pg.query(`insert into public.event_staff (event_id, profile_id, etapas) values ($1, $2, '{organizacion}')`, [datos.eventos.boda, datos.perfiles.tomas]);
    });
});

// ---------------------------------------------------------------------------------------------
// Permisos de la base: los mismos que la API (solo la administradora asigna)
// ---------------------------------------------------------------------------------------------

describe('Permisos de la base después de la 0014', () => {
    let pg: PGlite;
    let datos: Datos;
    before(async () => {
        pg = await base(rutaDesdeCero());
        datos = await sembrar(pg);
    });
    after(async () => pg.close());

    for (const quien of ['secretaria', 'jefe', 'tania'] as const) {
        it(`con la sesión de ${quien}: no ve, no crea, no cambia ni borra asignaciones`, async () => {
            await comoSesion(pg, datos.perfiles[quien], async () => {
                assert.equal(Number(await valor(pg, `select count(*) from public.event_staff`)), 0);
                await debeFallar(pg.query(`insert into public.event_staff (event_id, profile_id, etapas) values ($1, $2, '{carga}')`,
                    [datos.eventos.pasado, datos.perfiles.tomas]), '42501');
                assert.equal((await pg.query(`update public.event_staff set etapas = '{desmonte}'`)).affectedRows, 0);
                assert.equal((await pg.query(`delete from public.event_staff`)).affectedRows, 0);
                assert.equal(Number(await valor(pg, `select count(*) from public.convocatorias`)), 0);
            });
            assert.equal(Number(await valor(pg, `select count(*) from public.event_staff`)), 6);
        });
    }

    it('con la sesión de la administradora sí (política existente event_staff_admin_all)', async () => {
        await comoSesion(pg, datos.perfiles.admin, async () => {
            assert.equal(Number(await valor(pg, `select count(*) from public.event_staff`)), 6);
        });
    });

    it('el visitante anónimo no tiene ningún permiso sobre las tablas del módulo', async () => {
        for (const tabla of TABLAS_MODULO) {
            await comoSesion(pg, null, () => debeFallar(pg.query(`select count(*) from public.${tabla}`), '42501'));
        }
    });

    it('nadie de la API puede vaciar las tablas con TRUNCATE, ni siquiera la administradora', async () => {
        for (const tabla of TABLAS_MODULO) {
            await comoSesion(pg, datos.perfiles.admin, () => debeFallar(pg.query(`truncate public.${tabla} cascade`), '42501'));
        }
        assert.equal(Number(await valor(pg, `select count(*) from public.event_staff`)), 6);
    });
});

// ---------------------------------------------------------------------------------------------
// Escenarios 3 y 4: base con el modelo antiguo y esquemas parciales o desconocidos
// ---------------------------------------------------------------------------------------------

describe('Base con la primera versión de la 0010', () => {
    // Si la primera versión tiene datos, la 0010 se detiene sin cambiar nada: lo prueba
    // modelo-convocatorias.test.ts ("se detiene sin cambiar nada si la primera versión ya tiene datos").
    it('si está vacía, la 0010 actual la reemplaza y la ruta llega hasta el final', async () => {
        const pg = await base(cambiarPaso(rutaDesdeCero(), M0010, [PRIMERA_VERSION_0010, migracion(`supabase/migrations/${M0010}`)]));
        try {
            assert.equal(await valor(pg, `select to_regclass('public.convocatoria_destinatarios')`), null);
            assert.match(await definicionFk(pg), /ON DELETE RESTRICT/);
        } finally {
            await pg.close();
        }
    });
});

describe('Esquemas parciales o desconocidos: la 0013 y la 0014 se detienen sin cambiar nada', () => {
    it('0013 sobre un event_staff sin las columnas de la 0010', async () => {
        const pg = await base(antesDe(rutaDesdeCero(), M0010));
        try {
            const antes = await fotoEsquema(pg).catch(() => null); // aún no existen las tablas de la 0010
            await debeFallar(pg.exec(migracion(`supabase/migrations/${M0013}`).sql), 'P0001', /convocatorias|convocatoria_id/);
            assert.equal(await correoEsOpcional(pg), false);
            assert.deepEqual(await fotoEsquema(pg).catch(() => null), antes);
        } finally {
            await pg.close();
        }
    });

    it('0013 con la clave foránea en una acción desconocida (SET NULL)', async () => {
        const pg = await base(antesDe(rutaDesdeCero(), M0013));
        try {
            await pg.exec(`alter table public.event_staff drop constraint event_staff_convocatoria_id_fkey,
                           add constraint event_staff_convocatoria_id_fkey foreign key (convocatoria_id)
                               references public.convocatorias (id) on delete set null`);
            const antes = await fotoEsquema(pg);
            await debeFallar(pg.exec(migracion(`supabase/migrations/${M0013}`).sql), 'P0001', /no se cambió nada/i);
            assert.deepEqual(await fotoEsquema(pg), antes);
            assert.equal(await correoEsOpcional(pg), false);
        } finally {
            await pg.close();
        }
    });

    it('0013 con quote.hour de un tipo distinto de time', async () => {
        const pg = await base(antesDe(rutaDesdeCero(), M0013));
        try {
            await pg.exec(`alter table public.quote add column hour text`);
            const antes = await fotoEsquema(pg);
            await debeFallar(pg.exec(migracion(`supabase/migrations/${M0013}`).sql), 'P0001', /quote\.hour/);
            assert.deepEqual(await fotoEsquema(pg), antes);
            assert.match(await definicionFk(pg), /ON DELETE CASCADE/);
            assert.equal((await columnaHoraCotizacion(pg))?.data_type, 'text');
        } finally {
            await pg.close();
        }
    });

    it('0013 deja la restricción antigua de empleados si hay empleados con sin_contrato, y aplica lo demás', async () => {
        const pg = await base(antesDe(rutaDesdeCero(), M0013));
        try {
            const antigua = await definicionContrato(pg);
            assert.match(antigua, /sin_contrato/);
            await pg.exec(`insert into public.empleados (nombre, tipo_contrato) values ('Empleado ficticio', 'sin_contrato')`);
            await pg.exec(migracion(`supabase/migrations/${M0013}`).sql);
            assert.equal(await definicionContrato(pg), antigua);
            assert.match(await definicionFk(pg), /ON DELETE RESTRICT/);
            assert.equal(await correoEsOpcional(pg), true);
        } finally {
            await pg.close();
        }
    });

    it('0014 si una de las tablas del módulo no tiene RLS activo', async () => {
        const pg = await base(antesDe(rutaDesdeCero(), M0014));
        try {
            await pg.exec(`alter table public.convocatorias disable row level security`);
            const antes = await fotoEsquema(pg);
            await debeFallar(pg.exec(migracion(`supabase/migrations/${M0014}`).sql), 'P0001', /RLS/);
            assert.deepEqual(await fotoEsquema(pg), antes);
            assert.ok((await politicasEventStaff(pg)).includes('event_staff_staff_insert'));
        } finally {
            await pg.close();
        }
    });
});
