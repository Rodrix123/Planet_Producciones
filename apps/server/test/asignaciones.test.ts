// Pruebas de la asignación de personal a eventos confirmados (historia de usuario 2).
//
// Levantan las rutas reales (src/asignaciones/rutas.ts) sobre un Postgres embebido (PGlite) instalado
// con las migraciones reales del proyecto (test/helpers/instalacionProyecto.ts), y simulan Supabase Auth.
// No necesitan internet ni credenciales y nunca tocan la base real. Nombres y celulares son ficticios.
//
// Ejecutar:  npm run test --workspace apps/server

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { after, before, describe, it } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import jwt from 'jsonwebtoken';

// auth.ts exige JWT_SECRET al cargarse: se define antes de importar las rutas (import dinámico).
const JWT_SECRET = 'secreto-solo-para-pruebas-de-asignacion';
process.env.JWT_SECRET = JWT_SECRET;
process.env.CLAVE_CIFRADO_DATOS ??= Buffer.alloc(32, 7).toString('base64');

import type { BaseDeDatos } from '../src/asignaciones/conexion';
import type { CuentasDePersonal } from '../src/asignaciones/servicio';
import { aplicar, rutaDesdeCero } from './helpers/instalacionPersonal';
import { rutaProyectoAntesDe, rutaProyectoDesdeCero } from './helpers/instalacionProyecto';
import {
    cierreDeAsignacion,
    diasQueOcupa,
    intervaloDe,
    minutosDesdeEpoca,
    motivoDelEvento,
    motivosDePersona,
    msHastaElCierre,
    normalizarCelular,
    seSolapan
} from '../src/asignaciones/reglas';
import { configurarCuentas } from '../src/cuentaSesion';
import { cifrar } from '@my-app/db/cifrado';

const RAIZ_REPO = path.resolve(__dirname, '..', '..', '..');
const SQL_MIGRACION = fs.readFileSync(path.join(RAIZ_REPO, 'supabase', 'migrations', '0011_asignacion_personal.sql'), 'utf8');
const SQL_ETAPAS = fs.readFileSync(path.join(RAIZ_REPO, 'supabase', 'migrations', '0012_etapas_personal.sql'), 'utf8');

/**
 * La base completa del proyecto, instalada con las migraciones reales (test/helpers/instalacionProyecto.ts),
 * con los roles del panel que existen en Supabase (son datos: ninguna migración los crea; la 0011 crea "trabajador").
 */
async function migrar(pg: PGlite): Promise<void> {
    await aplicar(pg, rutaProyectoDesdeCero());
    await pg.exec(`insert into public.role (name, description) values
        ('administrador', 'Administradora'), ('secretaria', 'Secretaria'), ('jefe_logistica', 'Jefe de logística')`);
}

/** La base como la de Supabase antes de la migración `archivo`, para probar esa migración. */
async function antesDe(pg: PGlite, archivo: string): Promise<void> {
    await aplicar(pg, rutaProyectoAntesDe(archivo));
}

// ---------------------------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------------------------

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

interface CuentasDePrueba extends CuentasDePersonal {
    fallar: boolean;
    llamadas: number;
    /** Si es 2, cada llamada espera a la otra (máx. 3 s): obliga a que dos solicitudes pasen juntas la validación previa. */
    reunir: number;
}

/** Supabase Auth simulado: escribe en auth.users de la misma base embebida. */
function cuentasSimuladas(pg: PGlite): CuentasDePrueba {
    let enEspera: (() => void)[] = [];
    return {
        fallar: false,
        llamadas: 0,
        reunir: 0,
        async crearUsuario({ telefono, nombre, empleadoId }) {
            this.llamadas += 1;
            if (this.fallar) throw new Error('Supabase no responde');
            if (this.reunir > 1) {
                await new Promise<void>((resolve) => {
                    enEspera.push(resolve);
                    if (enEspera.length >= this.reunir) {
                        enEspera.forEach((r) => r());
                        enEspera = [];
                    } else {
                        setTimeout(resolve, 3000);
                    }
                });
            }
            // Como Supabase: un celular repetido no crea otro usuario
            const { rows } = await pg.query<{ id: string }>(
                `insert into auth.users (phone, raw_user_meta_data)
                 values ($1, jsonb_build_object('full_name', $2::text, 'empleado_id', $3::text))
                 on conflict (phone) do nothing returning id::text as id`,
                [telefono, nombre, empleadoId]
            );
            return rows[0] ? { id: rows[0].id } : { yaExiste: true as const };
        },
        async eliminarUsuario(id) {
            await pg.query('delete from auth.users where id = $1', [id]);
        }
    };
}

// Una cuenta vigente por rol.
const IDS: Record<string, string> = {
    administrador: '00000000-0000-4000-8000-000000000001',
    secretaria: '00000000-0000-4000-8000-000000000002',
    jefe_logistica: '00000000-0000-4000-8000-000000000003',
    trabajador: '00000000-0000-4000-8000-000000000004',
    desarrollador: '00000000-0000-4000-8000-000000000005'
};
configurarCuentas(async (id) => {
    const rol = Object.keys(IDS).find((r) => IDS[r] === id);
    return rol ? { rol, nombre: 'Prueba', correo: 'prueba@ejemplo.test', debeCambiarPassword: false } : null;
});

const cookieDe = (rol: string): string =>
    `pp_session=${jwt.sign({ id: IDS[rol], rol, nombre: 'Prueba', correo: 'prueba@ejemplo.test', debeCambiarPassword: false }, JWT_SECRET)}`;
const COOKIE_ADMIN = cookieDe('administrador');

interface Respuesta {
    status: number;
    json: any;
}

interface Entorno {
    pg: PGlite;
    cuentas: ReturnType<typeof cuentasSimuladas>;
    server: Server;
    pedir(metodo: string, ruta: string, cuerpo?: unknown, cookie?: string | null): Promise<Respuesta>;
    cerrar(): Promise<void>;
}

async function levantar(pg: PGlite): Promise<Entorno> {
    const express = (await import('express')).default;
    const cookieParser = (await import('cookie-parser')).default;
    const { crearAsignacionesRouter } = await import('../src/asignaciones/rutas');
    const cuentas = cuentasSimuladas(pg);
    const app = express();
    app.use(express.json());
    const { protegerCsrf, tokenCsrf } = await import('../src/csrf');
    app.use(cookieParser());
    app.use(protegerCsrf);
    app.use('/api/eventos/:eventoId/personal', crearAsignacionesRouter(baseDePglite(pg), cuentas));
    app.use((err: Error, _req: unknown, res: { status(n: number): { json(o: unknown): void } }, _next: unknown) => {
        res.status(500).json({ status: 'error', message: err.message });
    });
    const server = await new Promise<Server>((resolve) => {
        const s = app.listen(0, () => resolve(s));
    });
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    return {
        pg,
        cuentas,
        server,
        async pedir(metodo, ruta, cuerpo, cookie = COOKIE_ADMIN) {
            const token = cookie ? tokenCsrf(cookie.slice(cookie.indexOf('=') + 1)) : '';
            const r = await fetch(base + ruta, {
                method: metodo,
                headers: { 'content-type': 'application/json', ...(cookie ? { cookie: `${cookie}; pp_csrf=${token}`, 'x-csrf-token': token } : {}) },
                body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo)
            });
            return { status: r.status, json: await r.json() };
        },
        async cerrar() {
            await new Promise((resolve) => server.close(resolve));
        }
    };
}

async function uno<T = any>(pg: PGlite, sql: string, params: unknown[] = []): Promise<T> {
    const { rows } = await pg.query<T>(sql, params);
    assert.equal(rows.length, 1, `Se esperaba 1 fila de: ${sql}`);
    return rows[0];
}

const contar = async (pg: PGlite, sql: string, params: unknown[] = []): Promise<number> =>
    Number((await uno<{ n: number }>(pg, `select count(*)::int as n from (${sql}) x`, params)).n);

interface DatosEvento {
    nombre: string;
    dias: number;
    hora?: string | null; // hora de la cotización (el evento no tiene hora propia desde la Fase 2)
    horaFin?: string | null;
    confirmado?: boolean;
    estado?: string;
}

/** Crea cotización + evento; la fecha es relativa a hoy en Colombia. Devuelve el id del evento. */
async function crearEvento(pg: PGlite, d: DatosEvento): Promise<number> {
    const { id: quoteId } = await uno<{ id: number }>(
        pg,
        `insert into quote (estado, event_type, date, hour, venue_nombre_manual)
         values ($1, $2, (now() at time zone 'America/Bogota')::date + $3::int, $4::time, 'Salón de pruebas')
         returning id`,
        [d.estado ?? 'finalizada', d.nombre, d.dias, d.hora ?? null]
    );
    const { id } = await uno<{ id: number }>(
        pg,
        `insert into events (quote_id, confirmed, hora_fin) values ($1, $2, $3::time) returning id`,
        [quoteId, d.confirmado ?? true, d.horaFin ?? null]
    );
    return Number(id);
}

async function crearCuenta(pg: PGlite, nombre: string, rol: string, telefono: string | null): Promise<string> {
    const { id } = await uno<{ id: string }>(pg, `insert into auth.users (phone) values ($1) returning id::text as id`, [telefono]);
    await pg.query(
        `insert into profiles (id, role_id, nombre) values ($1, (select id from role where name = $2), $3)`,
        [id, rol, nombre]
    );
    return id;
}

