// Montaje común de las pruebas de integración: el servidor real (rutas de cotizaciones,
// contratos y logística) sobre un Postgres embebido (PGlite) instalado con las migraciones reales
// del proyecto (test/helpers/instalacionProyecto.ts), con las restricciones y los triggers de
// producción. Nunca toca la base real, no manda correos y guarda los archivos subidos en una
// carpeta temporal.

import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { PGlite, types } from '@electric-sql/pglite';
import { aplicar } from './instalacionPersonal';
import { rutaProyectoDesdeCero } from './instalacionProyecto';

const RAIZ_REPO = path.resolve(__dirname, '..', '..', '..', '..');

export const SQL_MIGRACION = fs.readFileSync(
    path.join(RAIZ_REPO, 'packages', 'db', 'supabase', 'migrations', '20261101120000_datos_del_cliente_en_cotizacion.sql'),
    'utf8'
);
export const SQL_REVERSA = fs.readFileSync(
    path.join(RAIZ_REPO, 'packages', 'db', 'supabase', 'respaldos', '20261101120000_datos_del_cliente_en_cotizacion.revertir.sql'),
    'utf8'
);

export const SQL_CATALOGO = `
    INSERT INTO venue (name, city) VALUES ('Club Campestre', 'Manizales');
    INSERT INTO transportation (city, price) VALUES ('Manizales', 450000), ('Pereira', 600000);
    INSERT INTO inventory (name, type, control_type) VALUES ('Piso', 'PISO', 'select'), ('Espejos', 'ESPEJOS', 'select'), ('Mesas', 'MOBILIARIO', 'qty');
    INSERT INTO inventory_variants (inventory_id, simple_description) VALUES (1, '3D infinito 3 x 3'), (1, '3D infinito 5 x 5'), (2, 'Bola de espejos'), (3, 'Mesa cóctel');
    INSERT INTO "PriceVariants" (id_variant, quantity, price) VALUES (1, 1, 1400000), (2, 1, 3800000), (3, 1, 100000), (3, 8, 600000), (4, 1, 40000);
`;

// Ids del catálogo de prueba
export const PISO_3X3 = 1; // $1.400.000
export const PISO_5X5 = 2; // $3.800.000
export const ESPEJOS = 3; // $100.000 c/u; 8 unidades = $600.000 (tramo exacto)
export const MESA = 4; // $40.000 c/u
export const MANIZALES = 1; // transporte $450.000
export const SEDE = 1;

export const ID_ADMIN = '00000000-0000-0000-0000-0000000000a1';
export const ID_SECRETARIA = '00000000-0000-0000-0000-0000000000b2';
export const ID_LOGISTICA = '00000000-0000-0000-0000-0000000000c3';

/**
 * Las cuentas de las tres sesiones de prueba, como existen en Supabase: usuario de Auth, rol y
 * perfil. Hacen falta porque el historial y las PQRS guardan quién hizo cada cosa con una clave
 * foránea a profiles, y profiles exige su usuario en auth.users.
 */
export const SQL_CUENTAS_DE_SESION = `
    INSERT INTO role (id, name) VALUES (1, 'administrador'), (2, 'secretaria'), (3, 'jefe_logistica');
    SELECT setval(pg_get_serial_sequence('public.role', 'id'), 3);
    INSERT INTO auth.users (id, email) VALUES
        ('${ID_ADMIN}', 'administrador@prueba.co'), ('${ID_SECRETARIA}', 'secretaria@prueba.co'), ('${ID_LOGISTICA}', 'jefe_logistica@prueba.co');
    INSERT INTO profiles (id, role_id, nombre, correo) VALUES
        ('${ID_ADMIN}', 1, 'Maritza', 'administrador@prueba.co'),
        ('${ID_SECRETARIA}', 2, 'Mariana', 'secretaria@prueba.co'),
        ('${ID_LOGISTICA}', 3, 'Andrés', 'jefe_logistica@prueba.co');
`;

export interface CorreoEnviado {
    to?: string;
    cc?: string;
    subject?: string;
    text?: string;
    attachments?: { filename: string; content: Buffer }[];
}

