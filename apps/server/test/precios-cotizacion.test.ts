// Pruebas de la Fase 3 de la base de datos: cada cotización guarda lo que cobra por cada parte.
//
// Decisiones del 3-dic (docs/base-de-datos/diagnostico-reorganizacion-2026-12-01.md, Fase 3): si cambia
// un precio del catálogo o de un transporte, cambia en todas las cotizaciones salvo las que están en
// firme (contrato enviado, evento definitivo, algún pago o cancelada); el cambio queda en el historial y
// se avisa en el detalle y en la lista hasta que la administradora lo marca revisado. Una cotización
// cuyo total no cuadra con sus partes no se edita sin elegir qué total queda.
//
// Corren sobre el servidor real y PGlite instalado con las migraciones reales: nunca tocan la base real.
//
// Ejecutar:  npm run test --workspace apps/server

import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import {
    api, cotizacionCompleta, ctx, detenerServidor, ESPEJOS, iniciarServidor, MESA, PISO_5X5, reiniciarDatos
} from './helpers/servidor';

before(iniciarServidor);
after(detenerServidor);
beforeEach(reiniciarDatos);

// cotizacionCompleta(): piso 5x5 ($3.800.000) + 10 mesas ($400.000) + transporte a Manizales ($450.000).
const TOTAL_INICIAL = 3800000 + 400000 + 450000;
const PEREIRA = 2; // transporte $600.000

const detalle = async (id: number) => (await api('GET', `/api/cotizaciones/${id}`)).json;
const historial = async (id: number) => (await api('GET', `/api/cotizaciones/${id}/historial`)).json as any[];
const cambiarPrecio = (variante: number, precio: number) =>
    ctx.db.query('UPDATE "PriceVariants" SET price = $1 WHERE id_variant = $2 AND quantity = 1', [precio, variante]);
const guardarItems = (id: number, cuerpo: Record<string, unknown>) => api('PUT', `/api/cotizaciones/${id}/items`, cuerpo);

async function conContratoEnviado(): Promise<number> {
    const id = await cotizacionCompleta();
    assert.equal((await api('POST', `/api/cotizaciones/${id}/finalizar`)).status, 200);
    assert.equal((await api('POST', `/api/contratos/${id}/generar-y-enviar`, undefined, ctx.tokenSecretaria)).status, 200);
    return id;
}

describe('el precio sigue al catálogo salvo en las cotizaciones en firme', () => {
    it('el detalle trae lo que la cotización tiene guardado: transporte, ajuste y sin aviso', async () => {
        const c = await detalle(await cotizacionCompleta());

        assert.equal(c.total, TOTAL_INICIAL);
        assert.equal(c.transportePrecio, 450000);
        assert.equal(c.ajusteTotal, 0);
        assert.equal(c.precioCambiadoEn, null);
        // Ordenados por categoría: MOBILIARIO antes que PISO.
        assert.deepEqual(c.items.map((i: any) => [i.variantId, i.precioUnit]), [[MESA, 40000], [PISO_5X5, 3800000]]);
    });

    it('si sube un precio del catálogo, una cotización recibida lo toma, queda marcada y lo anota en su historial', async () => {
        const id = await cotizacionCompleta();

        await cambiarPrecio(PISO_5X5, 4000000);

        const c = await detalle(id);
        assert.equal(c.total, TOTAL_INICIAL + 200000);
        assert.notEqual(c.precioCambiadoEn, null);
        const enLista = ((await api('GET', '/api/cotizaciones?estado=recibida')).json as any[]).find((x) => x.id === id);
        assert.notEqual(enLista.precioCambiadoEn, null);

        const cambio = (await historial(id)).find((h) => h.tipo === 'cambio_precio');
        assert.equal(cambio.usuarioNombre, 'Catálogo de precios');
        assert.equal(cambio.itemsAntes.total, TOTAL_INICIAL);
        assert.equal(cambio.itemsDespues.total, TOTAL_INICIAL + 200000);
        assert.deepEqual(cambio.itemsAntes.lineas.map((l: any) => [l.nombre, l.cantidad, l.precio]), [['3D infinito 5 x 5', 1, 3800000]]);
        assert.deepEqual(cambio.itemsDespues.lineas.map((l: any) => l.precio), [4000000]);
    });

    it('con el contrato enviado conserva sus precios; al editarla, lo que sigue igual conserva el suyo y lo nuevo entra con el de hoy', async () => {
        const id = await conContratoEnviado();

        await cambiarPrecio(PISO_5X5, 4000000);
        await cambiarPrecio(MESA, 50000);
        await ctx.db.query('UPDATE transportation SET price = 500000 WHERE id = 1');

        let c = await detalle(id);
        assert.equal(c.total, TOTAL_INICIAL);
        assert.equal(c.precioCambiadoEn, null);
        assert.equal((await historial(id)).filter((h) => h.tipo === 'cambio_precio').length, 0);

        // Se agregan 8 espejos ($600.000, tramo exacto): el piso y las mesas siguen con el precio cotizado.
        let r = await guardarItems(id, { items: [{ variantId: PISO_5X5, cantidad: 1 }, { variantId: MESA, cantidad: 10 }, { variantId: ESPEJOS, cantidad: 8 }] });
        assert.equal(r.status, 200);
        assert.equal(r.json.total, TOTAL_INICIAL + 600000);

        // Cambiar la cantidad de mesas es un pedido nuevo: entra con el precio de hoy ($50.000 c/u).
        r = await guardarItems(id, { items: [{ variantId: PISO_5X5, cantidad: 1 }, { variantId: MESA, cantidad: 12 }] });
        assert.equal(r.json.total, 3800000 + 12 * 50000 + 450000);
        c = await detalle(id);
        assert.equal(c.transportePrecio, 450000);
    });

    it('marcarlo revisado quita el aviso y el cambio sigue en el historial; solo la administradora puede', async () => {
        const id = await cotizacionCompleta();
        await cambiarPrecio(MESA, 50000);

        assert.equal((await api('POST', `/api/cotizaciones/${id}/precio-revisado`, undefined, ctx.tokenSecretaria)).status, 403);
        const r = await api('POST', `/api/cotizaciones/${id}/precio-revisado`);
        assert.equal(r.status, 200);
        assert.equal(r.json.precioCambiadoEn, null);
        assert.equal(r.json.total, TOTAL_INICIAL + 100000);
        assert.equal((await historial(id)).filter((h) => h.tipo === 'cambio_precio').length, 1);

        assert.equal((await api('POST', '/api/cotizaciones/999999/precio-revisado')).status, 404);
    });
});