async function crearEmpleado(pg: PGlite, nombre: string, tipo: string, telefono: string | null, activo = true): Promise<string> {
    const { id } = await uno<{ id: string }>(
        pg,
        `insert into empleados (nombre, telefono, tipo_contrato, activo) values ($1, $2, $3, $4) returning id::text as id`,
        // El celular se guarda cifrado, como en producción: la nómina se cruza con las cuentas en el servidor.
        [nombre, cifrar(telefono), tipo, activo]
    );
    return id;
}

const persona = (r: Respuesta, nombre: string) => {
    const p = r.json.personal.find((x: { nombre: string }) => x.nombre === nombre);
    assert.ok(p, `No aparece ${nombre} en el personal`);
    return p;
};

// ---------------------------------------------------------------------------------------------
// Reglas puras
// ---------------------------------------------------------------------------------------------

describe('Reglas de horario', () => {
    it('un evento cuya hora de fin es menor que la de inicio termina al día siguiente', () => {
        const noche = intervaloDe('2026-11-20', '20:00', '02:00')!;
        assert.equal(noche.hasta - noche.desde, 6 * 60);
        assert.deepEqual(diasQueOcupa(noche), ['2026-11-20', '2026-11-21']);
        assert.deepEqual(diasQueOcupa(intervaloDe('2026-11-20', '08:00', '12:00')!), ['2026-11-20']);
        // terminar justo a medianoche no ocupa el día siguiente
        assert.deepEqual(diasQueOcupa(intervaloDe('2026-11-20', '18:00', '00:00')!), ['2026-11-20']);
    });

    it('sin datos completos o con inicio igual a fin no hay intervalo', () => {
        assert.equal(intervaloDe('2026-11-20', '18:00', '18:00'), null);
        assert.equal(intervaloDe(null, '18:00', '20:00'), null);
        assert.equal(intervaloDe('2026-11-20', null, '20:00'), null);
        assert.equal(intervaloDe('2026-11-20', '18:00', '25:00'), null);
    });

    it('terminar a la hora en que empieza el otro no es choque; cruzarse sí', () => {
        const a = intervaloDe('2026-11-20', '18:00', '23:00')!;
        assert.equal(seSolapan(a, intervaloDe('2026-11-20', '23:00', '01:00')!), false);
        assert.equal(seSolapan(a, intervaloDe('2026-11-20', '22:59', '23:30')!), true);
        assert.equal(seSolapan(a, intervaloDe('2026-11-20', '19:00', '20:00')!), true); // contenido
        assert.equal(seSolapan(intervaloDe('2026-11-20', '23:00', '02:00')!, intervaloDe('2026-11-21', '01:00', '05:00')!), true);
    });

    it('el evento debe estar confirmado, vigente, sin cancelar y con fecha y hora', () => {
        const base = { confirmado: true, cancelado: false, fecha: '2026-11-20', horaInicio: '18:00', horaFin: null, ahora: minutosDesdeEpoca('2026-11-15', '10:00') };
        assert.equal(motivoDelEvento(base), null);
        assert.equal(motivoDelEvento({ ...base, confirmado: false })?.codigo, 'EVENTO_NO_CONFIRMADO');
        assert.equal(motivoDelEvento({ ...base, cancelado: true })?.codigo, 'EVENTO_CANCELADO');
        assert.equal(motivoDelEvento({ ...base, fecha: null })?.codigo, 'EVENTO_SIN_FECHA');
        assert.equal(motivoDelEvento({ ...base, ahora: minutosDesdeEpoca('2026-11-21', '00:00') })?.codigo, 'EVENTO_PASADO');
        assert.equal(motivoDelEvento({ ...base, horaInicio: null })?.codigo, 'EVENTO_SIN_HORA');
    });

    describe('cierre de la asignación: cuando termina el evento (la última actividad)', () => {
        // El ejemplo de la historia de usuario: termina el 12 de noviembre a las 8:00 p. m.
        const evento = { confirmado: true, cancelado: false, fecha: '2026-11-12', horaInicio: '18:00', horaFin: '20:00' };
        const en = (fecha: string, hora: string, segundos = 0) => minutosDesdeEpoca(fecha, hora) + segundos / 60;
        const motivoEn = (ahora: number, datos: Partial<typeof evento> = {}) => motivoDelEvento({ ...evento, ...datos, ahora })?.codigo ?? null;

        it('permite asignar antes y durante el evento, hasta el último segundo', () => {
            assert.equal(motivoEn(en('2026-11-10', '09:00')), null); // futuro
            assert.equal(motivoEn(en('2026-11-12', '19:00')), null); // en curso
            assert.equal(motivoEn(en('2026-11-12', '19:59')), null);
            assert.equal(motivoEn(en('2026-11-12', '19:59', 59)), null); // 1 segundo antes del fin
        });

        it('bloquea desde la hora exacta en que termina y después, con un mensaje que lo explica', () => {
            assert.equal(motivoEn(en('2026-11-12', '20:00')), 'EVENTO_PASADO');
            assert.equal(motivoEn(en('2026-11-13', '00:30')), 'EVENTO_PASADO');
            assert.equal(motivoEn(en('2026-11-14', '10:00')), 'EVENTO_PASADO');
            assert.equal(motivoDelEvento({ ...evento, ahora: en('2026-11-12', '20:00') })?.mensaje,
                'La asignación de personal está cerrada para este evento: ya terminó.');
        });

        it('usa el fin real: un evento que pasa la medianoche cierra a su fin al día siguiente', () => {
            const trasnocho = { horaInicio: '22:00', horaFin: '03:00' }; // termina el 13 a las 3:00 a. m.
            assert.equal(cierreDeAsignacion('2026-11-12', '22:00', '03:00'), en('2026-11-13', '03:00'));
            assert.equal(motivoEn(en('2026-11-13', '01:00'), trasnocho), null); // en curso al día siguiente
            assert.equal(motivoEn(en('2026-11-13', '02:59'), trasnocho), null);
            assert.equal(motivoEn(en('2026-11-13', '03:00'), trasnocho), 'EVENTO_PASADO');
        });

        it('no se basa solo en la fecha: un evento de la madrugada se cierra el mismo día', () => {
            const madrugada = { horaInicio: '05:00', horaFin: '07:00' };
            assert.equal(motivoEn(en('2026-11-12', '06:59'), madrugada), null);
            assert.equal(motivoEn(en('2026-11-12', '07:00'), madrugada), 'EVENTO_PASADO');
        });

        it('sin hora de fin no supone una duración: se puede asignar mientras dure el día del evento', () => {
            for (const datos of [{ horaFin: null }, { horaFin: '18:00' } /* igual al inicio: duración desconocida */]) {
                assert.equal(motivoEn(en('2026-11-12', '23:59', 59), datos), null);
                assert.equal(motivoEn(en('2026-11-13', '00:00'), datos), 'EVENTO_PASADO');
            }
            assert.equal(motivoDelEvento({ ...evento, horaFin: null, ahora: en('2026-11-13', '00:00') })?.mensaje,
                'La asignación de personal está cerrada para este evento: su fecha ya pasó.');
            assert.equal(cierreDeAsignacion(null, '18:00', '20:00'), null);
        });

        it('calcula cuánto falta para el cierre (0 si ya pasó, null sin fecha)', () => {
            const cierre = cierreDeAsignacion('2026-11-12', '18:00', '20:00');
            assert.equal(msHastaElCierre(cierre, en('2026-11-12', '19:00')), 60 * 60 * 1000);
            const unSegundo = msHastaElCierre(cierre, en('2026-11-12', '19:59', 59)) as number;
            assert.ok(unSegundo >= 1000 && unSegundo <= 1001, String(unSegundo)); // los segundos son una fracción: ±1 ms
            assert.equal(msHastaElCierre(cierre, en('2026-11-12', '20:00')), 0);
            assert.equal(msHastaElCierre(cierre, en('2026-11-13', '08:00')), 0);
            assert.equal(msHastaElCierre(null, en('2026-11-12', '19:00')), null);
        });
    });

    it('detecta choques, horarios incompletos el mismo día y días no disponibles', () => {
        const evento = { fecha: '2026-11-20', intervalo: intervaloDe('2026-11-20', '18:00', '23:00')! };
        const otro = { eventoId: 9, nombreEvento: 'Concierto', fecha: '2026-11-20', horaInicio: '20:00', horaFin: '23:30' };
        assert.deepEqual(motivosDePersona(evento, [otro], []).map((m) => m.codigo), ['SOLAPE']);
        assert.match(motivosDePersona(evento, [otro], [])[0].mensaje, /«Concierto»/);
        assert.deepEqual(motivosDePersona(evento, [{ ...otro, horaFin: null }], []).map((m) => m.codigo), ['HORARIO_DESCONOCIDO']);
        assert.deepEqual(motivosDePersona(evento, [{ ...otro, fecha: '2026-11-22', horaFin: null }], []), []);
        assert.deepEqual(motivosDePersona(evento, [], ['2026-11-20']).map((m) => m.codigo), ['DIA_NO_DISPONIBLE']);
        assert.deepEqual(motivosDePersona(evento, [], ['2026-11-21']), []);
    });

    it('los días no disponibles salen en orden cronológico aunque lleguen desordenados', () => {
        // Un evento que pasa de medianoche ocupa dos días.
        const evento = { fecha: '2026-11-20', intervalo: intervaloDe('2026-11-20', '22:00', '02:00')! };
        assert.deepEqual(motivosDePersona(evento, [], ['2026-11-21', '2026-11-20']).map((m) => m.mensaje), [
            'Marcó el 20 de noviembre como día no disponible.',
            'Marcó el 21 de noviembre como día no disponible.'
        ]);
    });

    it('normaliza celulares colombianos al formato de auth.users', () => {
        assert.equal(normalizarCelular('300 000 0003'), '573000000003');
        assert.equal(normalizarCelular('+57 300-000-0003'), '573000000003');
        assert.equal(normalizarCelular('573000000003'), '573000000003');
        assert.equal(normalizarCelular('123'), null);
        assert.equal(normalizarCelular(null), null);
    });
});