export interface Contexto {
    db: PGlite;
    base: string;
    carpetaSubidas: string;
    tokenAdmin: string;
    tokenSecretaria: string;
    tokenLogistica: string;
    /** Correos que el servidor "envió" (el transporte de nodemailer está sustituido). */
    correos: CorreoEnviado[];
    /** Si es true, el siguiente envío falla (como una caída de Gmail). */
    fallarCorreo: boolean;
    /** Milisegundos que tarda cada envío (para simular un correo lento y probar doble clic). */
    retrasoCorreo: number;
    /** Milisegundos que tarda cada consulta a la base. La real (remota) tarda ~250 ms; con una base
     *  instantánea las carreras entre dos clics casi nunca se producen y las pruebas no las ven. */
    latenciaConsulta: number;
}

export const ctx = {
    correos: [] as CorreoEnviado[],
    fallarCorreo: false,
    retrasoCorreo: 0,
    latenciaConsulta: 8
} as Contexto;

let servidor: http.Server;
let calcularToken: (sesion: string) => string;

/** Las cabeceras que manda la web con una sesión: las dos cookies y el token contra CSRF. */
export function cabecerasDeSesion(token: string | null): Record<string, string> {
    if (!token) return {};
    const csrf = calcularToken(token);
    return { cookie: `pp_session=${token}; pp_csrf=${csrf}`, 'x-csrf-token': csrf };
}

export async function crearBase(): Promise<PGlite> {
    // Igual que db.ts: las fechas llegan como texto AAAA-MM-DD, no como objetos Date.
    return PGlite.create({ parsers: { [types.DATE]: (v: string) => v } });
}

/**
 * Sustituye a pg.Pool por un adaptador sobre PGlite. PGlite tiene una sola conexión, así que se
 * serializa el acceso: quien abre una transacción (connect) la tiene entera para sí, igual que
 * ocurre con una conexión propia del pool real.
 */
function instalarPoolFalso(): void {
    const pg = require('pg');
    const ejecutar = async (text: string, params: unknown[] = []) => {
        if (ctx.latenciaConsulta) await new Promise((r) => setTimeout(r, ctx.latenciaConsulta));
        const r = await ctx.db.query(text, params);
        return { rows: r.rows, rowCount: r.affectedRows ?? r.rows.length };
    };
    class PoolFalso {
        private cola: Promise<void> = Promise.resolve();
        on(): this { return this; } // el pool real avisa de errores de conexiones ociosas; aquí no hay conexiones
        private adquirir(): Promise<() => void> {
            let liberar!: () => void;
            const turno = new Promise<void>((r) => { liberar = r; });
            const anterior = this.cola;
            this.cola = anterior.then(() => turno);
            return anterior.then(() => liberar);
        }
        async query(text: string, params?: unknown[]) {
            const liberar = await this.adquirir();
            try { return await ejecutar(text, params); } finally { liberar(); }
        }
        async connect() {
            const liberar = await this.adquirir();
            return { query: (t: string, p?: unknown[]) => ejecutar(t, p), release: liberar };
        }
    }
    pg.Pool = PoolFalso;
}

