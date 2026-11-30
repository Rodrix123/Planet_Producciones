// Pruebas de los filtros de las listas "Cotizaciones" y "En proceso". Son funciones puras: no
// necesitan navegador ni servidor.
//
// Ejecutar:  npm run test --workspace apps/web

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    filtrarCotizaciones,
    hayFiltros,
    textoConteo,
    type CotizacionFiltrable,
    type FiltrosCotizacion
} from '../src/shared/filtrosCotizaciones';

const SIN_FILTROS: FiltrosCotizacion = { texto: '', estado: '', desde: '', hasta: '' };

const LISTA: CotizacionFiltrable[] = [
    { clienteNombre: 'María José Pérez', numeroReferencia: 'PL-2026-0003', tipoEvento: 'Boda VIP / Matrimonio', lugar: 'Salón Los Cedros', fechaEvento: '2026-12-15', estado: 'recibida' },
    { clienteNombre: 'Andrés Gómez', numeroReferencia: 'PL-2026-0002', tipoEvento: 'Grado / Prom Night', lugar: null, fechaEvento: '2027-01-20', estado: 'en_revision' },
    { clienteNombre: 'Colegio San José', numeroReferencia: 'PL-2026-0001', tipoEvento: null, lugar: 'Club Campestre', fechaEvento: null, estado: 'recibida' }
];

function referencias(filtros: Partial<FiltrosCotizacion>): string[] {
    return filtrarCotizaciones(LISTA, { ...SIN_FILTROS, ...filtros }).map((c) => c.numeroReferencia.slice(-1));
}

describe('búsqueda', () => {
    it('sin filtros devuelve todo, en el orden recibido', () => {
        assert.deepEqual(referencias({}), ['3', '2', '1']);
    });

    it('ignora tildes, mayúsculas y espacios de más', () => {
        assert.deepEqual(referencias({ texto: '  MARIA   jose ' }), ['3']);
    });

    it('mira cliente, referencia, tipo de evento y lugar', () => {
        assert.deepEqual(referencias({ texto: 'gomez' }), ['2']);
        assert.deepEqual(referencias({ texto: '0001' }), ['1']);
        assert.deepEqual(referencias({ texto: 'boda' }), ['3']);
        assert.deepEqual(referencias({ texto: 'campestre' }), ['1']);
    });

    it('exige todas las palabras, en cualquier orden y campo', () => {
        assert.deepEqual(referencias({ texto: 'cedros maria' }), ['3']);
        assert.deepEqual(referencias({ texto: 'maria campestre' }), []);
    });

    it('no confunde un tipo o lugar vacío con el texto "null"', () => {
        assert.deepEqual(referencias({ texto: 'null' }), []);
    });
});

describe('estado y fecha del evento', () => {
    it('filtra por estado', () => {
        assert.deepEqual(referencias({ estado: 'en_revision' }), ['2']);
    });

    it('incluye los dos extremos del rango', () => {
        assert.deepEqual(referencias({ desde: '2026-12-15', hasta: '2027-01-20' }), ['3', '2']);
    });

    it('acepta un solo extremo', () => {
        assert.deepEqual(referencias({ desde: '2027-01-01' }), ['2']);
        assert.deepEqual(referencias({ hasta: '2026-12-31' }), ['3']);
    });

    it('con un rango activo oculta las que no tienen fecha', () => {
        assert.ok(!referencias({ desde: '2000-01-01' }).includes('1'));
        assert.ok(!referencias({ hasta: '2100-01-01' }).includes('1'));
    });

    it('combina todos los filtros', () => {
        assert.deepEqual(referencias({ texto: 'jose', estado: 'recibida', desde: '2026-12-01' }), ['3']);
        assert.deepEqual(referencias({ texto: 'jose', estado: 'en_revision' }), []);
    });
});

describe('barra de filtros', () => {
    it('solo hay filtros si alguno tiene valor; los espacios no cuentan', () => {
        assert.equal(hayFiltros(SIN_FILTROS), false);
        assert.equal(hayFiltros({ ...SIN_FILTROS, texto: '   ' }), false);
        for (const campo of ['texto', 'estado', 'desde', 'hasta'] as const) {
            assert.equal(hayFiltros({ ...SIN_FILTROS, [campo]: 'x' }), true, campo);
        }
    });

    it('cuenta en singular y plural, y "N de M" mientras se filtra', () => {
        assert.equal(textoConteo(1, 1, false, 'cotización', 'cotizaciones'), '1 cotización');
        assert.equal(textoConteo(3, 3, false, 'cotización', 'cotizaciones'), '3 cotizaciones');
        assert.equal(textoConteo(0, 3, true, 'evento', 'eventos'), '0 de 3 eventos');
        assert.equal(textoConteo(1, 1, true, 'evento', 'eventos'), '1 de 1 evento');
    });
});