// ---------------------------------------------------------------------------------------------
// Migración 0011
// ---------------------------------------------------------------------------------------------

describe('Migración 0011', () => {
    it('agrega el rol trabajador y events.hora_fin, y se puede ejecutar dos veces', async () => {
        const pg = await PGlite.create();
        await antesDe(pg, '0011_asignacion_personal.sql');
        await pg.exec(SQL_MIGRACION);
        await pg.exec(SQL_MIGRACION);
        assert.equal(await contar(pg, `select 1 from role where name = 'trabajador'`), 1);
        const columna = await uno(pg, `select data_type, is_nullable from information_schema.columns
            where table_schema = 'public' and table_name = 'events' and column_name = 'hora_fin'`);
        assert.deepEqual(columna, { data_type: 'time without time zone', is_nullable: 'YES' });
        await pg.close();
    });

    it('se detiene sin cambiar nada si event_staff no tiene las columnas de WhatsApp (0010)', async () => {
        const pg = await PGlite.create();
        await antesDe(pg, '0011_asignacion_personal.sql');
        await pg.exec('alter table event_staff drop column estado_respuesta cascade');
        await assert.rejects(pg.exec(SQL_MIGRACION), /Aplica primero la migración 0010/);
        assert.equal(await contar(pg, `select 1 from role where name = 'trabajador'`), 0);
        await pg.close();
    });
});

describe('Migración 0012 (etapas)', () => {
    it('agrega event_staff.etapas sin tocar las asignaciones existentes y se puede ejecutar dos veces', async () => {
        const pg = await PGlite.create();
        await antesDe(pg, '0012_etapas_personal.sql'); // ya incluye la 0011
        const evento = await crearEvento(pg, { nombre: 'Boda', dias: 5, hora: '18:00', horaFin: '23:00' });
        const perfilId = await crearCuenta(pg, 'Ana Torres', 'trabajador', '573000000003');
        await pg.query('insert into event_staff (event_id, profile_id) values ($1, $2)', [evento, perfilId]);
        await pg.exec(SQL_ETAPAS);
        await pg.exec(SQL_ETAPAS);
        const columna = await uno(pg, `select data_type, is_nullable from information_schema.columns
            where table_schema = 'public' and table_name = 'event_staff' and column_name = 'etapas'`);
        assert.deepEqual(columna, { data_type: 'ARRAY', is_nullable: 'YES' });
        assert.deepEqual(await uno(pg, 'select etapas from event_staff'), { etapas: null }); // queda "sin etapa"
        await pg.close();
    });

    it('solo admite carga, organizacion y desmonte, sin repetir y sin listas vacías', async () => {
        const pg = await PGlite.create();
        await migrar(pg);
        const evento = await crearEvento(pg, { nombre: 'Boda', dias: 5, hora: '18:00', horaFin: '23:00' });
        const perfilId = await crearCuenta(pg, 'Ana Torres', 'trabajador', '573000000003');
        await pg.query(`insert into event_staff (event_id, profile_id, etapas) values ($1, $2, '{carga,desmonte}')`, [evento, perfilId]);
        const poner = (valor: string | null) => pg.query('update event_staff set etapas = $1::text[]', [valor]);
        await poner('{carga,organizacion,desmonte}');
        await poner(null);
        for (const invalido of ['{montaje}', '{}', '{carga,carga}', '{carga,organizacion,desmonte,carga}']) {
            await assert.rejects(poner(invalido), (err: { code?: string }) => err.code === '23514', invalido);
        }
        await pg.close();
    });
});

// ---------------------------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------------------------

