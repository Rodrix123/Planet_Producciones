// Pruebas de la comprobación de la cuenta en cada petición (src/auth.ts y src/cuentaSesion.ts).
//
// Usan las rutas reales sobre un Postgres embebido (PGlite) y Supabase Auth simulado. Nunca tocan
// la base real.
//
// Ejecutar:  npm run test --workspace apps/server

import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import {
    api, cotizacionCompleta, ctx, detenerServidor, ID_ADMIN, ID_LOGISTICA, ID_SECRETARIA, iniciarServidor, reiniciarDatos
} from './helpers/servidor';
import { configurarCuentas, consultarCuenta, cuentasDeLaBase, olvidarCuenta, VIGENCIA_CUENTA_MS, type CuentaActual } from '../src/cuentaSesion';

let reloj = 0;
let consultas = 0;
const originales: Record<string, unknown> = {};

before(async () => {
    await iniciarServidor();
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { supabaseAdmin } = require('../src/supabaseAdmin');
    const admin = supabaseAdmin.auth.admin;
    originales.deleteUser = admin.deleteUser;
    originales.updateUserById = admin.updateUserById;
    // Como Supabase: al borrar el usuario de Auth, su perfil cae en cascada.
    admin.deleteUser = async (id: string) => {
        await ctx.db.query('DELETE FROM profiles WHERE id = $1', [id]);
        return { data: {}, error: null };
    };
    admin.updateUserById = async () => ({ data: {}, error: null });
});
after(async () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { supabaseAdmin } = require('../src/supabaseAdmin');
    Object.assign(supabaseAdmin.auth.admin, originales);
    await detenerServidor();
});
beforeEach(async () => {
    await reiniciarDatos({ cuentas: false }); // estas pruebas arman su propio juego de cuentas
    await ctx.db.exec(`
        INSERT INTO role (id, name) VALUES (1, 'administrador'), (2, 'secretaria'), (3, 'jefe_logistica'), (4, 'trabajador');
        INSERT INTO auth.users (id) VALUES ('${ID_ADMIN}'), ('${ID_SECRETARIA}'), ('${ID_LOGISTICA}');
        INSERT INTO profiles (id, role_id, nombre, correo, debe_cambiar_password) VALUES
            ('${ID_ADMIN}', 1, 'Maritza', 'maritza@prueba.co', false),
            ('${ID_SECRETARIA}', 2, 'Mariana', 'mariana@prueba.co', false),
            ('${ID_LOGISTICA}', 3, 'Andrés', 'andres@prueba.co', false);
    `);
    reloj = 1_000_000;
    consultas = 0;
    // La búsqueda real contra la base de pruebas, contando los viajes y con un reloj manejable.
    const real = cuentasDeLaBase({ query: (sql, params) => ctx.db.query(sql, params) });
    configurarCuentas((id) => { consultas += 1; return real(id); }, () => reloj);
});

const verCotizaciones = (token: string) => api('GET', '/api/cotizaciones', undefined, token);
const cambiarRol = (id: string, rol: number) => ctx.db.query('UPDATE profiles SET role_id = $1 WHERE id = $2', [rol, id]);

describe('una cuenta que cambia pierde su acceso aunque la cookie siga vigente', () => {
    it('al eliminarla desde la app, la siguiente petición responde 401 y no ve datos', async () => {
        await cotizacionCompleta();
        assert.equal((await verCotizaciones(ctx.tokenSecretaria)).status, 200);

        assert.equal((await api('DELETE', `/api/cuentas-acceso/${ID_SECRETARIA}`)).status, 200);

        const r = await verCotizaciones(ctx.tokenSecretaria);
        assert.equal(r.status, 401);
        assert.doesNotMatch(JSON.stringify(r.json), /1012345678|3001234567/);
    });

    it('al cambiarle el rol desde la app, vale el rol nuevo desde la siguiente petición', async () => {
        assert.equal((await verCotizaciones(ctx.tokenSecretaria)).status, 200);
        assert.equal((await api('PUT', `/api/cuentas-acceso/${ID_SECRETARIA}`, { rolId: 3 })).status, 200);
        assert.equal((await verCotizaciones(ctx.tokenSecretaria)).status, 403);
        assert.equal((await api('GET', '/api/logistica/eventos', undefined, ctx.tokenSecretaria)).status, 200);
    });

    it('pasar a un rol sin panel (trabajador) responde 401', async () => {
        await api('PUT', `/api/cuentas-acceso/${ID_SECRETARIA}`, { rolId: 4 });
        assert.equal((await verCotizaciones(ctx.tokenSecretaria)).status, 401);
    });

    it('un perfil sin rol responde 401', async () => {
        await ctx.db.query('UPDATE profiles SET role_id = NULL WHERE id = $1', [ID_SECRETARIA]);
        assert.equal((await verCotizaciones(ctx.tokenSecretaria)).status, 401);
    });

    it('una cookie bien firmada de una cuenta que no existe responde 401', async () => {
        await ctx.db.query('DELETE FROM profiles WHERE id = $1', [ID_ADMIN]);
        assert.equal((await verCotizaciones(ctx.tokenAdmin)).status, 401);
    });

    it('al responder 401 pide borrar la cookie', async () => {
        await ctx.db.query('DELETE FROM profiles WHERE id = $1', [ID_ADMIN]);
        const r = await fetch(`${ctx.base}/api/cotizaciones`, { headers: { cookie: `pp_session=${ctx.tokenAdmin}` } });
        // La cabecera puede traer además la cookie del token CSRF.
        assert.match(r.headers.get('set-cookie') || '', /(^|, )pp_session=; Path=\/; Expires=Thu, 01 Jan 1970/);
    });
});

