// Pruebas del directorio de clientes (GET /api/consulta/clientes, /clientes/:id,
// /clientes/:id/registros y /clientes/:id/registros/:cotizacionId).
//
// Montan la ruta real sobre un Postgres embebido (PGlite) con las columnas reales de Supabase
// (test/fixtures/esquema_consulta.sql). No necesitan Docker, internet ni credenciales, y nunca
// tocan la base real.
//
// Ejecutar:  npm run test --workspace apps/server

import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import path from 'node:path';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import cookieParser from 'cookie-parser';
import express from 'express';
import { cifrar, estaCifrado } from '@my-app/db/cifrado';
import type { ClienteFicha, Paginacion, RegistroConsulta, ResumenCliente } from '../src/routes/consulta.routes';

// Clave de prueba para guardar teléfonos y documentos cifrados, como en la base real.
process.env.CLAVE_CIFRADO_DATOS ??= Buffer.alloc(32, 7).toString('base64');

const SQL_ESQUEMA = fs.readFileSync(path.join(__dirname, 'fixtures', 'esquema_consulta.sql'), 'utf8');
const TABLAS = ['users', 'venue', 'transportation', 'quote', 'events'];

interface RespuestaDirectorio {
    clientes: ResumenCliente[];
    paginacion: Paginacion;
    eventos: number;
    cotizaciones: number;
    registrados: number;
}

interface RespuestaRegistros {
    registros: RegistroConsulta[];
    paginacion: Paginacion;
}

interface RespuestaPerfil {
    cliente: ClienteFicha;
    eventos: number;
    cotizaciones: number;
}

let db: PGlite;
let servidor: Server;
let url: string;
let cookieDe: (rol: string) => string;
let tokenDe: (cookie: string) => string;

/** Inserta una fila con las columnas dadas y devuelve su id. */
async function insertar(tabla: string, datos: Record<string, unknown>): Promise<number> {
    const columnas = Object.keys(datos);
    const marcas = columnas.map((_, i) => `$${i + 1}`).join(', ');
    const { rows } = await db.query<{ id: number }>(
        `insert into public.${tabla} (${columnas.join(', ')}) values (${marcas}) returning id`,
        Object.values(datos)
    );
    return Number(rows[0]!.id);
}

const crearCliente = (nombre: string, datos: Record<string, unknown> = {}) =>
    insertar('users', { name: nombre, email: `${nombre.toLowerCase().replace(/\s+/g, '.')}@ejemplo.test`, ...datos });

async function pedir(ruta: string, rol = 'administrador'): Promise<Response> {
    return fetch(`${url}/api/consulta${ruta}`, { headers: { cookie: cookieDe(rol) } });
}

async function json<T>(ruta: string): Promise<T> {
    const res = await pedir(ruta);
    assert.equal(res.status, 200, `${ruta} respondió ${res.status}: ${await res.clone().text()}`);
    return (await res.json()) as T;
}

const directorio = (consulta = '') => json<RespuestaDirectorio>(`/clientes${consulta}`);
const perfil = (id: number | string) => json<RespuestaPerfil>(`/clientes/${id}`);
const registros = (id: number | string, consulta = '') => json<RespuestaRegistros>(`/clientes/${id}/registros${consulta}`);

/** Todos los registros (eventos y cotizaciones sin evento) de un cliente, en orden de fecha ascendente. */
async function todosLosRegistros(id: number | string): Promise<RegistroConsulta[]> {
    const [eventos, cotizaciones] = await Promise.all([
        registros(id, '?tipo=eventos&orden=fecha_asc&porPagina=50'),
        registros(id, '?tipo=cotizaciones&orden=fecha_asc&porPagina=50')
    ]);
    return [...eventos.registros, ...cotizaciones.registros];
}

async function unicoRegistro(id: number): Promise<RegistroConsulta> {
    const lista = await todosLosRegistros(id);
    assert.equal(lista.length, 1);
    return lista[0]!;
}