describe('API de asignación de personal', () => {
    let e: Entorno;
    const ev: Record<string, number> = {};
    const perfil: Record<string, string> = {};
    const empleado: Record<string, string> = {};

    before(async () => {
        const pg = await PGlite.create();
        await migrar(pg);

        // Cuentas existentes: dos de ellas son personas de la nómina (mismo celular)
        perfil.admin = await crearCuenta(pg, 'Ada Administradora', 'administrador', null);
        perfil.sara = await crearCuenta(pg, 'Sara Secretaria', 'secretaria', '573000000001');
        perfil.jaime = await crearCuenta(pg, 'Jaime Jefe', 'jefe_logistica', '573000000002');
        // Trabajadores con cuenta que no están en la nómina (flujo de WhatsApp)
        perfil.diego = await crearCuenta(pg, 'Diego Trabajador', 'trabajador', '573000000007');
        perfil.elena = await crearCuenta(pg, 'Elena Trabajadora', 'trabajador', '573000000008');
        perfil.fabio = await crearCuenta(pg, 'Fabio Trabajador', 'trabajador', '573000000009');
        // Salió de la nómina pero conserva su cuenta: no debe aparecer
        perfil.ignacio = await crearCuenta(pg, 'Ignacio Inactivo', 'trabajador', '573000000006');

        empleado.sara = await crearEmpleado(pg, 'Sara Secretaria', 'con_contrato', '300 000 0001');
        empleado.jaime = await crearEmpleado(pg, 'Jaime Jefe', 'con_contrato', '+57 300 000 0002');
        empleado.ana = await crearEmpleado(pg, 'Ana Torres', 'con_contrato', '3000000003');
        empleado.bruno = await crearEmpleado(pg, 'Bruno Díaz', 'freelance_fijo', '573000000004');
        empleado.carla = await crearEmpleado(pg, 'Carla Ruiz', 'freelance_no_fijo', '300-000-0005');
        empleado.sinCelular = await crearEmpleado(pg, 'Samuel Sin Celular', 'freelance_no_fijo', null);
        empleado.ignacio = await crearEmpleado(pg, 'Ignacio Inactivo', 'con_contrato', '3000000006', false);

        ev.boda = await crearEvento(pg, { nombre: 'Boda', dias: 10, hora: '18:00' }); // sin hora de fin
        ev.concierto = await crearEvento(pg, { nombre: 'Concierto', dias: 10, hora: '20:00', horaFin: '23:30' });
        ev.desayuno = await crearEvento(pg, { nombre: 'Desayuno', dias: 10, hora: '08:00', horaFin: '12:00' });
        ev.trasnocho = await crearEvento(pg, { nombre: 'Trasnocho', dias: 10, hora: '23:00', horaFin: '02:00' });
        ev.madrugada = await crearEvento(pg, { nombre: 'Madrugada', dias: 11, hora: '01:00', horaFin: '05:00' });
        ev.feria = await crearEvento(pg, { nombre: 'Feria', dias: 11, hora: '10:00', confirmado: false });
        ev.pasado = await crearEvento(pg, { nombre: 'Pasado', dias: -3, hora: '10:00', horaFin: '12:00' });
        ev.cancelado = await crearEvento(pg, { nombre: 'Cancelado', dias: 12, hora: '10:00', estado: 'cancelada' });
        ev.sinHora = await crearEvento(pg, { nombre: 'Sin hora', dias: 13, hora: null });
        ev.congreso = await crearEvento(pg, { nombre: 'Congreso', dias: 14, hora: '13:00', horaFin: '15:00' });
        ev.feriaWhatsapp = await crearEvento(pg, { nombre: 'Feria WhatsApp', dias: 14, hora: '09:00' });
        ev.gala = await crearEvento(pg, { nombre: 'Gala', dias: 15, hora: '18:00' });

        // WhatsApp: Diego confirmó Feria WhatsApp de 10:00 a 14:00 (su horario sale de la convocatoria)
        const conv = await uno<{ id: string }>(pg,
            // Enviada: la 0010 exige que tenga la hora en que empezó el envío.
            `insert into convocatorias (event_id, hora_inicio, hora_fin, estado, envio_iniciado_en) values ($1, '10:00', '14:00', 'ENVIADA', now()) returning id::text as id`,
            [ev.feriaWhatsapp]);
        // Enviado: la 0010 exige el id del mensaje de WhatsApp y la hora del envío.
        await pg.query(`insert into event_staff (event_id, profile_id, convocatoria_id, estado_respuesta, estado_envio, respondido_en, wa_message_id, enviado_en)
                        values ($1, $2, $3, 'CONFIRMADO', 'ENVIADO', now(), 'wamid.prueba-1', now())`, [ev.feriaWhatsapp, perfil.diego, conv.id]);
        // En la Gala: Elena no ha respondido, Fabio rechazó y Diego confirmó
        const convGala = await uno<{ id: string }>(pg,
            `insert into convocatorias (event_id, hora_inicio, hora_fin, estado, envio_iniciado_en) values ($1, '18:00', '22:00', 'ENVIADA', now()) returning id::text as id`,
            [ev.gala]);
        await pg.query(`insert into event_staff (event_id, profile_id, convocatoria_id, estado_respuesta, estado_envio, respondido_en, wa_message_id, enviado_en) values
                        ($1, $2, $5, 'PENDIENTE', 'ENVIADO', null, 'wamid.prueba-2', now()),
                        ($1, $3, $5, 'RECHAZADO', 'ENVIADO', now(), 'wamid.prueba-3', now()),
                        ($1, $4, $5, 'CONFIRMADO', 'ENVIADO', now(), 'wamid.prueba-4', now())`,
            [ev.gala, perfil.elena, perfil.fabio, perfil.diego, convGala.id]);

        // Jaime marcó como no disponible el día de la Boda
        await pg.query(`insert into unavailability_users (id_user, date) values ($1, (now() at time zone 'America/Bogota')::date + 10)`, [perfil.jaime]);

        e = await levantar(pg);
    });

    after(async () => {
        await e.cerrar();
        await e.pg.close();
    });

    it('exige sesión de administradora', async () => {
        assert.equal((await e.pedir('GET', `/api/eventos/${ev.boda}/personal`, undefined, null)).status, 401);
        assert.equal((await e.pedir('GET', `/api/eventos/${ev.boda}/personal`, undefined, cookieDe('secretaria'))).status, 403);
    });

    it('consulta el evento confirmado y el personal (nómina activa + trabajadores), sin hora de fin aún', async () => {
        const r = await e.pedir('GET', `/api/eventos/${ev.boda}/personal`);
        assert.equal(r.status, 200);
        assert.equal(r.json.evento.nombre, 'Boda');
        assert.equal(r.json.evento.horaInicio, '18:00'); // de la cotización
        assert.equal(r.json.evento.asignable, true);
        assert.equal(r.json.horaFinEvaluada, null);
        const nombres = r.json.personal.map((p: { nombre: string }) => p.nombre);
        assert.deepEqual(nombres, ['Ana Torres', 'Bruno Díaz', 'Carla Ruiz', 'Diego Trabajador', 'Elena Trabajadora',
            'Fabio Trabajador', 'Jaime Jefe', 'Samuel Sin Celular', 'Sara Secretaria']);
        assert.equal(persona(r, 'Sara Secretaria').clave, `p:${perfil.sara}`); // reutiliza su cuenta
        assert.equal(persona(r, 'Ana Torres').clave, `e:${empleado.ana}`); // aún sin cuenta
        // El tipo de contrato viaja con su código real (para el filtro) y su etiqueta
        assert.deepEqual([persona(r, 'Bruno Díaz').tipoContrato, persona(r, 'Bruno Díaz').detalle], ['freelance_fijo', 'Freelance fijo']);
        assert.deepEqual([persona(r, 'Diego Trabajador').tipoContrato, persona(r, 'Diego Trabajador').detalle], [null, 'Personal de eventos']);
        assert.equal(persona(r, 'Ana Torres').estado, 'SIN_COMPROBAR');
        assert.equal(persona(r, 'Samuel Sin Celular').estado, 'SIN_CELULAR');
        assert.equal(r.json.personal.some((p: { seleccionable: boolean }) => p.seleccionable), false);
    });

    it('con la hora de fin propuesta calcula la disponibilidad', async () => {
        const r = await e.pedir('GET', `/api/eventos/${ev.boda}/personal?horaFin=23:00`);
        assert.equal(r.status, 200);
        assert.equal(r.json.horaFinEvaluada, '23:00');
        assert.equal(persona(r, 'Ana Torres').estado, 'DISPONIBLE');
        assert.equal(persona(r, 'Jaime Jefe').estado, 'NO_DISPONIBLE');
        assert.equal(persona(r, 'Jaime Jefe').motivos[0].codigo, 'DIA_NO_DISPONIBLE');
        assert.equal((await e.pedir('GET', `/api/eventos/${ev.boda}/personal?horaFin=18:00`)).status, 400);
        assert.equal((await e.pedir('GET', `/api/eventos/${ev.boda}/personal?horaFin=tarde`)).status, 400);
    });

    it('asigna una persona: crea su cuenta, guarda la hora de fin y la fila de event_staff', async () => {
        const r = await e.pedir('POST', `/api/eventos/${ev.boda}/personal`, { horaFin: '23:00', etapa: 'organizacion', personal: [`e:${empleado.ana}`] });
        assert.equal(r.status, 200, JSON.stringify(r.json));
        assert.equal(r.json.mensaje, 'Se asignó 1 persona a Organización.');
        assert.equal(r.json.cuentasCreadas, 1);
        assert.deepEqual(r.json.asignados.map((a: { nombre: string }) => a.nombre), ['Ana Torres']);
        assert.equal(r.json.asignados[0].origen, 'manual');
        assert.equal(r.json.evento.horaFin, '23:00');

        const cuenta = await uno(e.pg, `select p.id::text as id, r.name as rol, p.nombre, u.phone, u.email,
                u.raw_user_meta_data->>'empleado_id' as empleado_id
              from auth.users u join profiles p on p.id = u.id join role r on r.id = p.role_id where u.phone = '573000000003'`);
        assert.deepEqual({ ...cuenta, id: undefined }, { id: undefined, rol: 'trabajador', nombre: 'Ana Torres', phone: '573000000003', email: null, empleado_id: empleado.ana });
        perfil.ana = cuenta.id;
        const fila = await uno(e.pg, `select convocatoria_id, estado_respuesta from event_staff where event_id = $1`, [ev.boda]);
        assert.deepEqual(fila, { convocatoria_id: null, estado_respuesta: null });
    });

    it('asigna varias personas a la vez (con y sin cuenta previa)', async () => {
        const r = await e.pedir('POST', `/api/eventos/${ev.boda}/personal`, {
            horaFin: '23:00',
            etapa: 'organizacion',
            personal: [`e:${empleado.bruno}`, `p:${perfil.sara}`, `p:${perfil.diego}`]
        });
        assert.equal(r.status, 200, JSON.stringify(r.json));
        assert.equal(r.json.mensaje, 'Se asignaron 3 personas a Organización.');
        assert.equal(r.json.cuentasCreadas, 1);
        assert.deepEqual(r.json.asignados.map((a: { nombre: string }) => a.nombre),
            ['Ana Torres', 'Bruno Díaz', 'Diego Trabajador', 'Sara Secretaria']);
        // Cada asignado trae el tipo de contrato de su ficha de la nómina (enlazada por el celular)
        assert.deepEqual(r.json.asignados.map((a: { tipoContrato: string | null }) => a.tipoContrato),
            ['con_contrato', 'freelance_fijo', null, 'con_contrato']);
        perfil.bruno =(await uno(e.pg, `select id::text as id from auth.users where phone = '573000000004'`)).id;
        // Sara conserva su cuenta y su rol
        assert.equal((await uno(e.pg, `select r.name from profiles p join role r on r.id = p.role_id where p.id = $1`, [perfil.sara])).name, 'secretaria');
    });

    it('no asigna personal a eventos no confirmados, pasados, cancelados, sin hora o inexistentes', async () => {
        const antes = { filas: await contar(e.pg, 'select 1 from event_staff'), usuarios: await contar(e.pg, 'select 1 from auth.users') };
        const casos: [number, string, number][] = [
            [ev.feria, 'EVENTO_NO_CONFIRMADO', 409],
            [ev.pasado, 'EVENTO_PASADO', 409],
            [ev.cancelado, 'EVENTO_CANCELADO', 409],
            [ev.sinHora, 'EVENTO_SIN_HORA', 409],
            [999999, 'EVENTO_NO_ENCONTRADO', 404]
        ];
        for (const [id, codigo, status] of casos) {
            const r = await e.pedir('POST', `/api/eventos/${id}/personal`, { horaFin: '23:00', etapa: 'organizacion', personal: [`e:${empleado.carla}`] });
            assert.equal(r.status, status, `${codigo}: ${JSON.stringify(r.json)}`);
            assert.equal(r.json.codigo, codigo);
        }
        assert.equal((await e.pedir('POST', '/api/eventos/abc/personal', { horaFin: '23:00', personal: [] })).status, 400);
        // La consulta sí muestra el motivo para que la pantalla lo explique
        const g = await e.pedir('GET', `/api/eventos/${ev.feria}/personal`);
        assert.equal(g.json.evento.asignable, false);
        assert.equal(g.json.evento.motivo.codigo, 'EVENTO_NO_CONFIRMADO');
        assert.deepEqual(g.json.personal, []);
        assert.equal(await contar(e.pg, 'select 1 from event_staff'), antes.filas);
        assert.equal(await contar(e.pg, 'select 1 from auth.users'), antes.usuarios);
    });

    it('evita duplicados y es todo o nada: si alguien ya está, no guarda a nadie ni crea cuentas', async () => {
        const usuarios = await contar(e.pg, 'select 1 from auth.users');
        // e:<Ana> es la clave vieja de antes de crearle la cuenta: igual se reconoce
        for (const clave of [`p:${perfil.ana}`, `e:${empleado.ana}`]) {
            const r = await e.pedir('POST', `/api/eventos/${ev.boda}/personal`, { horaFin: '23:00', etapa: 'organizacion', personal: [clave, `e:${empleado.carla}`] });
            assert.equal(r.status, 409);
            assert.equal(r.json.codigo, 'PERSONAL_NO_DISPONIBLE');
            assert.match(r.json.message, /^No se guardó ninguna asignación\./);
            assert.deepEqual(r.json.detalles.map((p: { codigo: string }) => p.codigo), ['YA_EN_ETAPA']);
        }
        assert.equal(await contar(e.pg, 'select 1 from event_staff where event_id = $1', [ev.boda]), 4);
        assert.equal(await contar(e.pg, 'select 1 from auth.users'), usuarios); // Carla sigue sin cuenta
        // La misma persona dos veces en una solicitud se cuenta una vez
        const r = await e.pedir('POST', `/api/eventos/${ev.desayuno}/personal`, { horaFin: '12:00', etapa: 'organizacion', personal: [`p:${perfil.ana}`, `p:${perfil.ana}`] });
        assert.equal(r.status, 200, JSON.stringify(r.json));
        assert.equal(r.json.mensaje, 'Se asignó 1 persona a Organización.');
    });

    it('detecta choques de horario, incluso con eventos que terminan al día siguiente', async () => {
        // Ana está en la Boda (18:00-23:00): el Concierto (20:00-23:30) se cruza
        const choque = await e.pedir('POST', `/api/eventos/${ev.concierto}/personal`, { horaFin: '23:30', etapa: 'organizacion', personal: [`p:${perfil.ana}`] });
        assert.equal(choque.status, 409);
        assert.equal(choque.json.detalles[0].codigo, 'SOLAPE');
        assert.match(choque.json.message, /Ana Torres: Ya está asignado a «Boda»/);
        // La pantalla lo ve antes de intentar
        assert.equal(persona(await e.pedir('GET', `/api/eventos/${ev.concierto}/personal`), 'Ana Torres').estado, 'NO_DISPONIBLE');
        // Trasnocho empieza a las 23:00, justo cuando termina la Boda: no es choque
        const contiguo = await e.pedir('POST', `/api/eventos/${ev.trasnocho}/personal`, { horaFin: '02:00', etapa: 'organizacion', personal: [`p:${perfil.ana}`] });
        assert.equal(contiguo.status, 200, JSON.stringify(contiguo.json));
        assert.equal(contiguo.json.terminaAlDiaSiguiente, true);
        // Trasnocho termina a las 02:00 del día siguiente: la Madrugada (01:00-05:00) se cruza
        const madrugada = await e.pedir('POST', `/api/eventos/${ev.madrugada}/personal`, { horaFin: '05:00', etapa: 'organizacion', personal: [`p:${perfil.ana}`] });
        assert.equal(madrugada.status, 409);
        assert.match(madrugada.json.message, /«Trasnocho»/);
    });

    it('usa el horario de la convocatoria de WhatsApp para quien confirmó por ese medio', async () => {
        // Diego confirmó la Feria WhatsApp de 10:00 a 14:00; el Congreso es de 13:00 a 15:00
        const r = await e.pedir('POST', `/api/eventos/${ev.congreso}/personal`, { horaFin: '15:00', etapa: 'organizacion', personal: [`p:${perfil.diego}`] });
        assert.equal(r.status, 409);
        assert.match(r.json.message, /«Feria WhatsApp»/);
    });

    it('trata las convocatorias pendientes y rechazadas de WhatsApp sin contarlas como asignaciones', async () => {
        const r = await e.pedir('GET', `/api/eventos/${ev.gala}/personal?horaFin=23:00`);
        assert.equal(r.status, 200);
        assert.deepEqual(r.json.asignados.map((a: { nombre: string; origen: string; puedeQuitarse: boolean }) => [a.nombre, a.origen, a.puedeQuitarse]),
            [['Diego Trabajador', 'whatsapp', false]]);
        assert.equal(r.json.asignados[0].horaFin, '22:00'); // de su convocatoria
        assert.equal(persona(r, 'Elena Trabajadora').estado, 'CONVOCADO');
        assert.equal(persona(r, 'Fabio Trabajador').estado, 'RECHAZO_WHATSAPP');
        const pendiente = await e.pedir('POST', `/api/eventos/${ev.gala}/personal`, { horaFin: '23:00', etapa: 'organizacion', personal: [`p:${perfil.elena}`] });
        assert.equal(pendiente.status, 409);
        assert.equal(pendiente.json.detalles[0].codigo, 'YA_CONVOCADO');
        const quitar = await e.pedir('DELETE', `/api/eventos/${ev.gala}/personal/${perfil.diego}`);
        assert.equal(quitar.status, 409);
        assert.equal(quitar.json.codigo, 'ORIGEN_WHATSAPP');
    });

    it('no ofrece ni acepta a quien salió de la nómina, aunque conserve su cuenta de trabajador', async () => {
        const r = await e.pedir('POST', `/api/eventos/${ev.desayuno}/personal`, { horaFin: '12:00', etapa: 'organizacion', personal: [`p:${perfil.ignacio}`] });
        assert.equal(r.status, 409);
        assert.equal(r.json.detalles[0].codigo, 'NO_ENCONTRADO');
        assert.equal(r.json.detalles[0].nombre, 'Persona');
    });

    it('no cambia la hora de fin si deja con choque a alguien ya asignado; si no, la guarda', async () => {
        // Ana está en la Boda y en el Trasnocho (desde las 23:00): alargar la Boda hasta 23:30 choca
        const largo = await e.pedir('POST', `/api/eventos/${ev.boda}/personal`, { horaFin: '23:30', personal: [] });
        assert.equal(largo.status, 409);
        assert.equal(largo.json.detalles[0].codigo, 'CAMBIO_HORARIO');
        assert.equal((await uno(e.pg, `select to_char(hora_fin, 'HH24:MI') as h from events where id = $1`, [ev.boda])).h, '23:00');
        // Sin cambios ni personas no hay nada que guardar
        assert.equal((await e.pedir('POST', `/api/eventos/${ev.boda}/personal`, { horaFin: '23:00', personal: [] })).status, 400);
        const corto = await e.pedir('POST', `/api/eventos/${ev.boda}/personal`, { horaFin: '22:00', personal: [] });
        assert.equal(corto.status, 200, JSON.stringify(corto.json));
        assert.equal(corto.json.mensaje, 'Se guardó la hora de finalización del evento.');
        assert.equal(corto.json.evento.horaFin, '22:00');
    });

    it('si Supabase no crea la cuenta, no asigna a nadie', async () => {
        e.cuentas.fallar = true;
        try {
            const r = await e.pedir('POST', `/api/eventos/${ev.desayuno}/personal`, { horaFin: '12:00', etapa: 'organizacion', personal: [`e:${empleado.carla}`, `p:${perfil.sara}`] });
            assert.equal(r.status, 502);
            assert.equal(r.json.codigo, 'CUENTA_NO_CREADA');
            assert.equal(await contar(e.pg, 'select 1 from event_staff where event_id = $1 and profile_id = $2', [ev.desayuno, perfil.sara]), 0);
            assert.equal(await contar(e.pg, `select 1 from auth.users where phone = '573000000005'`), 0);
        } finally {
            e.cuentas.fallar = false;
        }
    });

    it('dos asignaciones simultáneas que chocan: solo una se guarda', async () => {
        // Carla (sin cuenta) a la Boda (18:00-22:00) y al Concierto (20:00-23:30) a la vez. Las dos
        // pasan la validación previa (ninguna ve a la otra) y se esperan al crear la cuenta: la que
        // guarda segunda debe descubrir el choque dentro de su transacción.
        e.cuentas.llamadas = 0;
        e.cuentas.reunir = 2;
        let a: Respuesta;
        let b: Respuesta;
        try {
            [a, b] = await Promise.all([
                e.pedir('POST', `/api/eventos/${ev.boda}/personal`, { horaFin: '22:00', etapa: 'organizacion', personal: [`e:${empleado.carla}`] }),
                e.pedir('POST', `/api/eventos/${ev.concierto}/personal`, { horaFin: '23:30', etapa: 'organizacion', personal: [`e:${empleado.carla}`] })
            ]);
        } finally {
            e.cuentas.reunir = 0;
        }
        assert.equal(e.cuentas.llamadas, 2, 'las dos solicitudes debían pasar juntas la validación previa');
        assert.deepEqual([a.status, b.status].sort(), [200, 409], `${JSON.stringify(a.json)} ${JSON.stringify(b.json)}`);
        assert.equal(await contar(e.pg, `select 1 from auth.users where phone = '573000000005'`), 1); // una sola cuenta
        assert.equal(await contar(e.pg, `select 1 from event_staff s join auth.users u on u.id = s.profile_id where u.phone = '573000000005'`), 1);
    });

    it('quita a una persona asignada a mano y la deja disponible otra vez', async () => {
        const r = await e.pedir('DELETE', `/api/eventos/${ev.boda}/personal/${perfil.bruno}`);
        assert.equal(r.status, 200, JSON.stringify(r.json));
        assert.equal(r.json.mensaje, 'Se quitó a Bruno Díaz del evento.');
        assert.equal(r.json.asignados.some((a: { nombre: string }) => a.nombre === 'Bruno Díaz'), false);
        assert.equal(persona(r, 'Bruno Díaz').estado, 'DISPONIBLE');
        assert.equal((await e.pedir('DELETE', `/api/eventos/${ev.boda}/personal/${perfil.bruno}`)).json.codigo, 'NO_ASIGNADO');
        assert.equal((await e.pedir('DELETE', `/api/eventos/${ev.boda}/personal/no-es-un-id`)).status, 400);
        assert.equal((await e.pedir('DELETE', `/api/eventos/${ev.pasado}/personal/${perfil.ana}`)).json.codigo, 'EVENTO_PASADO');
    });

    it('organiza por etapas: una persona puede estar en varias, pero no dos veces en la misma', async () => {
        // Ana ya está en Organización; Bruno salió del evento en la prueba anterior
        const r = await e.pedir('POST', `/api/eventos/${ev.boda}/personal`, { horaFin: '22:00', etapa: 'carga', personal: [`p:${perfil.ana}`, `p:${perfil.bruno}`] });
        assert.equal(r.status, 200, JSON.stringify(r.json));
        assert.equal(r.json.mensaje, 'Se asignaron 2 personas a Carga.');
        const etapasDe = (resp: Respuesta, nombre: string) => resp.json.asignados.find((a: { nombre: string }) => a.nombre === nombre)?.etapas;
        assert.deepEqual(etapasDe(r, 'Ana Torres'), ['carga', 'organizacion']); // siempre en el orden de las etapas
        assert.deepEqual(etapasDe(r, 'Bruno Díaz'), ['carga']);
        assert.deepEqual(await uno(e.pg, 'select etapas from event_staff where event_id = $1 and profile_id = $2', [ev.boda, perfil.ana]), { etapas: ['carga', 'organizacion'] });

        const repetida = await e.pedir('POST', `/api/eventos/${ev.boda}/personal`, { horaFin: '22:00', etapa: 'carga', personal: [`p:${perfil.ana}`] });
        assert.equal(repetida.status, 409);
        assert.equal(repetida.json.detalles[0].codigo, 'YA_EN_ETAPA');
        assert.match(repetida.json.message, /Ana Torres: Ya está en Carga\./);

        const ana = persona(await e.pedir('GET', `/api/eventos/${ev.boda}/personal`), 'Ana Torres');
        assert.deepEqual([ana.estado, ana.seleccionable, ana.etapas], ['ASIGNADO', true, ['carga', 'organizacion']]);
    });

    it('quitar de una etapa conserva las demás; quitar la última saca a la persona del evento', async () => {
        const base = `/api/eventos/${ev.boda}/personal`;
        const r = await e.pedir('DELETE', `${base}/${perfil.ana}?etapa=organizacion`);
        assert.equal(r.status, 200, JSON.stringify(r.json));
        assert.equal(r.json.mensaje, 'Se quitó a Ana Torres de Organización.');
        assert.deepEqual(r.json.asignados.find((a: { nombre: string }) => a.nombre === 'Ana Torres').etapas, ['carga']);
        assert.equal((await e.pedir('DELETE', `${base}/${perfil.ana}?etapa=organizacion`)).json.codigo, 'NO_EN_ETAPA');
        assert.equal((await e.pedir('DELETE', `${base}/${perfil.ana}?etapa=montaje`)).json.codigo, 'ETAPA_INVALIDA');

        const ultima = await e.pedir('DELETE', `${base}/${perfil.bruno}?etapa=carga`);
        assert.equal(ultima.json.mensaje, 'Se quitó a Bruno Díaz del evento.');
        assert.equal(await contar(e.pg, 'select 1 from event_staff where event_id = $1 and profile_id = $2', [ev.boda, perfil.bruno]), 0);
    });

    it('las asignaciones sin etapa (anteriores o de WhatsApp) se muestran sin etapa y se les puede dar una', async () => {
        // Como las 10 de la Gala real: asignada antes de que existieran las etapas
        await e.pg.query('insert into event_staff (event_id, profile_id) values ($1, $2)', [ev.congreso, perfil.sara]);
        const resumen = await e.pedir('GET', `/api/eventos/${ev.congreso}/personal?vista=asignados`);
        assert.equal(resumen.status, 200);
        assert.deepEqual(resumen.json.asignados.map((a: { nombre: string; etapas: unknown }) => [a.nombre, a.etapas]), [['Sara Secretaria', null]]);
        assert.deepEqual(resumen.json.personal, []); // la vista resumida no calcula disponibilidad
        const conEtapa = await e.pedir('POST', `/api/eventos/${ev.congreso}/personal`, { horaFin: '15:00', etapa: 'desmonte', personal: [`p:${perfil.sara}`] });
        assert.equal(conEtapa.status, 200, JSON.stringify(conEtapa.json));
        assert.equal(conEtapa.json.mensaje, 'Se asignó 1 persona a Desmonte.');
        assert.deepEqual(conEtapa.json.asignados[0].etapas, ['desmonte']);

        // Diego confirmó la Gala por WhatsApp: se le da etapa y, al quitársela, sigue asignado sin etapa
        const gala = `/api/eventos/${ev.gala}/personal`;
        const carga = await e.pedir('POST', gala, { horaFin: '23:00', etapa: 'carga', personal: [`p:${perfil.diego}`] });
        assert.equal(carga.status, 200, JSON.stringify(carga.json));
        const diego = () => carga.json.asignados.find((a: { nombre: string }) => a.nombre === 'Diego Trabajador');
        assert.deepEqual([diego().origen, diego().etapas], ['whatsapp', ['carga']]);
        const sinEtapa = await e.pedir('DELETE', `${gala}/${perfil.diego}?etapa=carga`);
        assert.equal(sinEtapa.json.mensaje, 'Se quitó a Diego Trabajador de Carga.');
        assert.deepEqual(sinEtapa.json.asignados.find((a: { nombre: string }) => a.nombre === 'Diego Trabajador').etapas, null);
        assert.equal(await contar(e.pg, 'select 1 from event_staff where event_id = $1 and profile_id = $2', [ev.gala, perfil.diego]), 1);
    });

    it('rechaza solicitudes mal formadas', async () => {
        const ruta = `/api/eventos/${ev.desayuno}/personal`;
        assert.equal((await e.pedir('POST', ruta, { horaFin: '12:00', personal: [`p:${perfil.sara}`] })).json.codigo, 'ETAPA_INVALIDA');
        assert.equal((await e.pedir('POST', ruta, { horaFin: '12:00', etapa: 'montaje', personal: [`p:${perfil.sara}`] })).json.codigo, 'ETAPA_INVALIDA');
        assert.equal((await e.pedir('POST', ruta, { personal: [`p:${perfil.sara}`] })).json.codigo, 'HORA_FIN_INVALIDA');
        assert.equal((await e.pedir('POST', ruta, { horaFin: '8pm', personal: [] })).json.codigo, 'HORA_FIN_INVALIDA');
        assert.equal((await e.pedir('POST', ruta, { horaFin: '12:00', etapa: 'organizacion', personal: ['x:123'] })).json.codigo, 'PERSONA_INVALIDA');
        assert.equal((await e.pedir('POST', ruta, { horaFin: '12:00', personal: 'todos' })).json.codigo, 'SOLICITUD_INVALIDA');
        assert.equal((await e.pedir('POST', ruta, { horaFin: '08:00', etapa: 'organizacion', personal: [`p:${perfil.sara}`] })).json.codigo, 'HORA_FIN_INVALIDA');
    });
});

