// Regresiones de los cuatro casos documentados en el diagnóstico de la base de datos
// (docs/base-de-datos/diagnostico-reorganizacion-2026-12-01.md, sección 1.5).
//
// Los errores siguen presentes, así que cada prueba está marcada como pendiente (todo) de la fase que
// lo corrige: se ejecuta y se reporta, pero no hace fallar la suite. Cuando una fase corrija su caso,
// la prueba pasa: entonces hay que quitarle la marca todo para que vuelva a proteger.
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
    it('H2: guardar dos veces una sede escrita a mano y sin ciudad descuenta el transporte una sola vez',
        { todo: 'Fase 2: la logística del evento vive solo en quote' }, async () => {
            const id = await cotizacionCompleta();
            assert.equal((await api('POST', `/api/cotizaciones/${id}/finalizar`)).status, 200);
            assert.equal((await cotizacion(id)).total, TOTAL_INICIAL);

            // Sede «Otro» sin ciudad: no hay transporte. Hoy, el segundo guardado lo vuelve a descontar.
            const datos = { venueNombreManual: 'Finca La Prueba', venueDireccionManual: 'Vereda El Rosario', transportationId: null };
            for (let vez = 1; vez <= 2; vez++) {
                assert.equal((await api('PUT', `/api/cotizaciones/${id}/datos`, datos)).status, 200, `guardado ${vez}`);
            }

            const c = await cotizacion(id);
            assert.equal(c.total, TOTAL_INICIAL - 450000);
            // Todas las pantallas deben ver la sede nueva y ningún transporte (hoy la cotización resucita los anteriores).
            assert.equal(c.lugar, 'Finca La Prueba');
            assert.equal(c.transportationId, null);
        });

    it('H3: quitar un servicio cuyo precio subió después de cotizar descuenta lo que se cotizó',
        { todo: 'Fase 3: precio guardado por línea (D6)' }, async () => {
            const id = await cotizacionCompleta();
            await subirPrecioDelPiso(4000000);

            const r = await api('PUT', `/api/cotizaciones/${id}/items`, { items: [{ variantId: MESA, cantidad: 10 }] });

            assert.equal(r.status, 200);
            assert.equal(r.json.total, SIN_EL_PISO); // hoy descuenta $4.000.000 y deja $650.000
        });

    it('H3: si el precio subió mucho, quitar el servicio no responde un error 500',
        { todo: 'Fase 3: precio guardado por línea (D6)' }, async () => {
            const id = await cotizacionCompleta();
            await subirPrecioDelPiso(9000000);

            const r = await api('PUT', `/api/cotizaciones/${id}/items`, { items: [{ variantId: MESA, cantidad: 10 }] });

            assert.equal(r.status, 200); // hoy el total queda negativo y falla quote_total_check
            assert.equal(r.json.total, SIN_EL_PISO);
        });

    it('H10: cambiar la cantidad de una línea de la cotización en la base no falla y el total queda bien',
        { todo: 'Fase 3: el trigger roto y update_total_quote se corrigen juntos' }, async () => {
            const id = await cotizacionCompleta();

            // Hoy el trigger set_updated_at de quote_items usa NEW.event_id, que esa tabla no tiene, y el
            // UPDATE falla. Quitarlo solo no basta: update_total_quote, en un UPDATE, suma la línea nueva
            // completa sin restar la anterior, y el total quedaría mal sin que nadie lo note.
            await ctx.db.query('UPDATE quote_items SET quantity = 12 WHERE quote_id = $1 AND variant_id = $2', [id, MESA]);

            const fila = await ctx.db.query<{ quantity: number }>('SELECT quantity FROM quote_items WHERE quote_id = $1 AND variant_id = $2', [id, MESA]);
            assert.equal(fila.rows[0]?.quantity, 12);
            assert.equal((await cotizacion(id)).total, TOTAL_INICIAL + 2 * 40000); // dos mesas más
        });
});