function filaDe(d: RespuestaDirectorio, nombre: string): ResumenCliente {
    const fila = d.clientes.find((c) => c.nombre === nombre);
    assert.ok(fila, `No aparece el cliente ${nombre}`);
    return fila;
}

/** Hoy en Colombia más `dias`, como YYYY-MM-DD (lo mismo que usa la base para "próximo evento"). */
function diaDesdeHoy(dias: number): string {
    const hoy = new Date(`${new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' })}T00:00:00Z`);
    hoy.setUTCDate(hoy.getUTCDate() + dias);
    return hoy.toISOString().slice(0, 10);
}

before(async () => {
    process.env.JWT_SECRET = 'secreto-solo-para-pruebas';
    // Se importan aquí porque auth.ts exige JWT_SECRET en cuanto se carga.
    const { crearConsultaRouter } = await import('../src/routes/consulta.routes');
    const { signSessionToken, COOKIE_NAME } = await import('../src/auth');

    const { configurarCuentas } = await import('../src/cuentaSesion');
    const ids: Record<string, string> = {
        administrador: '00000000-0000-0000-0000-000000000001',
        secretaria: '00000000-0000-0000-0000-000000000002',
        jefe_logistica: '00000000-0000-0000-0000-000000000003'
    };
    configurarCuentas(async (id) => {
        const rol = Object.keys(ids).find((r) => ids[r] === id);
        return rol ? { rol, nombre: 'Persona de prueba', correo: 'prueba@ejemplo.test', debeCambiarPassword: false } : null;
    });

    cookieDe = (rol) => `${COOKIE_NAME}=${signSessionToken({
        id: ids[rol]!,
        rol: rol as 'administrador',
        nombre: 'Persona de prueba',
        correo: 'prueba@ejemplo.test',
        debeCambiarPassword: false
    })}`;

    db = await PGlite.create();
    await db.exec(SQL_ESQUEMA);

    const app = express();
    const { protegerCsrf, tokenCsrf } = await import('../src/csrf');
    tokenDe = (cookie) => tokenCsrf(cookie.slice(cookie.indexOf('=') + 1));
    app.use(cookieParser());
    app.use(protegerCsrf);
    app.use('/api/consulta', crearConsultaRouter(db));
    await new Promise<void>((resolve) => { servidor = app.listen(0, resolve); });
    url = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
});

after(async () => {
    await new Promise((resolve) => servidor.close(resolve));
    await db.close();
});

beforeEach(async () => {
    await db.exec(`truncate ${TABLAS.map((t) => `public.${t}`).join(', ')} restart identity cascade`);
});

describe('Acceso', () => {
    const RUTAS = ['/clientes', '/clientes/1', '/clientes/1/registros', '/clientes/1/registros/1'];

    for (const ruta of RUTAS) {
        it(`${ruta}: sin sesión o con una sesión inválida responde 401`, async () => {
            assert.equal((await fetch(`${url}/api/consulta${ruta}`)).status, 401);
            const inventada = await fetch(`${url}/api/consulta${ruta}`, { headers: { cookie: 'pp_session=inventada' } });
            assert.equal(inventada.status, 401);
        });

        it(`${ruta}: secretaria y jefe de logística reciben 403`, async () => {
            for (const rol of ['secretaria', 'jefe_logistica']) assert.equal((await pedir(ruta, rol)).status, 403);
        });
    }

    it('la administradora entra', async () => {
        const d = await directorio();
        assert.deepEqual(d.clientes, []);
        assert.deepEqual(d.paginacion, { pagina: 1, porPagina: 25, total: 0, totalPaginas: 1 });
    });
});