describe('API: la asignación se cierra cuando termina el evento', () => {
    let e: Entorno;
    const ev: Record<string, number> = {};
    const perfil: Record<string, string> = {};
    const HORA_MS = 60 * 60 * 1000;

    /**
     * Evento confirmado cuyo inicio y fin están a esas horas de este momento (negativas = en el pasado),
     * en la hora de Colombia. Si el fin cae al día siguiente, la hora de fin queda menor que la de inicio.
     */
    async function eventoRelativo(pg: PGlite, nombre: string, inicioHoras: number, finHoras: number): Promise<number> {
        const { id } = await uno<{ id: number }>(
            pg,
            `with t as (select now() at time zone 'America/Bogota' + make_interval(hours => $2::int) as inicio,
                               now() at time zone 'America/Bogota' + make_interval(hours => $3::int) as fin),
                  q as (insert into quote (estado, event_type, date, hour, venue_nombre_manual)
                        select 'finalizada', $1, inicio::date, inicio::time, 'Salón de pruebas' from t
                        returning id)
             insert into events (quote_id, confirmed, hora_fin)
             select q.id, true, t.fin::time from q, t
             returning id`,
            [nombre, inicioHoras, finHoras]
        );
        return Number(id);
    }

    const pedirEvento = async (id: number) => (await e.pedir('GET', `/api/eventos/${id}/personal?vista=asignados`)).json;

    before(async () => {
        const pg = await PGlite.create();
        await migrar(pg);
        ev.futuro = await eventoRelativo(pg, 'Futuro', 48, 50);
        ev.enCurso = await eventoRelativo(pg, 'En curso', -1, 2);
        ev.terminado = await eventoRelativo(pg, 'Terminó hace 1 hora', -3, -1);
        perfil.ana = await crearCuenta(pg, 'Ana Torres', 'trabajador', '573000000003');
        perfil.bruno = await crearCuenta(pg, 'Bruno Díaz', 'trabajador', '573000000004');
        // Bruno trabajó en el desmonte del evento que ya terminó
        await pg.query(`insert into event_staff (event_id, profile_id, etapas) values ($1, $2, '{desmonte}')`, [ev.terminado, perfil.bruno]);
        e = await levantar(pg);
    });

    after(async () => {
        await e.cerrar();
        await e.pg.close();
    });

    it('permite asignar a un evento futuro y a uno en curso', async () => {
        const esperado: [number, number][] = [[ev.futuro, 50 * HORA_MS], [ev.enCurso, 2 * HORA_MS]];
        for (const [id, falta] of esperado) {
            const { evento } = await pedirEvento(id);
            assert.equal(evento.asignable, true, evento.nombre);
            assert.equal(evento.motivo, null);
            // Las horas se guardan sin segundos: el cierre puede llegar hasta un minuto antes
            assert.ok(evento.asignacionCierraEnMs > falta - 2 * 60_000 && evento.asignacionCierraEnMs <= falta, `${evento.nombre}: ${evento.asignacionCierraEnMs}`);
            const r = await e.pedir('POST', `/api/eventos/${id}/personal`, { horaFin: evento.horaFin, etapa: 'organizacion', personal: [`p:${perfil.ana}`] });
            assert.equal(r.status, 200, `${evento.nombre}: ${JSON.stringify(r.json)}`);
        }
    });

    it('una vez terminado no deja asignar ni quitar por la API, y el evento se sigue consultando', async () => {
        const consulta = await pedirEvento(ev.terminado);
        assert.equal(consulta.evento.asignable, false);
        assert.equal(consulta.evento.motivo.codigo, 'EVENTO_PASADO');
        assert.equal(consulta.evento.motivo.mensaje, 'La asignación de personal está cerrada para este evento: ya terminó.');
        assert.equal(consulta.evento.asignacionCierraEnMs, 0);
        assert.deepEqual(consulta.asignados.map((a: { nombre: string; etapas: string[] }) => [a.nombre, a.etapas]), [['Bruno Díaz', ['desmonte']]]);
        assert.equal((await e.pedir('GET', `/api/eventos/${ev.terminado}/personal`)).status, 200);

        const antes = await e.pg.query('select profile_id::text, etapas from event_staff where event_id = $1', [ev.terminado]);
        const horaFin = consulta.evento.horaFin;
        const intentos: [string, string, unknown?][] = [
            ['POST', `/api/eventos/${ev.terminado}/personal`, { horaFin, etapa: 'organizacion', personal: [`p:${perfil.ana}`] }],
            ['POST', `/api/eventos/${ev.terminado}/personal`, { horaFin: horaFin === '23:00' ? '23:30' : '23:00', personal: [] }], // solo la hora de fin
            ['DELETE', `/api/eventos/${ev.terminado}/personal/${perfil.bruno}`],
            ['DELETE', `/api/eventos/${ev.terminado}/personal/${perfil.bruno}?etapa=desmonte`]
        ];
        for (const [metodo, ruta, cuerpo] of intentos) {
            const r = await e.pedir(metodo, ruta, cuerpo);
            assert.equal(r.status, 409, `${metodo} ${ruta}: ${JSON.stringify(r.json)}`);
            assert.equal(r.json.codigo, 'EVENTO_PASADO');
        }
        const despues = await e.pg.query('select profile_id::text, etapas from event_staff where event_id = $1', [ev.terminado]);
        assert.deepEqual(despues.rows, antes.rows);
        assert.equal((await pedirEvento(ev.terminado)).evento.horaFin, horaFin);
    });
});