export async function iniciarServidor(): Promise<void> {
    process.env.DATABASE_URL = 'postgres://prueba/prueba';
    process.env.JWT_SECRET = 'secreto-solo-para-pruebas';
    // Clave de cifrado de los datos sensibles, solo para pruebas (32 bytes en base64).
    process.env.CLAVE_CIFRADO_DATOS ??= Buffer.alloc(32, 7).toString('base64');
    // Las rutas de cuentas de acceso crean el cliente de Supabase al cargarse; las pruebas lo sustituyen por un doble.
    // El dominio .invalid nunca resuelve: aunque una llamada se escapara del doble, no saldría a la red.
    process.env.SUPABASE_URL ??= 'https://supabase.invalid';
    process.env.SUPABASE_ANON_KEY ??= 'anon-de-prueba';
    process.env.SUPABASE_SERVICE_ROLE_KEY ??= 'servicio-de-prueba';
    if (!process.env.PROBAR_LIMITES) process.env.LIMITES_DESACTIVADOS = 'true'; // las pruebas hacen muchas peticiones seguidas
    process.env.EMAIL_USER = 'planet@prueba.co';
    process.env.EMAIL_ADMINISTRADOR = 'maritza@prueba.co';
    delete process.env.EMAIL_JEFE; // ninguna prueba manda correos
    ctx.carpetaSubidas = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-subidas-'));
    process.env.UPLOADS_DIR = ctx.carpetaSubidas;

    ctx.db = await crearBase();
    await aplicar(ctx.db, rutaProyectoDesdeCero());
    instalarPoolFalso();

    // El envío de correos se sustituye a nivel del transporte de nodemailer.
    const { transporter } = require('../../src/mailer');
    (transporter as { sendMail: unknown }).sendMail = async (opciones: CorreoEnviado) => {
        if (ctx.retrasoCorreo) await new Promise((r) => setTimeout(r, ctx.retrasoCorreo));
        if (ctx.fallarCorreo) throw Object.assign(new Error('Fallo simulado del correo'), { code: 'EAUTH' });
        ctx.correos.push(opciones);
        return { messageId: 'prueba' };
    };

    const express = require('express');
    const cookieParser = require('cookie-parser');
    const { cotizacionesRouter } = require('../../src/routes/cotizaciones.routes');
    const { contratosRouter } = require('../../src/routes/contratos.routes');
    const { logisticaRouter } = require('../../src/routes/logistica.routes');
    const { panelRouter } = require('../../src/routes/panel.routes');
    const { catalogoRouter } = require('../../src/routes/catalogo.routes');
    const { pqrsRouter } = require('../../src/routes/pqrs.routes');
    const { empleadosRouter } = require('../../src/routes/empleados.routes');
    const { cuentasAccesoRouter } = require('../../src/routes/cuentasAcceso.routes');
    const { authRouter } = require('../../src/routes/auth.routes');
    const { signSessionToken } = require('../../src/auth');
    const { configurarCuentas } = require('../../src/cuentaSesion');
    const { manejadorErrores } = require('../../src/manejadorErrores');
    const { protegerCsrf, tokenCsrf } = require('../../src/csrf');
    const { cabecerasDeSeguridad, sinCacheConSesion } = require('../../src/cabecerasSeguridad');
    calcularToken = tokenCsrf;

    const app = express();
    app.use(cabecerasDeSeguridad);
    app.use(express.json());
    app.use(cookieParser());
    app.use('/api', sinCacheConSesion);
    app.use(protegerCsrf);
    app.use('/api/cotizaciones', cotizacionesRouter);
    app.use('/api/contratos', contratosRouter);
    app.use('/api/logistica', logisticaRouter);
    app.use('/api/panel', panelRouter);
    app.use('/api/catalogo', catalogoRouter);
    app.use('/api/pqrs', pqrsRouter);
    app.use('/api/empleados', empleadosRouter);
    app.use('/api/cuentas-acceso', cuentasAccesoRouter);
    app.use('/api/auth', authRouter);
    app.use(manejadorErrores); // el mismo que usa src/index.ts

    const sesion = (id: string, rol: string, nombre: string) => signSessionToken({ id, rol, nombre, correo: `${rol}@prueba.co`, debeCambiarPassword: false });
    ctx.tokenAdmin = sesion(ID_ADMIN, 'administrador', 'Maritza');
    ctx.tokenSecretaria = sesion(ID_SECRETARIA, 'secretaria', 'Mariana');
    ctx.tokenLogistica = sesion(ID_LOGISTICA, 'jefe_logistica', 'Andrés');

    // Cuentas vigentes de esas tres sesiones (la comprobación contra la base se prueba en sesion.test.ts).
    const cuentas = new Map([[ID_ADMIN, ['administrador', 'Maritza']], [ID_SECRETARIA, ['secretaria', 'Mariana']], [ID_LOGISTICA, ['jefe_logistica', 'Andrés']]]);
    configurarCuentas(async (id: string) => {
        const [rol, nombre] = cuentas.get(id) ?? [];
        return rol ? { rol, nombre, correo: `${rol}@prueba.co`, debeCambiarPassword: false, sesionesDesde: null } : null;
    });

    servidor = http.createServer(app);
    await new Promise<void>((r) => servidor.listen(0, '127.0.0.1', r));
    ctx.base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
}

export async function detenerServidor(): Promise<void> {
    await new Promise((r) => servidor.close(r));
    await ctx.db.close();
    fs.rmSync(ctx.carpetaSubidas, { recursive: true, force: true });
}