describe('Directorio', () => {
    it('lista a todos los clientes, también a los que no tienen cotizaciones', async () => {
        await crearCliente('Sin Cotizaciones', { phone: '3001234567' });
        const conCotizacion = await crearCliente('Con Cotizacion');
        await insertar('quote', { client_id: conCotizacion });

        const d = await directorio();
        assert.deepEqual(filaDe(d, 'Sin Cotizaciones'), {
            id: 1, nombre: 'Sin Cotizaciones', correo: 'sin.cotizaciones@ejemplo.test', telefono: '3001234567',
            eventos: 0, cotizaciones: 0, proximoEvento: null
        });
        assert.equal(filaDe(d, 'Con Cotizacion').cotizaciones, 1);
        assert.equal(d.registrados, 2);
    });

    it('los ordena alfabéticamente sin distinguir tildes ni mayúsculas', async () => {
        for (const nombre of ['Zoe', 'Ñusta', 'Álvaro', 'nora', 'Beto']) await crearCliente(nombre);
        const nombres = (await directorio()).clientes.map((c) => c.nombre);
        assert.deepEqual(nombres, ['Álvaro', 'Beto', 'nora', 'Ñusta', 'Zoe']);
    });

    it('agrupa al final las cotizaciones que no tienen cliente', async () => {
        await crearCliente('Zoe');
        await insertar('quote', { client_id: null });
        const d = await directorio();
        assert.deepEqual(d.clientes.map((c) => [c.id, c.nombre, c.cotizaciones]), [[1, 'Zoe', 0], [null, 'Sin cliente asociado', 1]]);
        assert.equal(d.registrados, 2);
    });

    it('cuenta eventos y cotizaciones sin evento de cada cliente y de todo el resultado', async () => {
        const ana = await crearCliente('Ana');
        const beto = await crearCliente('Beto');
        await insertar('events', { quote_id: await insertar('quote', { client_id: ana }) });
        await insertar('quote', { client_id: ana });
        await insertar('quote', { client_id: beto });

        const d = await directorio();
        assert.deepEqual([filaDe(d, 'Ana').eventos, filaDe(d, 'Ana').cotizaciones], [1, 1]);
        assert.deepEqual([d.eventos, d.cotizaciones], [1, 2]);
    });

    it('el próximo evento es el primero de hoy en adelante; los pasados y las cotizaciones no cuentan', async () => {
        const ana = await crearCliente('Ana');
        await insertar('events', { quote_id: await insertar('quote', { client_id: ana, date: diaDesdeHoy(-3) }) });
        await insertar('events', { quote_id: await insertar('quote', { client_id: ana, date: diaDesdeHoy(20) }) });
        await insertar('events', { quote_id: await insertar('quote', { client_id: ana, date: diaDesdeHoy(0) }) });
        await insertar('quote', { client_id: ana, date: diaDesdeHoy(1) });

        assert.equal(filaDe(await directorio(), 'Ana').proximoEvento, diaDesdeHoy(0));
    });

    it('busca por nombre sin distinguir tildes, mayúsculas ni espacios de más', async () => {
        await crearCliente('María José Pérez');
        await crearCliente('Mario');
        const nombres = async (q: string) => (await directorio(`?nombre=${encodeURIComponent(q)}`)).clientes.map((c) => c.nombre);
        assert.deepEqual(await nombres('  MARIA   jose '), ['María José Pérez']);
        assert.deepEqual(await nombres('mari'), ['María José Pérez', 'Mario']);
        assert.deepEqual(await nombres('100%'), [], 'el % no actúa como comodín');
    });

    it('estado y fecha se exigen sobre un mismo registro y las cifras cuentan solo lo que coincide', async () => {
        const ana = await crearCliente('Ana');
        await crearCliente('Beto');
        await insertar('events', { quote_id: await insertar('quote', { client_id: ana, date: '2026-03-10' }), confirmed: true });
        await insertar('quote', { client_id: ana, date: '2026-04-10' });

        const enAbril = await directorio('?estado=programada&desde=2026-04-01&hasta=2026-04-30');
        assert.deepEqual(enAbril.clientes, [], 'el programado es de marzo y lo de abril no está programado');

        const enMarzo = await directorio('?estado=programada&desde=2026-03-01&hasta=2026-03-31');
        assert.deepEqual(enMarzo.clientes.map((c) => [c.nombre, c.eventos, c.cotizaciones]), [['Ana', 1, 0]]);
        assert.deepEqual([enMarzo.paginacion.total, enMarzo.registrados], [1, 2]);
    });

    it('pagina los clientes y conserva los totales de todo el resultado', async () => {
        for (let i = 1; i <= 30; i++) {
            const id = await crearCliente(`Cliente ${String(i).padStart(2, '0')}`);
            await insertar('quote', { client_id: id });
        }

        const segunda = await directorio('?pagina=2&porPagina=10');
        assert.deepEqual(segunda.paginacion, { pagina: 2, porPagina: 10, total: 30, totalPaginas: 3 });
        assert.deepEqual([segunda.clientes[0]?.nombre, segunda.clientes.length], ['Cliente 11', 10]);
        assert.equal(segunda.cotizaciones, 30);

        const fueraDeRango = await directorio('?pagina=9&porPagina=25');
        assert.equal(fueraDeRango.paginacion.pagina, 2, 'una página que ya no existe devuelve la última');
        assert.equal(fueraDeRango.clientes.length, 5);
    });

    it('rechaza parámetros mal formados con 400', async () => {
        for (const consulta of ['?porPagina=7', '?pagina=0', '?pagina=dos', '?estado=inventado', '?desde=2026-02-30', '?hasta=ayer', '?nombre=a&nombre=b']) {
            assert.equal((await pedir(`/clientes${consulta}`)).status, 400, consulta);
        }
    });
});

