// Pruebas del horario de cada actividad del evento (Carga, Organización y Desmonte): PUT
// /api/eventos/:id/horarios y cómo lo leen la consulta del personal y la asignación.
//
// Igual que asignaciones.test.ts: rutas reales sobre un Postgres embebido (PGlite) con el esquema real
// más las migraciones de la asignación de personal y la de horarios por actividad
// (packages/db/supabase/migrations/20261130110000_...). No necesitan internet ni tocan la base real.
//
// Ejecutar:  npm run test --workspace apps/server

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { after, before, describe, it } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import jwt from 'jsonwebtoken';

// auth.ts exige JWT_SECRET al cargarse: se define antes de importar las rutas (import dinámico).
const JWT_SECRET = 'secreto-solo-para-pruebas-de-horarios';
process.env.JWT_SECRET = JWT_SECRET;

import type { BaseDeDatos } from '../src/asignaciones/conexion';
import { configurarCuentas } from '../src/cuentaSesion';

const RAIZ_REPO = path.resolve(__dirname, '..', '..', '..');
const leer = (...partes: string[]): string => fs.readFileSync(path.join(RAIZ_REPO, ...partes), 'utf8');
const SQL_ESQUEMA = fs.readFileSync(path.join(__dirname, 'fixtures', 'esquema_asignacion.sql'), 'utf8');
const SQL_0011 = leer('supabase', 'migrations', '0011_asignacion_personal.sql');
const SQL_0012 = leer('supabase', 'migrations', '0012_etapas_personal.sql');
const SQL_HORARIOS = leer('packages', 'db', 'supabase', 'migrations', '20261130110000_horarios_por_actividad_en_eventos.sql');

function baseDePglite(pg: PGlite): BaseDeDatos {
    return {
        async query<T = Record<string, unknown>>(sql: string, params?: unknown[]) {
            return { rows: (await pg.query<T>(sql, params)).rows };
        },
        transaccion(trabajo) {
            return pg.transaction((tx) =>
                trabajo({
                    async query<F = Record<string, unknown>>(sql: string, params?: unknown[]) {
                        return { rows: (await tx.query<F>(sql, params)).rows };
                    }
                })
            );
        }
    };
}

// Una cuenta vigente por rol (requireAuth comprueba en cada petición que la cuenta siga existiendo).
const IDS: Record<string, string> = {
    administrador: '00000000-0000-4000-8000-000000000001',
    secretaria: '00000000-0000-4000-8000-000000000002'
};
configurarCuentas(async (id) => {
    const rol = Object.keys(IDS).find((r) => IDS[r] === id);
    return rol ? { rol, nombre: 'Prueba', correo: 'prueba@ejemplo.test', debeCambiarPassword: false } : null;
});

const cookieDe = (rol: string): string =>
    `pp_session=${jwt.sign({ id: IDS[rol], rol, nombre: 'Prueba', correo: 'prueba@ejemplo.test', debeCambiarPassword: false }, JWT_SECRET)}`;

interface Respuesta {
    status: number;
    json: any;
}

const SIN_CUENTAS = {
    async crearUsuario(): Promise<never> {
        throw new Error('Estas pruebas no crean cuentas');
    },
    async eliminarUsuario(): Promise<void> {}
};

async function uno<T = any>(pg: PGlite, sql: string, params: unknown[] = []): Promise<T> {
    const { rows } = await pg.query<T>(sql, params);
    assert.equal(rows.length, 1, `Se esperaba 1 fila de: ${sql}`);
    return rows[0];
}

/** Cotización + evento confirmado; la fecha es relativa a hoy en Colombia (dias > 0 = futuro). */
async function crearEvento(pg: PGlite, dias: number, nombre: string, hora: string | null, horaFin: string | null): Promise<number> {
    const { id: quoteId } = await uno<{ id: number }>(
        pg,
        `insert into quote (estado, event_type, date, hour, venue_nombre_manual)
         values ('finalizada', $1, (now() at time zone 'America/Bogota')::date + $2::int, $3::time, 'Salón de pruebas') returning id`,
        [nombre, dias, hora]
    );
    const { id } = await uno<{ id: number }>(
        pg,
        `insert into events (quote_id, confirmed, hour, hora_fin) values ($1, true, $2::time, $3::time) returning id`,
        [quoteId, hora, horaFin]
    );
    return Number(id);
}

async function crearTrabajador(pg: PGlite, nombre: string, telefono: string): Promise<string> {
    const { id } = await uno<{ id: string }>(pg, `insert into auth.users (phone) values ($1) returning id::text as id`, [telefono]);
    await pg.query(`insert into profiles (id, role_id, nombre) values ($1, (select id from role where name = 'trabajador'), $2)`, [id, nombre]);
    return id;
}