describe('Persistencia y base sin migrar', () => {
    it('las asignaciones siguen ahí después de cerrar y reabrir la base', async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asignacion-'));
        try {
            let pg = await PGlite.create(dir);
            await migrar(pg);
            const id = await crearEvento(pg, { nombre: 'Aniversario', dias: 5, hora: '19:00' });
            const empleadoId = await crearEmpleado(pg, 'Lina Prueba', 'con_contrato', '3000000010');
            let entorno = await levantar(pg);
            const r = await entorno.pedir('POST', `/api/eventos/${id}/personal`, { horaFin: '23:00', etapa: 'organizacion', personal: [`e:${empleadoId}`] });
            assert.equal(r.status, 200, JSON.stringify(r.json));
            await entorno.cerrar();
            await pg.close();

            pg = await PGlite.create(dir);
            entorno = await levantar(pg);
            const g = await entorno.pedir('GET', `/api/eventos/${id}/personal`);
            assert.deepEqual(g.json.asignados.map((a: { nombre: string }) => a.nombre), ['Lina Prueba']);
            assert.equal(g.json.evento.horaFin, '23:00');
            await entorno.cerrar();
            await pg.close();
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    it('sin la migración 0011 responde 503 con instrucciones en vez de un error genérico', async () => {
        const pg = await PGlite.create();
        await antesDe(pg, '0011_asignacion_personal.sql');
        const id = await (async () => {
            const { id: q } = await uno<{ id: number }>(pg, `insert into quote (event_type, date, hour) values ('Boda', (now() at time zone 'America/Bogota')::date + 3, '18:00') returning id`);
            return Number((await uno<{ id: number }>(pg, `insert into events (quote_id, confirmed) values ($1, true) returning id`, [q])).id);
        })();
        const entorno = await levantar(pg);
        const r = await entorno.pedir('GET', `/api/eventos/${id}/personal`);
        assert.equal(r.status, 503);
        assert.equal(r.json.codigo, 'FALTA_MIGRACION');
        assert.match(r.json.message, /0011_asignacion_personal\.sql/);
        await entorno.cerrar();
        await pg.close();
    });
});

describe('Menú de eventos (listarEventos)', () => {
    it('el bloque "Personal" muestra solo asignaciones manuales y confirmadas por WhatsApp', async () => {
        const { listarEventos } = await import('@my-app/db/eventos');
        const fila = {
            id: 1, confirmed: true, initial_payment: false, total_paid: 0, contrato_enviado_en: null, contrato_firmado_subido_en: null,
            quote: null,
            event_staff: [
                { profile_id: 'm', estado_respuesta: null },
                { profile_id: 'p', estado_respuesta: 'PENDIENTE' },
                { profile_id: 'c', estado_respuesta: 'CONFIRMADO' },
                { profile_id: 'r', estado_respuesta: 'RECHAZADO' }
            ]
        };
        const usuarios = [['m', 'Zoe Manual'], ['p', 'Pedro Pendiente'], ['c', 'Carlos Confirmado'], ['r', 'Rita Rechazo']]
            .map(([id, nombre]) => ({ id, email: null, user_metadata: { full_name: nombre } }));
        const supabaseFalso = {
            from: () => ({ select: async () => ({ data: [fila], error: null }) }),
            auth: { admin: { listUsers: async () => ({ data: { users: usuarios }, error: null }) } }
        } as unknown as Parameters<typeof listarEventos>[0];
        const { eventos } = await listarEventos(supabaseFalso);
        assert.deepEqual(eventos[0].personal, ['Carlos Confirmado', 'Zoe Manual']);
    });
});

// ---------------------------------------------------------------------------------------------
// Regresiones de la consolidación de la base (docs/base-de-datos/modulo-personal.md): el módulo
// funciona sobre una base instalada con la ruta documentada (los archivos reales de las
// migraciones, incluidas la 0013 y la 0014), no sobre una réplica escrita a mano.
// ---------------------------------------------------------------------------------------------

describe('Regresiones sobre una base instalada con la ruta documentada', () => {
    let e: Entorno;
    const ev: Record<string, number> = {};
    const empleado: Record<string, string> = {};

    /**
     * Evento confirmado. El servidor lee fecha y hora de la cotización; esta ruta (solo el módulo de
     * personal, sin la reconciliación ni la Fase 2) todavía exige events.date y events.hour, así que
     * se llenan con lo mismo.
     */
    async function crearEventoInstalado(pg: PGlite, nombre: string, dias: number, hora: string, horaFin: string): Promise<number> {
        const { id: quoteId } = await uno<{ id: number }>(pg,
            `insert into quote (estado, event_type, date, hour) values ('finalizada', $1, (now() at time zone 'America/Bogota')::date + $2::int, $3::time) returning id`,
            [nombre, dias, hora]);
        const { id } = await uno<{ id: number }>(pg,
            `insert into events (quote_id, confirmed, date, hour, hora_fin)
             select id, true, date, hour, $2::time from quote where id = $1 returning id`,
            [quoteId, horaFin]);
        return Number(id);
    }

    const cuentaDe = (telefono: string) =>
        uno<{ id: string; correo: string | null; rol: string | null }>(e.pg,
            `select u.id::text as id, p.correo, r.name as rol
               from auth.users u left join profiles p on p.id = u.id left join role r on r.id = p.role_id
              where u.phone = $1`, [telefono]);
    const cuantas = (telefono: string) =>
        Promise.all([
            contar(e.pg, `select 1 from auth.users where phone = $1`, [telefono]),
            contar(e.pg, `select 1 from profiles p join auth.users u on u.id = p.id where u.phone = $1`, [telefono])
        ]);
    const etapasDe = async (eventoId: number, telefono: string) =>
        (await e.pg.query<{ etapas: string[] }>(
            `select s.etapas from event_staff s join auth.users u on u.id = s.profile_id where s.event_id = $1 and u.phone = $2`,
            [eventoId, telefono])).rows.map((f) => f.etapas);

    before(async () => {
        const pg = await PGlite.create();
        await aplicar(pg, rutaDesdeCero());
        await pg.exec(`insert into role (name) values ('administrador'), ('secretaria'), ('jefe_logistica')`);
        empleado.lucia = await crearEmpleado(pg, 'Lucía Luna', 'freelance_fijo', '3000000201');
        empleado.mario = await crearEmpleado(pg, 'Mario Mora', 'con_contrato', '3000000202');
        empleado.nora = await crearEmpleado(pg, 'Nora Núñez', 'freelance_no_fijo', '3000000203');
        empleado.pablo = await crearEmpleado(pg, 'Pablo Paz', 'con_contrato', '3000000204');
        ev.gala = await crearEventoInstalado(pg, 'Gala', 8, '19:00', '23:00');
        ev.trasnocho = await crearEventoInstalado(pg, 'Trasnocho', 9, '22:00', '03:00'); // termina el día 10
        ev.madrugada = await crearEventoInstalado(pg, 'Madrugada', 10, '01:00', '04:00');
        e = await levantar(pg);
    });

    after(async () => {
        await e.cerrar();
        await e.pg.close();
    });

    it('asigna a una persona de la nómina sin correo: cuenta solo con celular y perfil "trabajador"', async () => {
        const r = await e.pedir('POST', `/api/eventos/${ev.gala}/personal`, { horaFin: '23:00', etapa: 'carga', personal: [`e:${empleado.lucia}`] });
        assert.equal(r.status, 200, JSON.stringify(r.json));
        assert.equal(r.json.cuentasCreadas, 1);
        const cuenta = await cuentaDe('573000000201');
        assert.equal(cuenta.correo, null);
        assert.equal(cuenta.rol, 'trabajador');
        assert.deepEqual(await etapasDe(ev.gala, '573000000201'), [['carga']]);
    });

    it('reintento tras un fallo de Supabase Auth: no deja cuentas ni perfiles a medias', async () => {
        e.cuentas.fallar = true;
        try {
            const r = await e.pedir('POST', `/api/eventos/${ev.gala}/personal`, { horaFin: '23:00', etapa: 'organizacion', personal: [`e:${empleado.mario}`] });
            assert.equal(r.status, 502);
            assert.deepEqual(await cuantas('573000000202'), [0, 0]);
        } finally {
            e.cuentas.fallar = false;
        }
        const r = await e.pedir('POST', `/api/eventos/${ev.gala}/personal`, { horaFin: '23:00', etapa: 'organizacion', personal: [`e:${empleado.mario}`] });
        assert.equal(r.status, 200, JSON.stringify(r.json));
        assert.deepEqual(await cuantas('573000000202'), [1, 1]);
    });

    it('reintento cuando falló el perfil y la cuenta no se pudo deshacer: reutiliza esa cuenta sin duplicarla', async () => {
        await e.pg.exec(`create function falla_perfil_prueba() returns trigger language plpgsql
                             as $$ begin raise exception 'fallo simulado al guardar el perfil'; end $$;
                         create trigger falla_perfil_prueba before insert on profiles for each row execute function falla_perfil_prueba();`);
        const eliminarUsuario = e.cuentas.eliminarUsuario;
        e.cuentas.eliminarUsuario = async () => { throw new Error('Supabase no responde'); };
        try {
            const r = await e.pedir('POST', `/api/eventos/${ev.gala}/personal`, { horaFin: '23:00', etapa: 'desmonte', personal: [`e:${empleado.nora}`] });
            assert.equal(r.status, 500);
            assert.deepEqual(await cuantas('573000000203'), [1, 0]); // quedó la cuenta de Auth, sin perfil
        } finally {
            e.cuentas.eliminarUsuario = eliminarUsuario;
            await e.pg.exec(`drop trigger falla_perfil_prueba on profiles; drop function falla_perfil_prueba();`);
        }
        const huerfana = (await cuentaDe('573000000203')).id;
        const llamadas = e.cuentas.llamadas;
        const r = await e.pedir('POST', `/api/eventos/${ev.gala}/personal`, { horaFin: '23:00', etapa: 'desmonte', personal: [`e:${empleado.nora}`] });
        assert.equal(r.status, 200, JSON.stringify(r.json));
        assert.equal(e.cuentas.llamadas, llamadas, 'no debía pedir otra cuenta a Supabase');
        assert.deepEqual(await cuantas('573000000203'), [1, 1]);
        assert.equal((await cuentaDe('573000000203')).id, huerfana);
    });

    it('dos solicitudes simultáneas para la misma persona sin cuenta: una cuenta, un perfil y las dos etapas', async () => {
        e.cuentas.llamadas = 0;
        e.cuentas.reunir = 2;
        let a: Respuesta;
        let b: Respuesta;
        try {
            [a, b] = await Promise.all([
                e.pedir('POST', `/api/eventos/${ev.gala}/personal`, { horaFin: '23:00', etapa: 'carga', personal: [`e:${empleado.pablo}`] }),
                e.pedir('POST', `/api/eventos/${ev.gala}/personal`, { horaFin: '23:00', etapa: 'organizacion', personal: [`e:${empleado.pablo}`] })
            ]);
        } finally {
            e.cuentas.reunir = 0;
        }
        assert.equal(e.cuentas.llamadas, 2, 'las dos solicitudes debían pasar juntas la validación previa');
        assert.deepEqual([a.status, b.status], [200, 200], `${JSON.stringify(a.json)} ${JSON.stringify(b.json)}`);
        assert.deepEqual(await cuantas('573000000204'), [1, 1]);
        assert.deepEqual(await etapasDe(ev.gala, '573000000204'), [['carga', 'organizacion']]);
    });

    it('cruza la medianoche y varias etapas: detecta el choque con un evento de la madrugada siguiente', async () => {
        const mario = (await cuentaDe('573000000202')).id;
        const madrugada = await e.pedir('POST', `/api/eventos/${ev.madrugada}/personal`, { horaFin: '04:00', etapa: 'carga', personal: [`p:${mario}`] });
        assert.equal(madrugada.status, 200, JSON.stringify(madrugada.json));

        const choque = await e.pedir('POST', `/api/eventos/${ev.trasnocho}/personal`, { horaFin: '03:00', etapa: 'desmonte', personal: [`p:${mario}`] });
        assert.equal(choque.status, 409);
        assert.equal(choque.json.codigo, 'PERSONAL_NO_DISPONIBLE');

        const lucia = (await cuentaDe('573000000201')).id;
        for (const etapa of ['carga', 'desmonte']) {
            const r = await e.pedir('POST', `/api/eventos/${ev.trasnocho}/personal`, { horaFin: '03:00', etapa, personal: [`p:${lucia}`] });
            assert.equal(r.status, 200, JSON.stringify(r.json));
            assert.equal(r.json.terminaAlDiaSiguiente, true);
        }
        assert.deepEqual(await etapasDe(ev.trasnocho, '573000000201'), [['carga', 'desmonte']]);
    });

    // Sin sesión, o con la de una cuenta sin acceso al panel (trabajador, desarrollador), 401; con la de
    // otra cuenta del panel (secretaria, jefe de logística), 403. Ver requireAuth y ROLES_DEL_PANEL.
    it('solo la administradora: sin sesión o sin acceso al panel 401 y con otro rol del panel 403, en todas las rutas', async () => {
        const antes = await contar(e.pg, 'select 1 from event_staff');
        const lucia = (await cuentaDe('573000000201')).id;
        const rutas: [string, string, unknown][] = [
            ['GET', `/api/eventos/${ev.gala}/personal`, undefined],
            ['POST', `/api/eventos/${ev.gala}/personal`, { horaFin: '23:00', etapa: 'desmonte', personal: [`p:${lucia}`] }],
            ['DELETE', `/api/eventos/${ev.gala}/personal/${lucia}`, undefined]
        ];
        for (const [metodo, ruta, cuerpo] of rutas) {
            assert.equal((await e.pedir(metodo, ruta, cuerpo, null)).status, 401, `${metodo} sin sesión`);
            for (const rol of ['secretaria', 'jefe_logistica']) {
                assert.equal((await e.pedir(metodo, ruta, cuerpo, cookieDe(rol))).status, 403, `${metodo} como ${rol}`);
            }
            for (const rol of ['trabajador', 'desarrollador']) {
                assert.equal((await e.pedir(metodo, ruta, cuerpo, cookieDe(rol))).status, 401, `${metodo} como ${rol}`);
            }
        }
        assert.equal(await contar(e.pg, 'select 1 from event_staff'), antes);
    });

    it('no depende de WhatsApp, Meta ni n8n: ni en el código ni en la base', async () => {
        const carpeta = path.join(__dirname, '..', 'src', 'asignaciones');
        for (const archivo of fs.readdirSync(carpeta).filter((a) => a.endsWith('.ts'))) {
            const codigo = fs.readFileSync(path.join(carpeta, archivo), 'utf8');
            for (const [, modulo] of codigo.matchAll(/from\s+['"]([^'"]+)['"]/g)) {
                assert.doesNotMatch(modulo, /whatsapp|meta|n8n|convocatorias/i, `${archivo} importa ${modulo}`);
            }
            assert.doesNotMatch(codigo, /graph\.facebook\.com|process\.env/, `${archivo} no debe llamar a servicios externos ni leer variables de entorno`);
        }
        // Todas las asignaciones de este bloque se hicieron sin ninguna convocatoria ni mensaje
        assert.equal(await contar(e.pg, 'select 1 from convocatorias'), 0);
        assert.equal(await contar(e.pg, 'select 1 from mensajes_whatsapp_entrantes'), 0);
        assert.ok((await contar(e.pg, 'select 1 from event_staff')) >= 5);
    });
});