describe('Asociación de eventos con su cliente', () => {
    it('un evento con events.client_id nulo queda bajo el cliente de su cotización', async () => {
        const ana = await crearCliente('Ana');
        const otra = await crearCliente('Otra Persona');
        const evento = await insertar('events', { quote_id: await insertar('quote', { client_id: ana }) });

        assert.equal((await unicoRegistro(ana)).evento?.id, evento);
        assert.deepEqual(await todosLosRegistros(otra), []);
    });

    it('si el evento tiene su propio cliente, ese es el que cuenta', async () => {
        const deLaCotizacion = await crearCliente('De La Cotizacion');
        const delEvento = await crearCliente('Del Evento');
        await insertar('events', { quote_id: await insertar('quote', { client_id: deLaCotizacion }), client_id: delEvento });

        assert.equal((await todosLosRegistros(delEvento)).length, 1);
        assert.deepEqual(await todosLosRegistros(deLaCotizacion), []);
        assert.equal(filaDe(await directorio(), 'Del Evento').eventos, 1);
    });

    it('cada cotización sale una sola vez y sin mezclarse entre clientes', async () => {
        const ana = await crearCliente('Ana');
        const beto = await crearCliente('Beto');
        const deAna = await insertar('quote', { client_id: ana });
        await insertar('quote', { client_id: ana });
        const deBeto = await insertar('quote', { client_id: beto });
        await insertar('events', { quote_id: deAna });
        await insertar('events', { quote_id: deBeto });

        assert.equal((await todosLosRegistros(ana)).length, 2);
        assert.deepEqual((await todosLosRegistros(beto)).map((r) => r.cotizacionId), [deBeto]);
    });
});

