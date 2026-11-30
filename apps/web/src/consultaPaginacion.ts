// Controles de paginación del directorio de clientes: botones Anterior/Siguiente con los números
// de página y el selector de registros por página. Solo pintan y avisan; quién pide la página
// (en memoria o al servidor) lo decide cada vista.

import { esc } from './shared/panelShell';
import { TAMANOS_DE_PAGINA, paginasVisibles } from './shared/consultaDatos';

/** Botones de una página `pagina` de `totalPaginas`. En el móvil se cambian por "Página X de Y". */
export function htmlPaginacion(pagina: number, totalPaginas: number): string {
    const numeros = paginasVisibles(pagina, totalPaginas).map((n) => n === null
        ? '<span class="servicios-salto" aria-hidden="true">…</span>'
        : `<button type="button" class="servicios-pagina" data-pagina="${n}" aria-label="Página ${n}"${n === pagina ? ' aria-current="page"' : ''}>${n}</button>`
    ).join('');

    return `
        <button type="button" class="btn btn-secondary btn-sm" data-pagina="${pagina - 1}" data-foco="anterior"${pagina === 1 ? ' disabled' : ''}>
            <i class="fa-solid fa-chevron-left" aria-hidden="true"></i> Anterior
        </button>
        <span class="servicios-numeros">${numeros}</span>
        <span class="servicios-pagina-actual">Página ${pagina} de ${totalPaginas}</span>
        <button type="button" class="btn btn-secondary btn-sm" data-pagina="${pagina + 1}" data-foco="siguiente"${pagina === totalPaginas ? ' disabled' : ''}>
            Siguiente <i class="fa-solid fa-chevron-right" aria-hidden="true"></i>
        </button>`;
}

/** Pinta los botones en `nav` y lo oculta si hay una sola página. */
export function pintarPaginacion(nav: HTMLElement, pagina: number, totalPaginas: number): void {
    nav.hidden = totalPaginas <= 1;
    nav.innerHTML = totalPaginas <= 1 ? '' : htmlPaginacion(pagina, totalPaginas);
}

/**
 * Escucha los botones de `nav`. `alCambiar` pide y pinta la página (puede tardar, si va al
 * servidor); después, como los botones se vuelven a dibujar, el foco vuelve al mismo control
 * o a la página actual.
 */
export function conectarPaginacion(nav: HTMLElement, alCambiar: (pagina: number) => void | Promise<void>): void {
    nav.addEventListener('click', async (evento) => {
        const boton = (evento.target as HTMLElement).closest<HTMLButtonElement>('button[data-pagina]');
        if (!boton || boton.disabled) return;
        const foco = boton.dataset.foco;
        await alCambiar(Number(boton.dataset.pagina));
        const mismo = foco ? nav.querySelector<HTMLButtonElement>(`[data-foco="${foco}"]`) : null;
        (mismo && !mismo.disabled ? mismo : nav.querySelector<HTMLElement>('[aria-current="page"]'))
            ?.focus({ preventScroll: true });
    });
}

/** Selector "10 por página" con los tamaños que acepta la API. */
export function htmlPorPagina(id: string, seleccionado: number): string {
    const opciones = TAMANOS_DE_PAGINA.map((n) =>
        `<option value="${n}"${n === seleccionado ? ' selected' : ''}>${esc(`${n} por página`)}</option>`).join('');
    return `<label class="consulta-por-pagina" for="${id}"><span class="consulta-oculto">Registros por página</span>
        <select id="${id}">${opciones}</select></label>`;
}
