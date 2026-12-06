import { esc } from './shared/panelShell';
import { conectarPaginacion, pintarPaginacion } from './consultaPaginacion';
import {
    SERVICIOS_POR_PAGINA,
    categoriasDeServicios,
    filtrarServicios,
    paginar,
    plural,
    type ServicioCotizado
} from './shared/consultaDatos';
import { formatearCOP } from './shared/formatoCOP';

function fila(item: ServicioCotizado): string {
    return `
        <tr role="row">
            <td role="cell" class="servicios-nombre" data-etiqueta="Servicio">
                <strong>${esc(item.nombre)}</strong>
                ${item.descripcion ? `<span class="servicios-incluye">Incluye: ${esc(item.descripcion)}</span>` : ''}
                ${item.nota ? `<span class="servicios-nota"><i class="fa-solid fa-note-sticky" aria-hidden="true"></i> ${esc(item.nota)}</span>` : ''}
            </td>
            <td role="cell" class="servicios-categoria" data-etiqueta="Categoría">${esc(item.tag)}</td>
            <td role="cell" class="num servicios-cantidad" data-etiqueta="Cant.">${item.cantidad}</td>
            <td role="cell" class="num servicios-unitario" data-etiqueta="Valor unitario">${esc(formatearCOP(item.precioUnit))}</td>
            <td role="cell" class="num servicios-subtotal" data-etiqueta="Subtotal">${esc(formatearCOP(item.precioUnit * item.cantidad))}</td>
        </tr>`;
}

/**
 * Tabla compacta de los servicios de una cotización, con búsqueda, filtro por categoría y
 * páginas de SERVICIOS_POR_PAGINA. Filtra en memoria y solo dibuja la página visible, así que
 * cientos de servicios no la vuelven lenta.
 */
export function montarTablaServicios(contenedor: HTMLElement, items: ServicioCotizado[]): void {
    const estado = { texto: '', categoria: '', pagina: 1 };

    contenedor.innerHTML = `
        <div class="servicios-barra">
            <label class="filtro servicios-busqueda">
                <span><i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i> Buscar servicio</span>
                <input type="search" data-rol="texto" placeholder="Nombre, descripción o nota" autocomplete="off">
            </label>
            <label class="filtro servicios-filtro-categoria">
                <span><i class="fa-solid fa-layer-group" aria-hidden="true"></i> Categoría</span>
                <select data-rol="categoria"></select>
            </label>
        </div>
        <p class="servicios-conteo" data-rol="conteo" role="status"></p>
        <div class="servicios-marco" data-rol="marco">
            <table class="servicios-tabla" role="table">
                <caption class="consulta-oculto">Servicios cotizados</caption>
                <thead>
                    <tr role="row">
                        <th role="columnheader" scope="col">Servicio</th>
                        <th role="columnheader" scope="col">Categoría</th>
                        <th role="columnheader" scope="col" class="num">Cant.</th>
                        <th role="columnheader" scope="col" class="num">Valor unitario</th>
                        <th role="columnheader" scope="col" class="num">Subtotal</th>
                    </tr>
                </thead>
                <tbody data-rol="filas"></tbody>
            </table>
        </div>
        <div class="servicios-sin-resultados" data-rol="vacio" hidden>
            <p>Ningún servicio coincide con la búsqueda.</p>
            <button type="button" class="btn btn-secondary btn-sm" data-rol="limpiar">
                <i class="fa-solid fa-filter-circle-xmark" aria-hidden="true"></i> Limpiar búsqueda
            </button>
        </div>
        <nav class="servicios-paginacion" data-rol="paginacion" aria-label="Páginas de servicios" hidden></nav>`;

    const parte = <T extends HTMLElement>(rol: string) => contenedor.querySelector(`[data-rol="${rol}"]`) as T;
    const texto = parte<HTMLInputElement>('texto');
    const categoria = parte<HTMLSelectElement>('categoria');
    const conteo = parte('conteo');
    const marco = parte('marco');
    const filas = parte('filas');
    const vacio = parte('vacio');
    const paginacion = parte('paginacion');

    // Con la API del DOM, el texto de una categoría nunca se interpreta como HTML.
    categoria.add(new Option(`Todas (${items.length})`, ''));
    for (const c of categoriasDeServicios(items)) categoria.add(new Option(`${c.categoria} (${c.cantidad})`, c.categoria));

    function pintar(): void {
        const filtrados = filtrarServicios(items, estado);
        const p = paginar(filtrados, estado.pagina, SERVICIOS_POR_PAGINA);
        estado.pagina = p.pagina;

        filas.innerHTML = p.elementos.map(fila).join('');
        marco.hidden = p.total === 0;
        vacio.hidden = p.total !== 0;

        const deTotal = p.total === items.length ? '' : ` (filtrados de ${items.length})`;
        conteo.textContent = p.total === 0
            ? `0 de ${plural(items.length, 'servicio', 'servicios')}`
            : `Mostrando ${p.desde}–${p.hasta} de ${plural(p.total, 'servicio', 'servicios')}${deTotal}`;

        pintarPaginacion(paginacion, p.pagina, p.totalPaginas);
    }

    /** Tras cambiar de página, el inicio de la tabla no debe quedar tapado por el encabezado fijo. */
    function mostrarInicioDeTabla(): void {
        const fijo = document.querySelector('.consulta-detalle-fijo');
        const limite = fijo ? fijo.getBoundingClientRect().bottom : 0;
        const inicio = contenedor.getBoundingClientRect().top;
        if (inicio < limite) window.scrollBy(0, inicio - limite - 12);
    }

    texto.addEventListener('input', () => {
        estado.texto = texto.value;
        estado.pagina = 1;
        pintar();
    });
    categoria.addEventListener('change', () => {
        estado.categoria = categoria.value;
        estado.pagina = 1;
        pintar();
    });
    parte('limpiar').addEventListener('click', () => {
        estado.texto = texto.value = '';
        estado.categoria = categoria.value = '';
        estado.pagina = 1;
        pintar();
        texto.focus();
    });
    conectarPaginacion(paginacion, (pagina) => {
        estado.pagina = pagina;
        pintar();
        mostrarInicioDeTabla();
    });

    pintar();
}