describe('Perfil del cliente', () => {
    it('devuelve sus datos y cuántos eventos y cotizaciones sin evento tiene', async () => {
        const ana = await crearCliente('Ana', { phone: '3006915749', documento: '1053' });
        await insertar('events', { quote_id: await insertar('quote', { client_id: ana }) });
        await insertar('quote', { client_id: ana });
        await insertar('quote', { client_id: ana });

        assert.deepEqual(await perfil(ana), {
            status: 'ok',
            cliente: { id: ana, nombre: 'Ana', correo: 'ana@ejemplo.test', telefono: '3006915749', documento: '1053' },
            eventos: 1,
            cotizaciones: 2
        });
    });

    it('muestra descifrados el teléfono y el documento que la base guarda cifrados', async () => {
        const ana = await crearCliente('Ana', { phone: cifrar('3006915749'), documento: cifrar('1053') });
        const { rows } = await db.query<{ phone: string; documento: string }>('select phone, documento from users where id = $1', [ana]);
        assert.ok(estaCifrado(rows[0]!.phone) && estaCifrado(rows[0]!.documento), 'la prueba debe partir de datos cifrados');

        assert.deepEqual((await perfil(ana)).cliente, {
            id: ana, nombre: 'Ana', correo: 'ana@ejemplo.test', telefono: '3006915749', documento: '1053'
        });
        assert.equal(filaDe(await directorio(), 'Ana').telefono, '3006915749');
    });

    it('un cliente sin eventos ni cotizaciones tiene cifras en cero', async () => {
        const ana = await crearCliente('Ana');
        const p = await perfil(ana);
        assert.deepEqual([p.eventos, p.cotizaciones], [0, 0]);
        assert.deepEqual((await registros(ana)).registros, []);
    });

    it('un id que no existe o mal formado responde 404', async () => {
        for (const id of ['999', 'abc', '0', '-1', '1.5', '99999999999999999999']) {
            assert.equal((await pedir(`/clientes/${id}`)).status, 404, id);
            assert.equal((await pedir(`/clientes/${id}/registros`)).status, id === '999' ? 200 : 404, id);
        }
    });

    it('el grupo "sin cliente" tiene perfil mientras haya cotizaciones sin cliente', async () => {
        assert.equal((await pedir('/clientes/sin-cliente')).status, 404);
        await insertar('quote', { client_id: null });
        const p = await perfil('sin-cliente');
        assert.deepEqual([p.cliente.id, p.cliente.nombre, p.cotizaciones], [null, 'Sin cliente asociado', 1]);
        assert.equal((await registros('sin-cliente', '?tipo=cotizaciones')).registros.length, 1);
    });
});