/**
 * Deja la base con solo el catálogo de prueba y las cuentas de las tres sesiones, la carpeta de
 * subidas vacía y el correo normal. Las pruebas que arman su propio juego de cuentas piden
 * `{ cuentas: false }`.
 */
export async function reiniciarDatos(opciones: { cuentas?: boolean } = {}): Promise<void> {
    await ctx.db.exec('TRUNCATE auth.users, users, venue, transportation, inventory, quote, pqrs, empleados, unavailability_users, profiles, role RESTART IDENTITY CASCADE');
    await ctx.db.exec(SQL_CATALOGO);
    if (opciones.cuentas !== false) await ctx.db.exec(SQL_CUENTAS_DE_SESION);
    const firmados = path.join(ctx.carpetaSubidas, 'contratos-firmados');
    fs.mkdirSync(firmados, { recursive: true });
    for (const f of fs.readdirSync(firmados)) fs.rmSync(path.join(firmados, f), { recursive: true, force: true });
    ctx.correos.length = 0;
    ctx.fallarCorreo = false;
    ctx.retrasoCorreo = 0;
}

export interface Respuesta { status: number; json: any }

export async function api(metodo: string, ruta: string, cuerpo?: unknown, token: string | null = ctx.tokenAdmin): Promise<Respuesta> {
    const res = await fetch(ctx.base + ruta, {
        method: metodo,
        headers: {
            'content-type': 'application/json',
            ...cabecerasDeSesion(token)
        },
        body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo)
    });
    const texto = await res.text();
    let json: any = null;
    try { json = JSON.parse(texto); } catch { json = texto; }
    return { status: res.status, json };
}

/** Sube un archivo como lo hace el navegador (multipart/form-data). */
export async function subirArchivo(ruta: string, contenido: Uint8Array | string, nombre: string, tipo: string, token: string | null = ctx.tokenAdmin): Promise<Respuesta> {
    const datos = new FormData();
    datos.append('archivo', new Blob([contenido as BlobPart], { type: tipo }), nombre);
    const res = await fetch(ctx.base + ruta, { method: 'POST', body: datos, headers: cabecerasDeSesion(token) });
    const texto = await res.text();
    let json: any = null;
    try { json = JSON.parse(texto); } catch { json = texto; }
    return { status: res.status, json };
}

export async function descargar(ruta: string, token: string | null = ctx.tokenAdmin): Promise<{ status: number; tipo: string; cuerpo: Buffer }> {
    const res = await fetch(ctx.base + ruta, { headers: token ? { cookie: `pp_session=${token}` } : {} });
    return { status: res.status, tipo: res.headers.get('content-type') || '', cuerpo: Buffer.from(await res.arrayBuffer()) };
}

export const cotizar = (cuerpo: unknown) => api('POST', '/api/cotizaciones', cuerpo, null);

export function pedido(nombre: string, correo: string, extra: Record<string, unknown> = {}) {
    return {
        cliente: { nombre, correo, telefono: '3000000000', documento: '1012345678' },
        items: [{ variantId: PISO_3X3, cantidad: 1 }],
        ...extra
    };
}

/** Cotización lista para llevarla por todo el flujo: con documento, fecha, sede y dos servicios. */
export async function cotizacionCompleta(nombre = 'Ana Pérez', correo = 'ana@correo.com', fecha = '2026-12-05'): Promise<number> {
    const r = await cotizar({
        cliente: { nombre, correo, telefono: '3001234567', documento: '1012345678' },
        tipoEvento: 'Boda VIP / Matrimonio',
        fechaEvento: fecha,
        venueId: SEDE,
        transportationId: MANIZALES,
        items: [{ variantId: PISO_5X5, cantidad: 1 }, { variantId: MESA, cantidad: 10 }]
    });
    if (r.status !== 201) throw new Error(`No se pudo crear la cotización de prueba: ${r.status} ${JSON.stringify(r.json)}`);
    return Number(r.json.id);
}

export async function contar(tabla: string): Promise<number> {
    return Number((await ctx.db.query(`SELECT count(*) AS n FROM ${tabla}`)).rows[0]!['n' as never]);
}

/** PDF mínimo válido (empieza por %PDF-). */
export const PDF_VALIDO = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n');
