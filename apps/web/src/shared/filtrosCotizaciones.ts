// Filtros de las listas "Cotizaciones" y "En proceso" de la administradora, sin DOM: qué se
// filtra y cómo se cuenta. barraFiltros.ts lee los controles y cada página pinta el resultado.

import { normalizarTexto, plural } from './consultaDatos';

export interface FiltrosCotizacion {
    texto: string;
    estado: string;
    desde: string; // YYYY-MM-DD o ''
    hasta: string; // YYYY-MM-DD o ''
}

/** Lo que se usa de una cotización de GET /api/cotizaciones para filtrarla. */
export interface CotizacionFiltrable {
    clienteNombre: string;
    numeroReferencia: string;
    tipoEvento: string | null;
    lugar: string | null;
    fechaEvento: string | null; // YYYY-MM-DD
    estado: string;
}

export function hayFiltros(f: FiltrosCotizacion): boolean {
    return normalizarTexto(f.texto) !== '' || f.estado !== '' || f.desde !== '' || f.hasta !== '';
}

/**
 * Combina los filtros y conserva el orden recibido (el servidor manda primero la más nueva).
 * La búsqueda mira cliente, referencia, tipo de evento y lugar; con varias palabras, cada una
 * debe aparecer en alguno de ellos. Las fechas son las del evento: una cotización sin fecha no
 * se puede ubicar en un rango, así que con un rango activo se oculta.
 */
export function filtrarCotizaciones<T extends CotizacionFiltrable>(cotizaciones: T[], f: FiltrosCotizacion): T[] {
    const palabras = normalizarTexto(f.texto).split(' ').filter(Boolean);

    return cotizaciones.filter((c) => {
        if (f.estado && c.estado !== f.estado) return false;
        if ((f.desde || f.hasta) && !c.fechaEvento) return false;
        if (f.desde && c.fechaEvento! < f.desde) return false;
        if (f.hasta && c.fechaEvento! > f.hasta) return false;
        if (palabras.length === 0) return true;
        const texto = normalizarTexto(`${c.clienteNombre} ${c.numeroReferencia} ${c.tipoEvento ?? ''} ${c.lugar ?? ''}`);
        return palabras.every((p) => texto.includes(p));
    });
}

/** "3 cotizaciones" o, mientras se filtra, "1 de 3 cotizaciones". */
export function textoConteo(visibles: number, total: number, filtrando: boolean, uno: string, varios: string): string {
    return filtrando ? `${visibles} de ${plural(total, uno, varios)}` : plural(total, uno, varios);
}