describe('Datos de cada registro', () => {
    it('toma del evento lo que tiene y de la cotización lo que le falta', async () => {
        const ana = await crearCliente('Ana');
        const sedeCotizacion = await insertar('venue', { name: 'Sede vieja', city: 'Pereira' });
        const sedeEvento = await insertar('venue', { name: 'Sede nueva', city: 'Manizales' });
        const cotizacion = await insertar('quote', {
            client_id: ana, event_type: 'Grado', date: '2026-12-10', hour: '18:00', venue_id: sedeCotizacion
        });
        await insertar('events', { quote_id: cotizacion, date: '2026-12-24', venue_id: sedeEvento });

        const registro = await unicoRegistro(ana);
        assert.equal(registro.fecha, '2026-12-24');
        assert.equal(registro.hora, '18:00:00');
        assert.equal(registro.tipoEvento, 'Grado');
        assert.equal(registro.lugar, 'Sede nueva');
        assert.equal(registro.ciudad, 'Manizales');
    });

    it('un evento sin fecha ni hora propias usa las de su cotización', async () => {
        const ana = await crearCliente('Ana');
        await insertar('events', { quote_id: await insertar('quote', { client_id: ana, date: '2026-11-20', hour: '20:30' }) });

        const registro = await unicoRegistro(ana);
        assert.equal(registro.fecha, '2026-11-20');
        assert.equal(registro.hora, '20:30:00');
    });

    it('la hora 00:00 de relleno de "finalizar" no se muestra como hora real', async () => {
        const ana = await crearCliente('Ana');
        const cotizacion = await insertar('quote', { client_id: ana, date: '2026-11-20' });
        await insertar('events', { quote_id: cotizacion, date: '2026-11-20', hour: '00:00:00' });

        assert.equal((await unicoRegistro(ana)).hora, null);
    });

    it('si hay hora 00:00 de relleno y la cotización tiene hora, gana la de la cotización', async () => {
        const ana = await crearCliente('Ana');
        await insertar('events', { quote_id: await insertar('quote', { client_id: ana, hour: '15:00' }), hour: '00:00:00' });

        assert.equal((await unicoRegistro(ana)).hora, '15:00:00');
    });

    it('un evento creado de verdad a medianoche conserva su hora', async () => {
        const ana = await crearCliente('Ana');
        await insertar('events', { quote_id: await insertar('quote', { client_id: ana, hour: '00:00:00' }), hour: '00:00:00' });

        assert.equal((await unicoRegistro(ana)).hora, '00:00:00');
    });

    it('un lugar escrito a mano en el evento gana a la sede anterior de la cotización', async () => {
        const ana = await crearCliente('Ana');
        const sede = await insertar('venue', { name: 'Sede anterior', city: 'Pereira' });
        await insertar('events', {
            quote_id: await insertar('quote', { client_id: ana, venue_id: sede }),
            venue_nombre_manual: 'Finca Los Cedros',
            venue_direccion_manual: 'Km 4 vía al Magdalena'
        });

        const registro = await unicoRegistro(ana);
        assert.equal(registro.lugar, 'Finca Los Cedros');
        assert.equal(registro.direccion, 'Km 4 vía al Magdalena');
    });

    it('incluye transporte, total y referencia', async () => {
        const ana = await crearCliente('Ana');
        const transporte = await insertar('transportation', { city: 'Chinchiná', price: 250000 });
        const cotizacion = await insertar('quote', {
            client_id: ana, total: 1750000, transportation_id: transporte, created_at: '2026-06-15T12:00:00Z'
        });

        const registro = await unicoRegistro(ana);
        assert.equal(registro.numeroReferencia, `PL-2026-${String(cotizacion).padStart(4, '0')}`);
        assert.equal(registro.total, 1750000);
        assert.deepEqual(registro.transporte, { ciudad: 'Chinchiná', precio: 250000 });
    });

    it('incluye pagos y contrato del evento, sin exponer el nombre del archivo', async () => {
        const ana = await crearCliente('Ana');
        await insertar('events', {
            quote_id: await insertar('quote', { client_id: ana }),
            initial_payment: true,
            total_paid: 400000,
            contrato_enviado_en: '2026-10-01T15:00:00Z',
            contrato_firmado_nombre: '7-1760000000000.pdf',
            contrato_firmado_subido_en: '2026-10-03T15:00:00Z'
        });

        const { evento } = await unicoRegistro(ana);
        assert.equal(evento?.pagoInicial, true);
        assert.equal(evento?.totalPagado, 400000);
        assert.equal(evento?.tieneContratoFirmado, true);
        assert.ok(!JSON.stringify(evento).includes('1760000000000'));
    });
});

describe('Estado', () => {
    async function estadoDe(cotizacion: Record<string, unknown>, evento?: Record<string, unknown>) {
        const cliente = await crearCliente('Ana');
        const id = await insertar('quote', { client_id: cliente, ...cotizacion });
        if (evento) await insertar('events', { quote_id: id, ...evento });
        return (await unicoRegistro(cliente)).estado;
    }

    it('recibida', async () => assert.equal(await estadoDe({}), 'recibida'));
    it('en revisión', async () => assert.equal(await estadoDe({ estado: 'en_revision' }), 'en_revision'));
    it('cancelada', async () => assert.equal(await estadoDe({ estado: 'cancelada' }), 'cancelada'));
    it('finalizada', async () => assert.equal(await estadoDe({ estado: 'finalizada' }, {}), 'finalizada'));
    it('contrato enviado', async () => {
        assert.equal(await estadoDe({}, { contrato_enviado_en: '2026-10-01T15:00:00Z' }), 'contrato_enviado');
    });
    it('programada', async () => assert.equal(await estadoDe({}, { confirmed: true }), 'programada'));
});

