// Pruebas del límite de peticiones de las rutas con sesión (limitePanel en src/limitador.ts).
//
// Usan las rutas reales sobre un Postgres embebido (PGlite). Nunca tocan la base real.
//
// Ejecutar:  npm run test --workspace apps/server

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import { api, ctx, detenerServidor, iniciarServidor, pedido, reiniciarDatos } from './helpers/servidor';

process.env.PROBAR_LIMITES = 'true'; // este archivo corre en su propio proceso

let maximo = 0;
let reiniciarContador: () => void;

before(async () => {
    delete process.env.LIMITES_DESACTIVADOS;
    await iniciarServidor();
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { limitePanel, MAXIMO_PANEL } = require('../src/limitador') as typeof import('../src/limitador');
    maximo = MAXIMO_PANEL;
    // La clave de las pruebas es la IP local.
    reiniciarContador = () => limitePanel.resetKey('127.0.0.1');
});
after(detenerServidor);
beforeEach(async () => {
    await reiniciarDatos();
    reiniciarContador();
});

/** Hace `n` peticiones en tandas (para no abrir cientos de conexiones a la vez) y devuelve los estados. */
async function repetir(n: number, peticion: () => Promise<{ status: number }>): Promise<number[]> {
    const estados: number[] = [];
    for (let hechas = 0; hechas < n; hechas += 50) {
        const tanda = await Promise.all(Array.from({ length: Math.min(50, n - hechas) }, peticion));
        estados.push(...tanda.map((r) => r.status));
    }
    return estados;
}

const verCotizaciones = (token: string | null = ctx.tokenAdmin) => api('GET', '/api/cotizaciones', undefined, token);

describe('límite de las rutas con sesión', () => {
    it('deja pasar el máximo por minuto y a la siguiente responde 429', async () => {
        const estados = await repetir(maximo, () => verCotizaciones());
        assert.ok(estados.every((e) => e === 200), `hubo respuestas distintas de 200: ${[...new Set(estados)]}`);

        const r = await verCotizaciones();
        assert.equal(r.status, 429);
        assert.match(r.json.message, /Demasiadas peticiones/);
    });

    it('cuenta también los intentos sin sesión válida (frena antes de comprobarla)', async () => {
        const estados = await repetir(maximo, () => verCotizaciones('cookie-falsa'));
        assert.ok(estados.every((e) => e === 401));
        assert.equal((await verCotizaciones('cookie-falsa')).status, 429);
    });

    it('es un solo contador para todos los paneles', async () => {
        await repetir(maximo, () => verCotizaciones());
        for (const ruta of ['/api/empleados', '/api/cuentas-acceso', '/api/logistica/eventos', '/api/panel/contadores', '/api/pqrs', '/api/contratos/1']) {
            assert.equal((await api('GET', ruta)).status, 429, ruta);
        }
    });

    it('no afecta a quien cotiza desde la página pública', async () => {
        await repetir(maximo + 1, () => verCotizaciones());
        assert.equal((await api('POST', '/api/cotizaciones', pedido('Ana', 'a@a.co'), null)).status, 201);
    });
});

describe('todas las rutas con sesión tienen límite', () => {
    it('ningún requireAuth queda sin limitePanel delante', () => {
        const raiz = path.join(__dirname, '..', 'src');
        const archivos = (fs.readdirSync(raiz, { recursive: true }) as string[]).filter((f) => f.endsWith('.ts'));
        const sinLimite: string[] = [];
        let vistas = 0;
        for (const archivo of archivos) {
            fs.readFileSync(path.join(raiz, archivo), 'utf8').split('\n').forEach((linea, i) => {
                if (!/\.(use|get|post|put|patch|delete)\(.*\brequireAuth\b/.test(linea)) return;
                vistas += 1;
                if (!/\blimitePanel, requireAuth\b/.test(linea)) sinLimite.push(`${archivo}:${i + 1}`);
            });
        }
        assert.ok(vistas >= 14, `solo se encontraron ${vistas} rutas con sesión`);
        assert.deepEqual(sinLimite, []);
    });
});