describe('el total es la suma de lo que la cotización tiene guardado', () => {
    it('cambiar de transporte cambia el total una sola vez, también al guardar dos veces', async () => {
        const id = await cotizacionCompleta();

        for (let vez = 1; vez <= 2; vez++) {
            assert.equal((await api('PUT', `/api/cotizaciones/${id}/datos`, { transportationId: PEREIRA })).status, 200, `guardado ${vez}`);
        }

        const c = await detalle(id);
        assert.equal(c.total, TOTAL_INICIAL - 450000 + 600000);
        assert.equal(c.transportePrecio, 600000);
    });

    it('si el total no cuadra con sus partes, editar los servicios pide elegir qué total queda', async () => {
        const id = await cotizacionCompleta();
        // Como las de octubre: el total guardado tiene $1.000.000 que sus partes no explican.
        await ctx.db.query('UPDATE quote SET ajuste_total = 1000000 WHERE id = $1', [id]);
        const guardado = TOTAL_INICIAL + 1000000;
        assert.equal((await detalle(id)).total, guardado);
        const soloMesas = { items: [{ variantId: MESA, cantidad: 10 }] };

        let r = await guardarItems(id, soloMesas);
        assert.equal(r.status, 400);
        assert.match(r.json.message, /Elige si conservas el total guardado o usas el recalculado/);
        assert.equal((await guardarItems(id, { ...soloMesas, total: 'otro' })).status, 400);
        assert.equal((await detalle(id)).total, guardado); // nada cambió

        r = await guardarItems(id, { ...soloMesas, total: 'guardado' });
        assert.equal(r.status, 200);
        assert.equal(r.json.total, guardado);
        assert.equal(r.json.ajusteTotal, guardado - 400000 - 450000);

        r = await guardarItems(id, { ...soloMesas, total: 'recalculado' });
        assert.equal(r.json.total, 400000 + 450000);
        assert.equal(r.json.ajusteTotal, 0);

        const ediciones = (await historial(id)).filter((h) => h.tipo === 'edicion').map((h) => h.comentario);
        assert.deepEqual(ediciones, ['Se conservó el total guardado.', 'El total se recalculó con los servicios elegidos.']);
        // Ya cuadra: se edita sin elegir.
        assert.equal((await guardarItems(id, soloMesas)).status, 200);
    });

    it('un evento cobrado por debajo de sus partes se puede editar y recalcular sin errores', async () => {
        const id = await cotizacionCompleta();
        // Como los eventos de «Nuevo evento», que no sumaban el transporte: ajuste -$450.000.
        await ctx.db.query('UPDATE quote SET ajuste_total = -450000 WHERE id = $1', [id]);

        const r = await guardarItems(id, { items: [], total: 'guardado' });
        assert.equal(r.status, 200);
        assert.equal(r.json.total, TOTAL_INICIAL - 450000);
        assert.equal(r.json.items.length, 0);

        const recalculado = await guardarItems(id, { items: [{ variantId: MESA, cantidad: 10 }], total: 'recalculado' });
        assert.equal(recalculado.json.total, 400000 + 450000);
    });
});