describe('Registros del perfil', () => {
    let ana: number;

    beforeEach(async () => {
        ana = await crearCliente('Ana');
    });

    const tipos = async (consulta: string) => (await registros(ana, consulta)).registros.map((r) => r.tipoEvento);

    it('cada pestaña trae solo lo suyo: eventos o cotizaciones sin evento', async () => {
        await insertar('events', { quote_id: await insertar('quote', { client_id: ana, event_type: 'Boda' }) });
        await insertar('quote', { client_id: ana, event_type: 'Grado' });

        assert.deepEqual(await tipos('?tipo=eventos'), ['Boda']);
        assert.deepEqual(await tipos('?tipo=cotizaciones'), ['Grado']);
        assert.deepEqual(await tipos(''), ['Boda'], 'sin tipo, los eventos');
    });

    it('ordena por fecha (más reciente primero por defecto) y deja al final lo que no tiene fecha', async () => {
        await insertar('quote', { client_id: ana, event_type: 'sin fecha' });
        await insertar('quote', { client_id: ana, event_type: 'tarde', date: '2026-12-01', hour: '20:00' });
        await insertar('quote', { client_id: ana, event_type: 'mañana', date: '2026-12-01', hour: '09:00' });
        await insertar('quote', { client_id: ana, event_type: 'antes', date: '2026-11-01' });

        assert.deepEqual(await tipos('?tipo=cotizaciones'), ['tarde', 'mañana', 'antes', 'sin fecha']);
        assert.deepEqual(await tipos('?tipo=cotizaciones&orden=fecha_asc'), ['antes', 'mañana', 'tarde', 'sin fecha']);
    });

    it('ordena por valor en los dos sentidos', async () => {
        for (const [tipo, total] of [['media', 2000], ['alta', 9000], ['baja', 100]] as const) {
            await insertar('quote', { client_id: ana, event_type: tipo, total });
        }
        assert.deepEqual(await tipos('?tipo=cotizaciones&orden=valor_desc'), ['alta', 'media', 'baja']);
        assert.deepEqual(await tipos('?tipo=cotizaciones&orden=valor_asc'), ['baja', 'media', 'alta']);
    });

    it('busca por referencia o por tipo de evento, sin tildes y con palabras en cualquier orden', async () => {
        const boda = await insertar('quote', { client_id: ana, event_type: 'Boda VIP / Matrimonio', created_at: '2026-05-01T12:00:00Z' });
        await insertar('quote', { client_id: ana, event_type: 'Fiesta de 15 Años Deluxe', created_at: '2026-05-01T12:00:00Z' });
        const buscar = (q: string) => tipos(`?tipo=cotizaciones&buscar=${encodeURIComponent(q)}`);

        assert.deepEqual(await buscar('anos 15'), ['Fiesta de 15 Años Deluxe']);
        assert.deepEqual(await buscar('MATRIMONIO'), ['Boda VIP / Matrimonio']);
        assert.deepEqual(await buscar(`pl-2026-${String(boda).padStart(4, '0')}`), ['Boda VIP / Matrimonio']);
        assert.deepEqual(await buscar('_'), [], 'el _ no actúa como comodín');
    });

    it('combina búsqueda, estado y rango de fechas; sin fecha no entra en un rango', async () => {
        await insertar('quote', { client_id: ana, event_type: 'Grado', estado: 'en_revision', date: '2026-04-10' });
        await insertar('quote', { client_id: ana, event_type: 'Grado', estado: 'recibida', date: '2026-04-11' });
        await insertar('quote', { client_id: ana, event_type: 'Grado', estado: 'en_revision', date: '2026-06-01' });
        await insertar('quote', { client_id: ana, event_type: 'Grado', estado: 'en_revision' });

        const { registros: lista, paginacion } = await registros(ana, '?tipo=cotizaciones&buscar=grado&estado=en_revision&desde=2026-04-01&hasta=2026-04-30');
        assert.deepEqual(lista.map((r) => r.fecha), ['2026-04-10']);
        assert.equal(paginacion.total, 1);
        assert.equal((await registros(ana, '?tipo=cotizaciones&desde=2026-01-01')).paginacion.total, 3);
    });

    it('pagina cientos de registros con totales consistentes', async () => {
        await db.query(`
            insert into quote (client_id, total, event_type, date)
            select $1, g * 1000, 'Evento ' || g, date '2026-01-01' + g
            from generate_series(1, 260) g`, [ana]);

        const primera = await registros(ana, '?tipo=cotizaciones');
        assert.deepEqual(primera.paginacion, { pagina: 1, porPagina: 10, total: 260, totalPaginas: 26 });
        assert.equal(primera.registros[0]?.tipoEvento, 'Evento 260');

        const vistos = new Set<number>();
        for (let pagina = 1; pagina <= 6; pagina++) {
            const { registros: lista } = await registros(ana, `?tipo=cotizaciones&orden=valor_asc&porPagina=50&pagina=${pagina}`);
            lista.forEach((r) => vistos.add(r.cotizacionId));
        }
        assert.equal(vistos.size, 260, 'recorrer las páginas trae cada registro una sola vez');

        const ultima = await registros(ana, '?tipo=cotizaciones&porPagina=25&pagina=99');
        assert.deepEqual([ultima.paginacion.pagina, ultima.registros.length], [11, 10]);
    });

    it('rechaza parámetros mal formados con 400', async () => {
        for (const consulta of ['?tipo=todos', '?orden=nombre', '?porPagina=100', '?estado=borrada', '?desde=10/04/2026']) {
            assert.equal((await pedir(`/clientes/${ana}/registros${consulta}`)).status, 400, consulta);
        }
    });

    it('un registro se consulta solo bajo su propio cliente', async () => {
        const beto = await crearCliente('Beto');
        const cotizacion = await insertar('quote', { client_id: ana, event_type: 'Grado' });

        const { registro } = await json<{ registro: RegistroConsulta }>(`/clientes/${ana}/registros/${cotizacion}`);
        assert.equal(registro.tipoEvento, 'Grado');
        assert.equal((await pedir(`/clientes/${beto}/registros/${cotizacion}`)).status, 404);
        assert.equal((await pedir(`/clientes/${ana}/registros/999`)).status, 404);
        assert.equal((await pedir(`/clientes/${ana}/registros/abc`)).status, 404);
    });
});