describe('memoria de pocos segundos', () => {
    it('un cambio hecho por fuera de la app se nota al vencer, no antes', async () => {
        await verCotizaciones(ctx.tokenSecretaria);
        await cambiarRol(ID_SECRETARIA, 3);

        reloj += VIGENCIA_CUENTA_MS - 1;
        assert.equal((await verCotizaciones(ctx.tokenSecretaria)).status, 200);
        reloj += 1;
        assert.equal((await verCotizaciones(ctx.tokenSecretaria)).status, 403);
    });

    it('varias peticiones seguidas y simultáneas hacen una sola consulta', async () => {
        await Promise.all([1, 2, 3, 4].map(() => verCotizaciones(ctx.tokenAdmin)));
        await verCotizaciones(ctx.tokenAdmin);
        assert.equal(consultas, 1);
    });

    it('olvidarCuenta obliga a preguntar otra vez', async () => {
        await consultarCuenta(ID_ADMIN);
        olvidarCuenta(ID_ADMIN);
        await consultarCuenta(ID_ADMIN);
        assert.equal(consultas, 2);
    });

    it('si la base falla no entra nadie, y el fallo no se recuerda', async () => {
        const cuenta: CuentaActual = { rol: 'administrador', nombre: 'Maritza', correo: 'maritza@prueba.co', debeCambiarPassword: false, sesionesDesde: null };
        let falla = true;
        configurarCuentas(async () => { if (falla) throw new Error('Base caída (simulada)'); return cuenta; });
        const original = console.error;
        console.error = () => undefined;
        try {
            assert.equal((await verCotizaciones(ctx.tokenAdmin)).status, 500);
        } finally {
            console.error = original;
        }
        falla = false;
        assert.equal((await verCotizaciones(ctx.tokenAdmin)).status, 200);
    });
});

describe('cerrar sesión invalida el token en el servidor', () => {
    // Como Supabase: updateUserById guarda app_metadata en auth.users (lo que lee cuentasDeLaBase).
    beforeEach(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { supabaseAdmin } = require('../src/supabaseAdmin');
        supabaseAdmin.auth.admin.updateUserById = async (id: string, datos: { app_metadata?: Record<string, unknown> }) => {
            await ctx.db.query(
                `INSERT INTO auth.users (id, raw_app_meta_data) VALUES ($1, $2::jsonb)
                 ON CONFLICT (id) DO UPDATE SET raw_app_meta_data = auth.users.raw_app_meta_data || excluded.raw_app_meta_data`,
                [id, JSON.stringify(datos.app_metadata ?? {})]
            );
            return { data: {}, error: null };
        };
    });

    const yo = (token: string) => api('GET', '/api/auth/me', undefined, token);

    it('después de cerrar sesión, una copia de la cookie ya no sirve', async () => {
        const token = sesionNueva();
        assert.equal((await yo(token)).status, 200);
        const salir = await api('POST', '/api/auth/logout', undefined, token);
        assert.equal(salir.status, 200);
        assert.equal((await yo(token)).status, 401);
        assert.equal((await verCotizaciones(token)).status, 401);
    });

    it('una sesión iniciada después sí funciona', async () => {
        await api('POST', '/api/auth/logout', undefined, sesionNueva());
        await new Promise((r) => setTimeout(r, 5));
        assert.equal((await yo(sesionNueva())).status, 200);
    });

    it('cerrarSesionesAnteriores (cambio de contraseña) corta todas las sesiones abiertas de esa cuenta, no las de otras', async () => {
        const vieja = sesionNueva();
        const otraCuenta = ctx.tokenSecretaria;
        await new Promise((r) => setTimeout(r, 5));
        await cerrarSesionesAnteriores(ID_ADMIN);
        assert.equal((await yo(vieja)).status, 401);
        assert.equal((await yo(otraCuenta)).status, 200);
        await new Promise((r) => setTimeout(r, 5));
        assert.equal((await yo(sesionNueva())).status, 200);
    });

    it('cerrar sesión sin cookie o con una inválida responde bien y no falla', async () => {
        assert.equal((await api('POST', '/api/auth/logout', undefined, null)).status, 200);
    });
});

/** auth.ts exige JWT_SECRET al cargarse: se carga cuando el servidor de pruebas ya lo definió. */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const auth = () => require('../src/auth') as typeof import('../src/auth');
const cerrarSesionesAnteriores = (id: string) => auth().cerrarSesionesAnteriores(id);

/** Un token recién emitido para la administradora. */
function sesionNueva(): string {
    return auth().signSessionToken({ id: ID_ADMIN, rol: 'administrador', nombre: 'Maritza', correo: 'maritza@prueba.co', debeCambiarPassword: false });
}
