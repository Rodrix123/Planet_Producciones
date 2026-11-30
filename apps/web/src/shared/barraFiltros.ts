// Barra de filtros de las listas "Cotizaciones" y "En proceso": lee sus controles y avisa cuando
// cambian. El marcado está en el HTML de cada página (ids filtros, fTexto, fEstado, fDesde,
// fHasta y fLimpiar) y sus estilos propios, en filtrosLista.css.

import { hayFiltros, type FiltrosCotizacion } from './filtrosCotizaciones';

export interface BarraFiltros {
    leer(): FiltrosCotizacion;
    /** Se ve solo con la lista: no mientras carga ni en el detalle. Los valores se conservan. */
    mostrar(visible: boolean): void;
    /** Deja "Limpiar filtros" solo cuando hay algo que limpiar. */
    actualizarLimpiar(): void;
}

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

export function iniciarBarraFiltros(alCambiar: () => void): BarraFiltros {
    const barra = $('filtros');
    const barraFija = barra.parentElement as HTMLElement;
    const fTexto = $<HTMLInputElement>('fTexto');
    const fEstado = $<HTMLSelectElement>('fEstado');
    const fDesde = $<HTMLInputElement>('fDesde');
    const fHasta = $<HTMLInputElement>('fHasta');
    const fLimpiar = $('fLimpiar');

    const leer = (): FiltrosCotizacion =>
        ({ texto: fTexto.value, estado: fEstado.value, desde: fDesde.value, hasta: fHasta.value });

    fTexto.addEventListener('input', alCambiar);
    fEstado.addEventListener('change', alCambiar);
    fDesde.addEventListener('change', () => {
        fHasta.min = fDesde.value;
        alCambiar();
    });
    fHasta.addEventListener('change', alCambiar);
    fLimpiar.addEventListener('click', () => {
        fTexto.value = '';
        fEstado.value = '';
        fDesde.value = '';
        fHasta.value = '';
        fHasta.min = '';
        alCambiar();
        fTexto.focus();
    });

    // Con la barra fija arriba, el navegador debe saber cuánto mide para que el elemento que
    // recibe el foco con el teclado no quede tapado debajo de ella. Si no está fija (detalle,
    // teléfono), no se reserva nada.
    const ajustarEspacioDeFoco = (): void => {
        const fija = getComputedStyle(barraFija).position === 'sticky';
        document.documentElement.style.scrollPaddingTop = fija
            ? `${Math.ceil(barraFija.getBoundingClientRect().height) + 12}px`
            : '';
    };
    new ResizeObserver(ajustarEspacioDeFoco).observe(barraFija, { box: 'border-box' });
    window.addEventListener('resize', ajustarEspacioDeFoco);

    return {
        leer,
        mostrar(visible) {
            barra.hidden = !visible;
        },
        actualizarLimpiar() {
            fLimpiar.hidden = !hayFiltros(leer());
        }
    };
}