describe('Solo lectura', () => {
    let antes: string;
    let ana: number;
    let cotizacion: number;

    const volcado = async () => {
        const partes = await Promise.all(TABLAS.map(async (t) => {
            const { rows } = await db.query(`select * from public.${t} order by id`);
            return [t, rows];
        }));
        return JSON.stringify(partes);
    };

    beforeEach(async () => {
        ana = await crearCliente('Ana');
        cotizacion = await insertar('quote', { client_id: ana, total: 1000 });
        await insertar('events', { quote_id: cotizacion, hour: '00:00:00' });
        antes = await volcado();
    });

    afterEach(async () => {
        assert.equal(await volcado(), antes);
    });

    it('consultar no cambia ninguna fila', async () => {
        await directorio('?estado=finalizada&nombre=ana');
        await perfil(ana);
        await registros(ana, '?buscar=x&orden=valor_desc');
        await json(`/clientes/${ana}/registros/${cotizacion}`);
    });

    it('las rutas no aceptan escrituras', async () => {
        const cookie = cookieDe('administrador');
        const token = tokenDe(cookie); // con la protección CSRF superada, las rutas deben seguir sin existir
        for (const ruta of ['/clientes', `/clientes/${ana}`, `/clientes/${ana}/registros`, `/clientes/${ana}/registros/${cotizacion}`]) {
            for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
                const res = await fetch(`${url}/api/consulta${ruta}`, { method, headers: { cookie: `${cookie}; pp_csrf=${token}`, 'x-csrf-token': token } });
                assert.equal(res.status, 404, `${method} ${ruta} debería no existir`);
            }
        }
    });
});
