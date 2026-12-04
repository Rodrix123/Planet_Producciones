// Regresiones de los cuatro casos documentados en el diagnóstico de la base de datos
// (docs/base-de-datos/diagnostico-reorganizacion-2026-12-01.md, sección 1.5).
//
// Mientras un caso seguía abierto, su prueba estaba marcada como pendiente (todo) de la fase que lo
// corrige. Ya no queda ninguno: H2 se corrigió en la Fase 2; H3 y H10, en la Fase 3 (cada línea guarda
// su precio y el total es la suma de lo guardado).
//
// Corren sobre el servidor real y una base instalada con las migraciones reales (helpers/servidor.ts),
// con sus triggers de producción. Nunca tocan la base real.
//
// Ejecutar:  npm run test --workspace apps/server

import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { api, cotizacionCompleta, ctx, detenerServidor, iniciarServidor, MESA, PISO_5X5, reiniciarDatos } from './helpers/servidor';

before(iniciarServidor);
after(detenerServidor);
beforeEach(reiniciarDatos);

// cotizacionCompleta(): piso 5x5 ($3.800.000) + 10 mesas ($400.000) + transporte a Manizales ($450.000).
const TOTAL_INICIAL = 3800000 + 400000 + 450000;
const SIN_EL_PISO = 400000 + 450000;

const cotizacion = async (id: number) => (await api('GET', `/api/cotizaciones/${id}`)).json;
const subirPrecioDelPiso = (precio: number) =>
    ctx.db.query('UPDATE "PriceVariants" SET price = $1 WHERE id_variant = $2 AND quantity = 1', [precio, PISO_5X5]);

describe('Regresiones de la base de datos (casos del diagnóstico)', () => {
    it('H2: guardar dos veces una sede escrita a mano y sin ciudad descuenta el transporte una sola vez', async () => {
        const id = await cotizacionCompleta();
        assert.equal((await api('POST', `/api/cotizaciones/${id}/finalizar`)).status, 200);
        assert.equal((await cotizacion(id)).total, TOTAL_INICIAL);

        // Sede «Otro» sin ciudad: no hay transporte. Antes de la Fase 2, el segundo guardado lo volvía a descontar.
        const datos = { venueNombreManual: 'Finca La Prueba', venueDireccionManual: 'Vereda El Rosario', transportationId: null };
        for (let vez = 1; vez <= 2; vez++) {
            assert.equal((await api('PUT', `/api/cotizaciones/${id}/datos`, datos)).status, 200, `guardado ${vez}`);
        }

        const c = await cotizacion(id);
        assert.equal(c.total, TOTAL_INICIAL - 450000);
        // Todas las pantallas ven la sede nueva y ningún transporte (antes la copia de la cotización resucitaba los anteriores).
        assert.equal(c.lugar, 'Finca La Prueba');
        assert.equal(c.transportationId, null);
    });

    it('H3: quitar un servicio cuyo precio subió después de cotizar descuenta lo que la cotización tiene guardado',
        async () => {
            const id = await cotizacionCompleta();
            await subirPrecioDelPiso(4000000);

            const r = await api('PUT', `/api/cotizaciones/${id}/items`, { items: [{ variantId: MESA, cantidad: 10 }] });

            assert.equal(r.status, 200);
            // Antes de la Fase 3 restaba el precio de ese momento sin haber sumado la subida: dejaba $650.000.
            assert.equal(r.json.total, SIN_EL_PISO);
        });

    it('H3: si el precio subió mucho, quitar el servicio no responde un error 500',
        async () => {
            const id = await cotizacionCompleta();
            await subirPrecioDelPiso(9000000);

            const r = await api('PUT', `/api/cotizaciones/${id}/items`, { items: [{ variantId: MESA, cantidad: 10 }] });

            assert.equal(r.status, 200); // antes de la Fase 3 el total quedaba negativo y fallaba quote_total_check
            assert.equal(r.json.total, SIN_EL_PISO);
        });

    it('H10: cambiar la cantidad de una línea de la cotización en la base no falla y el total queda bien',
        async () => {
            const id = await cotizacionCompleta();

            // Antes de la Fase 3 el trigger set_updated_at de quote_items usaba NEW.event_id, que esa tabla
            // no tiene, y el UPDATE fallaba. Quitarlo solo no bastaba: update_total_quote, en un UPDATE,
            // sumaba la línea nueva completa sin restar la anterior.
            await ctx.db.query('UPDATE quote_items SET quantity = 12 WHERE quote_id = $1 AND variant_id = $2', [id, MESA]);

            const fila = await ctx.db.query<{ quantity: number }>('SELECT quantity FROM quote_items WHERE quote_id = $1 AND variant_id = $2', [id, MESA]);
            assert.equal(fila.rows[0]?.quantity, 12);
            assert.equal((await cotizacion(id)).total, TOTAL_INICIAL + 2 * 40000); // dos mesas más
        });
});
