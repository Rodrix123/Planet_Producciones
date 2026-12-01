// Pruebas de la protección contra peticiones falsificadas (src/csrf.ts).
//
// Usan las rutas reales sobre un Postgres embebido (PGlite). Nunca tocan la base real.
//
// Ejecutar:  npm run test --workspace apps/server

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import { cabecerasDeSesion, contar, ctx, detenerServidor, iniciarServidor, pedido, reiniciarDatos } from './helpers/servidor';

before(iniciarServidor);
after(detenerServidor);
beforeEach(reiniciarDatos);

const empleado = { nombre: 'Pedro Díaz', tipoContrato: 'con_contrato' };

function pedir(metodo: string, ruta: string, headers: Record<string, string>, cuerpo?: unknown) {
    return fetch(ctx.base + ruta, {
        method: metodo,
        headers: { 'content-type': 'application/json', ...headers },
        body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo)
    });
}

const soloSesion = (token = ctx.tokenAdmin) => ({ cookie: `pp_session=${token}` });
const crearEmpleado = (headers: Record<string, string>) => pedir('POST', '/api/empleados', headers, empleado);
/** El valor de pp_csrf que entrega una respuesta. */
const cookieEntregada = (r: Response) => /(?:^|, )pp_csrf=([^;]+)/.exec(r.headers.get('set-cookie') || '')?.[1];
const token = (sesion = ctx.tokenAdmin) => cabecerasDeSesion(sesion)['x-csrf-token']!;

describe('una petición que modifica datos con sesión', () => {
    it('sin token se rechaza con 403 y no hace nada', async () => {
        const r = await crearEmpleado(soloSesion());
        assert.equal(r.status, 403);
        assert.equal(r.headers.get('x-csrf-reintentar'), '1');
        assert.equal(await contar('empleados'), 0);
    });

    it('con la cookie pero sin la cabecera (lo que puede hacer otro sitio) se rechaza', async () => {
        const r = await crearEmpleado({ cookie: `pp_session=${ctx.tokenAdmin}; pp_csrf=${token()}` });
        assert.equal(r.status, 403);
        assert.equal(await contar('empleados'), 0);
    });

    it('con un token inventado, aunque cookie y cabecera coincidan, se rechaza', async () => {
        const r = await crearEmpleado({ cookie: `pp_session=${ctx.tokenAdmin}; pp_csrf=inventado`, 'x-csrf-token': 'inventado' });
        assert.equal(r.status, 403);
        assert.equal(await contar('empleados'), 0);
    });

    it('con el token de otra sesión se rechaza', async () => {
        const ajeno = token(ctx.tokenSecretaria);
        const r = await crearEmpleado({ cookie: `pp_session=${ctx.tokenAdmin}; pp_csrf=${ajeno}`, 'x-csrf-token': ajeno });
        assert.equal(r.status, 403);
    });

    it('con la cabecera correcta pero sin la cookie se rechaza', async () => {
        const r = await crearEmpleado({ ...soloSesion(), 'x-csrf-token': token() });
        assert.equal(r.status, 403);
    });

    it('con su token se acepta', async () => {
        assert.equal((await crearEmpleado(cabecerasDeSesion(ctx.tokenAdmin))).status, 201);
        assert.equal(await contar('empleados'), 1);
    });

    it('protege también cambiar, borrar y subir archivos', async () => {
        for (const [metodo, ruta] of [['PUT', '/api/cotizaciones/1/datos'], ['DELETE', '/api/cuentas-acceso/00000000-0000-0000-0000-0000000000b2'], ['POST', '/api/cotizaciones/1/finalizar']] as const) {
            assert.equal((await pedir(metodo, ruta, soloSesion())).status, 403, `${metodo} ${ruta}`);
        }
        const datos = new FormData(); // un formulario de otro sitio puede enviar archivos sin permiso previo
        datos.append('archivo', new Blob(['%PDF-1.4'], { type: 'application/pdf' }), 'x.pdf');
        const subida = await fetch(`${ctx.base}/api/contratos/1/firmado`, { method: 'POST', body: datos, headers: soloSesion() });
        assert.equal(subida.status, 403);
    });

    it('la dirección escrita en mayúsculas tampoco se salta la comprobación', async () => {
        assert.equal((await pedir('POST', '/API/EMPLEADOS', soloSesion(), empleado)).status, 403);
        assert.equal(await contar('empleados'), 0);
    });

    it('tras el rechazo, repetir con la cookie entregada funciona', async () => {
        const rechazo = await crearEmpleado(soloSesion());
        const entregado = cookieEntregada(rechazo)!;
        const r = await crearEmpleado({ cookie: `pp_session=${ctx.tokenAdmin}; pp_csrf=${entregado}`, 'x-csrf-token': entregado });
        assert.equal(r.status, 201);
    });
});

describe('entrega del token', () => {
    it('una lectura con sesión pasa sin token y entrega la cookie, legible por la página', async () => {
        const r = await pedir('GET', '/api/empleados', soloSesion());
        assert.equal(r.status, 200);
        assert.equal(cookieEntregada(r), token());
        const cookie = r.headers.get('set-cookie')!;
        assert.match(cookie, /SameSite=Lax/);
        assert.doesNotMatch(cookie, /HttpOnly/i);
    });

    it('no la vuelve a enviar si la que llega ya es la correcta', async () => {
        const r = await pedir('GET', '/api/empleados', cabecerasDeSesion(ctx.tokenAdmin));
        assert.equal(r.headers.get('set-cookie'), null);
    });

    it('si la sesión cambió, entrega el token nuevo', async () => {
        const r = await pedir('GET', '/api/empleados', { cookie: `pp_session=${ctx.tokenAdmin}; pp_csrf=${token(ctx.tokenSecretaria)}` });
        assert.equal(cookieEntregada(r), token());
    });
});

describe('páginas públicas', () => {
    it('sin sesión se puede cotizar y enviar un PQRS sin token, y no se entrega cookie', async () => {
        const cotizacion = await pedir('POST', '/api/cotizaciones', {}, pedido('Ana', 'a@a.co'));
        assert.equal(cotizacion.status, 201);
        assert.equal(cotizacion.headers.get('set-cookie'), null);
        const pqrs = await pedir('POST', '/api/pqrs', {}, { nombre: 'Ana', correo: 'a@a.co', mensaje: 'Hola' });
        assert.equal(pqrs.status, 201);
    });

    it('con sesión (cotizador dentro del panel) cotizar sí lo exige', async () => {
        assert.equal((await pedir('POST', '/api/cotizaciones', soloSesion(), pedido('Ana', 'a@a.co'))).status, 403);
        assert.equal((await pedir('POST', '/api/cotizaciones', cabecerasDeSesion(ctx.tokenAdmin), pedido('Ana', 'a@a.co'))).status, 201);
    });
});

describe('el servidor real', () => {
    it('monta la protección después de leer las cookies y antes de las rutas', () => {
        const indice = fs.readFileSync(path.join(__dirname, '..', 'src', 'index.ts'), 'utf8');
        const posiciones = ['app.use(cookieParser());', 'app.use(protegerCsrf);', "app.use('/api/auth'"].map((t) => indice.indexOf(t));
        assert.ok(posiciones.every((p) => p >= 0), `falta algún paso: ${posiciones}`);
        assert.deepEqual(posiciones, [...posiciones].sort((a, b) => a - b));
    });
});