const horaDe = async (pg: PGlite, columna: string, id: number): Promise<string | null> =>
    (await uno(pg, `select to_char(${columna} at time zone 'America/Bogota', 'YYYY-MM-DD HH24:MI') as v from events where id = $1`, [id])).v;

const H = (inicio: string, fin: string) => ({ inicio, fin });

describe('Horario de cada actividad del evento', () => {
    let pg: PGlite;
    let server: Server;
    let base: string;
    let hoyMasUnaSemana: string;
    // Protección CSRF de las rutas con sesión (src/csrf.ts): cada petición lleva el token de su sesión.
    let tokenDe: (cookie: string) => string;

    const pedir = async (metodo: string, ruta: string, cuerpo?: unknown, cookie: string | null = cookieDe('administrador')): Promise<Respuesta> => {
        const r = await fetch(base + ruta, {
            method: metodo,
            headers: { 'content-type': 'application/json', ...(cookie ? { cookie: `${cookie}; pp_csrf=${tokenDe(cookie)}`, 'x-csrf-token': tokenDe(cookie) } : {}) },
            body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo)
        });
        return { status: r.status, json: await r.json() };
    };
    const guardar = (id: number, horarios: unknown) => pedir('PUT', `/api/eventos/${id}/horarios`, { horarios });
    const consultar = (id: number) => pedir('GET', `/api/eventos/${id}/personal?vista=asignados`);

    before(async () => {
        pg = new PGlite();
        await pg.exec(SQL_ESQUEMA);
        await pg.exec(SQL_0011);
        await pg.exec(SQL_0012);
        await pg.exec(SQL_HORARIOS);
        hoyMasUnaSemana = (await uno<{ f: string }>(pg, `select ((now() at time zone 'America/Bogota')::date + 7)::text as f`)).f;

        const express = (await import('express')).default;
        const cookieParser = (await import('cookie-parser')).default;
        const { crearAsignacionesRouter, crearHorariosRouter } = await import('../src/asignaciones/rutas');
        const { protegerCsrf, tokenCsrf } = await import('../src/csrf');
        tokenDe = (cookie) => tokenCsrf(cookie.slice(cookie.indexOf('=') + 1));
        const db = baseDePglite(pg);
        const app = express();
        app.use(express.json());
        app.use(cookieParser());
        app.use(protegerCsrf);
        app.use('/api/eventos/:eventoId/personal', crearAsignacionesRouter(db, SIN_CUENTAS));
        app.use('/api/eventos/:eventoId/horarios', crearHorariosRouter(db));
        app.use((err: Error, _req: unknown, res: { status(n: number): { json(o: unknown): void } }, _next: unknown) => {
            res.status(500).json({ status: 'error', message: err.message });
        });
        server = await new Promise<Server>((resolve) => {
            const s = app.listen(0, () => resolve(s));
        });
        base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });

    after(async () => {
        await new Promise((resolve) => server.close(resolve));
        await pg.close();
    });

    it('sin horarios propios, las tres actividades comparten el horario del evento', async () => {
        const id = await crearEvento(pg, 7, 'Boda', '10:00', '18:00');
        const r = await consultar(id);
        assert.equal(r.status, 200);
        assert.deepEqual(r.json.evento.horarios, { carga: H('10:00', '18:00'), organizacion: H('10:00', '18:00'), desmonte: H('10:00', '18:00') });
        assert.equal(r.json.evento.horaInicio, '10:00');
        assert.equal(r.json.evento.horaFin, '18:00');
    });

    it('un evento sin hora de fin tiene las actividades sin asignar', async () => {
        const id = await crearEvento(pg, 7, 'Cumpleaños', '10:00', null);
        const r = await consultar(id);
        assert.deepEqual(r.json.evento.horarios, { carga: null, organizacion: null, desmonte: null });
    });

    it('guarda el horario de cada actividad y el evento pasa a ir de la primera a la última', async () => {
        const id = await crearEvento(pg, 7, 'Grado', '10:00', '18:00');
        const r = await guardar(id, { carga: H('08:00', '12:00'), organizacion: H('12:00', '16:00'), desmonte: H('22:00', '01:00') });
        assert.equal(r.status, 200, JSON.stringify(r.json));
        assert.equal(r.json.mensaje, 'Se guardaron los horarios del evento.');
        assert.deepEqual(r.json.evento.horarios, { carga: H('08:00', '12:00'), organizacion: H('12:00', '16:00'), desmonte: H('22:00', '01:00') });
        assert.equal(r.json.evento.horaInicio, '08:00');
        assert.equal(r.json.evento.horaFin, '01:00');

        // En la base: momentos completos en hora de Colombia; el desmonte termina al día siguiente
        assert.equal(await horaDe(pg, 'carga_inicio', id), `${hoyMasUnaSemana} 08:00`);
        assert.equal(await horaDe(pg, 'desmonte_inicio', id), `${hoyMasUnaSemana} 22:00`);
        const manana = (await uno<{ f: string }>(pg, `select ($1::date + 1)::text as f`, [hoyMasUnaSemana])).f;
        assert.equal(await horaDe(pg, 'desmonte_fin', id), `${manana} 01:00`);
        assert.equal((await uno(pg, `select to_char(hora_fin, 'HH24:MI') as h from events where id = $1`, [id])).h, '01:00');
        // events.hour (la hora del evento) no se toca
        assert.equal((await uno(pg, `select to_char(hour, 'HH24:MI') as h from events where id = $1`, [id])).h, '10:00');
        // Y la consulta lo lee igual en una petición nueva
        assert.deepEqual((await consultar(id)).json.evento.horarios.desmonte, H('22:00', '01:00'));
    });

    it('una actividad sin asignar queda en null y no cuenta para el tramo del evento', async () => {
        const id = await crearEvento(pg, 7, 'Aniversario', '10:00', '18:00');
        const r = await guardar(id, { carga: H('09:00', '11:00'), organizacion: null, desmonte: H('15:00', '17:00') });
        assert.equal(r.status, 200, JSON.stringify(r.json));
        assert.deepEqual(r.json.evento.horarios, { carga: H('09:00', '11:00'), organizacion: null, desmonte: H('15:00', '17:00') });
        assert.equal(r.json.evento.horaInicio, '09:00');
        assert.equal(r.json.evento.horaFin, '17:00');
        assert.equal(await horaDe(pg, 'organizacion_inicio', id), null);
        // Se puede volver a guardar y a cambiar
        const otra = await guardar(id, { carga: H('09:00', '11:00'), organizacion: H('11:00', '12:00'), desmonte: H('15:00', '17:00') });
        assert.equal(otra.status, 200);
        assert.deepEqual(otra.json.evento.horarios.organizacion, H('11:00', '12:00'));
    });

    it('rechaza lo que no es un horario válido sin guardar nada', async () => {
        const id = await crearEvento(pg, 7, 'Bautizo', '10:00', '18:00');
        const buenos = { carga: H('08:00', '12:00'), organizacion: null, desmonte: null };
        const casos: [string, unknown, number, string][] = [
            ['sin la clave de una actividad', { carga: H('08:00', '12:00'), organizacion: null }, 400, 'SOLICITUD_INVALIDA'],
            ['horas con otro formato', { ...buenos, carga: H('8:00', '12:00') }, 400, 'HORARIO_INVALIDO'],
            ['hora que no existe', { ...buenos, carga: H('08:00', '25:00') }, 400, 'HORARIO_INVALIDO'],
            ['inicio igual al fin', { ...buenos, carga: H('08:00', '08:00') }, 400, 'HORARIO_INVALIDO'],
            ['actividad a medias', { ...buenos, carga: { inicio: '08:00' } }, 400, 'HORARIO_INVALIDO'],
            ['ninguna actividad asignada', { carga: null, organizacion: null, desmonte: null }, 400, 'SIN_HORARIOS'],
            ['más de 24 horas entre la primera y la última', { carga: H('08:00', '07:00'), organizacion: null, desmonte: H('06:00', '05:59') }, 409, 'HORARIO_MUY_LARGO']
        ];
        for (const [nombre, horarios, status, codigo] of casos) {
            const r = await guardar(id, horarios);
            assert.equal(r.status, status, nombre);
            assert.equal(r.json.codigo, codigo, nombre);
        }
        assert.equal(await horaDe(pg, 'carga_inicio', id), null, 'no se guardó nada');
        assert.equal((await pedir('PUT', `/api/eventos/${id}/horarios`, [1, 2])).status, 400);
        assert.equal((await pedir('PUT', `/api/eventos/abc/horarios`, { horarios: buenos })).json.codigo, 'EVENTO_INVALIDO');
    });

    it('solo la administradora, y solo en eventos confirmados, vigentes y existentes', async () => {
        const id = await crearEvento(pg, 7, 'Matrimonio', '10:00', '18:00');
        const horarios = { carga: H('08:00', '12:00'), organizacion: null, desmonte: null };
        assert.equal((await pedir('PUT', `/api/eventos/${id}/horarios`, { horarios }, null)).status, 401);
        assert.equal((await pedir('PUT', `/api/eventos/${id}/horarios`, { horarios }, cookieDe('secretaria'))).status, 403);
        assert.equal((await guardar(999999, horarios)).status, 404);

        await pg.query(`update events set confirmed = false where id = $1`, [id]);
        assert.equal((await guardar(id, horarios)).json.codigo, 'EVENTO_NO_CONFIRMADO');
        await pg.query(`update events set confirmed = true where id = $1`, [id]);

        const pasado = await crearEvento(pg, -10, 'Pasado', '10:00', '18:00');
        const r = await guardar(pasado, horarios);
        assert.equal(r.status, 409);
        assert.equal(r.json.codigo, 'EVENTO_PASADO');
    });

    it('no guarda si el nuevo tramo deja con choque a alguien ya asignado; si no, sí', async () => {
        const id = await crearEvento(pg, 7, 'Congreso', '10:00', '14:00');
        const otro = await crearEvento(pg, 7, 'Concierto', '20:00', '23:00');
        const ana = await crearTrabajador(pg, 'Ana Prueba', '573000000001');
        await pg.query(`insert into event_staff (event_id, profile_id, etapas) values ($1, $2, '{carga}'), ($3, $2, '{carga}')`, [id, ana, otro]);

        // El desmonte hasta las 21:00 se cruza con el Concierto (20:00 a 23:00), donde Ana ya está
        const choque = await guardar(id, { carga: H('10:00', '12:00'), organizacion: null, desmonte: H('19:00', '21:00') });
        assert.equal(choque.status, 409);
        assert.equal(choque.json.codigo, 'PERSONAL_NO_DISPONIBLE');
        assert.equal(choque.json.detalles[0].codigo, 'CAMBIO_HORARIO');
        assert.match(choque.json.detalles[0].mensaje, /«Concierto»/);
        assert.equal(await horaDe(pg, 'carga_inicio', id), null, 'no se guardó nada');
        assert.equal((await uno(pg, `select to_char(hora_fin, 'HH24:MI') as h from events where id = $1`, [id])).h, '14:00');

        // Terminando a las 20:00, justo cuando empieza el Concierto, no hay choque
        const libre = await guardar(id, { carga: H('10:00', '12:00'), organizacion: null, desmonte: H('18:00', '20:00') });
        assert.equal(libre.status, 200, JSON.stringify(libre.json));
        assert.equal(libre.json.evento.horaFin, '20:00');
    });

    it('con horarios por actividad, la hora de fin de una asignación se ignora y no cambia el evento', async () => {
        const id = await crearEvento(pg, 7, 'Fiesta', '10:00', '14:00');
        await guardar(id, { carga: H('09:00', '11:00'), organizacion: null, desmonte: H('15:00', '17:00') });
        const ana = await crearTrabajador(pg, 'Ana Horarios', '573000000002');
        const r = await pedir('POST', `/api/eventos/${id}/personal`, { horaFin: '09:30', etapa: 'carga', personal: [`p:${ana}`] });
        assert.equal(r.status, 200, JSON.stringify(r.json));
        assert.equal(r.json.evento.horaFin, '17:00');
        assert.equal(await horaDe(pg, 'desmonte_fin', id), `${hoyMasUnaSemana} 17:00`);
        assert.equal((await uno(pg, `select to_char(hora_fin, 'HH24:MI') as h from events where id = $1`, [id])).h, '17:00');
        assert.equal(r.json.asignados.length, 1);
    });

    it('los choques con otros eventos usan el tramo de las actividades de ese otro evento', async () => {
        const id = await crearEvento(pg, 7, 'Evento A', '10:00', '12:00');
        const otro = await crearEvento(pg, 7, 'Evento B', '10:00', '12:00');
        // El Evento B, con sus actividades, va de las 15:00 a las 21:00 (su hora_fin de antes ya no manda)
        await guardar(otro, { carga: H('15:00', '17:00'), organizacion: null, desmonte: H('19:00', '21:00') });
        const luis = await crearTrabajador(pg, 'Luis Choque', '573000000003');
        await pg.query(`insert into event_staff (event_id, profile_id, etapas) values ($1, $2, '{carga}')`, [otro, luis]);

        // A las 16:00 chocaría con la Carga del Evento B; a las 11:00 no
        const choca = await pedir('GET', `/api/eventos/${id}/personal?horaFin=16:00`);
        // El evento A empieza a las 10:00: de 10:00 a 16:00 se cruza con las 15:00 del B
        const p = choca.json.personal.find((x: { nombre: string }) => x.nombre === 'Luis Choque');
        assert.equal(p.estado, 'NO_DISPONIBLE');
        assert.match(p.motivos[0].mensaje, /«Evento B»/);
        const libre = await pedir('GET', `/api/eventos/${id}/personal?horaFin=11:00`);
        assert.equal(libre.json.personal.find((x: { nombre: string }) => x.nombre === 'Luis Choque').estado, 'DISPONIBLE');
    });
});
