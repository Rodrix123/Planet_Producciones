import './style.css';
import './shared/panelRail.css';
import './consulta.css';
import { apiFetch, exigirSesion } from './shared/api';
import { initPanelLayout } from './shared/layout';
import { esc } from './shared/panelShell';
import { conectarPaginacion, htmlPorPagina, pintarPaginacion } from './consultaPaginacion';
import { guardarPosicionDirectorio, posicionAlRegresar } from './consultaRetorno';
import {
    DIRECTORIO_INICIAL,
    ESTADO_LABEL,
    aParametros,
    deParametros,
    formatearFechaCorta,
    hayFiltros,
    idDeCliente,
    iniciales,
    plural,
    rutaPerfil,
    textoIntervalo,
    type EstadoCotizacion,
    type RespuestaDirectorio,
    type ResumenCliente,
    type VistaDirectorio
} from './shared/consultaDatos';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const estadoEl = $('estado');
const listaEl = $('listaClientes');
const filtrosEl = $('filtros');
const filtrosFijosEl = $('filtros').parentElement as HTMLElement;
const conteoEl = $('conteo');
const pieEl = $('pieDirectorio');
const intervaloEl = $('intervalo');
const paginacionEl = $('paginacion');
const fNombre = $<HTMLInputElement>('fNombre');
const fEstado = $<HTMLSelectElement>('fEstado');
const fDesde = $<HTMLInputElement>('fDesde');
const fHasta = $<HTMLInputElement>('fHasta');
const fLimpiar = $('fLimpiar');

/** Filtros, página y tamaño de página; se reflejan en la URL para recargar o volver sin perderlos. */
const vista: VistaDirectorio = deParametros(new URLSearchParams(location.search), DIRECTORIO_INICIAL);
/** La petición en curso: al pedir otra (escribir rápido, cambiar de página), la anterior se cancela. */
let peticion: AbortController | null = null;
let primeraCarga = true;
let esperaNombre: ReturnType<typeof setTimeout> | undefined;

// ---------- Vista en la URL ----------
function actualizarUrl(): void {
    const busqueda = aParametros(vista, DIRECTORIO_INICIAL).toString();
    history.replaceState(history.state, '', busqueda ? `?${busqueda}` : location.pathname);
}

function ponerFiltrosEnPantalla(): void {
    fNombre.value = vista.nombre;
    fEstado.value = vista.estado;
    fDesde.value = vista.desde;
    fHasta.value = vista.hasta;
    fHasta.min = vista.desde;
}

/** Un filtro nuevo cambia los resultados: se vuelve a la primera página. */
function cambiarFiltros(): void {
    vista.nombre = fNombre.value;
    vista.estado = fEstado.value;
    vista.desde = fDesde.value;
    vista.hasta = fHasta.value;
    vista.pagina = 1;
    fHasta.min = vista.desde;
    void cargar();
}

function limpiarFiltros(): void {
    Object.assign(vista, { nombre: '', estado: '', desde: '', hasta: '', pagina: 1 });
    ponerFiltrosEnPantalla();
    void cargar();
    fNombre.focus();
}

/**
 * Con la barra de filtros fija arriba, el navegador debe saber cuánto mide para que el
 * elemento que recibe el foco con el teclado no quede tapado debajo de ella
 * (scroll-padding-top). Si la barra no está fija (teléfono), no se reserva nada.
 */
function ajustarEspacioDeFoco(): void {
    const fija = getComputedStyle(filtrosFijosEl).position === 'sticky';
    document.documentElement.style.scrollPaddingTop = fija
        ? `${Math.ceil(filtrosFijosEl.getBoundingClientRect().height) + 12}px`
        : '';
}

// ---------- Lista ----------
function textoConteo(d: RespuestaDirectorio): string {
    const quienes = hayFiltros(vista)
        ? `${d.paginacion.total} de ${plural(d.registrados, 'cliente registrado', 'clientes registrados')}`
        : plural(d.registrados, 'cliente registrado', 'clientes registrados');
    return `${quienes} · ${plural(d.eventos, 'evento', 'eventos')} · ${plural(d.cotizaciones, 'cotización', 'cotizaciones')} sin evento`;
}

function filaCliente(c: ResumenCliente): string {
    const contacto = [c.correo, c.telefono].filter(Boolean).map((t) => esc(t as string)).join(' · ');
    const cifras = `${plural(c.eventos, 'evento', 'eventos')} · ${plural(c.cotizaciones, 'cotización', 'cotizaciones')} sin evento`;

    return `
        <a class="consulta-cliente" href="${esc(rutaPerfil(c.id))}" data-cliente="${esc(idDeCliente(c.id))}">
            <span class="avatar consulta-avatar" aria-hidden="true">${esc(iniciales(c.nombre))}</span>
            <span class="consulta-cliente-info">
                <span class="empleado-nombre">${esc(c.nombre)}</span>
                ${contacto ? `<span class="empleado-sub">${contacto}</span>` : ''}
            </span>
            <span class="consulta-cliente-cifras">
                <span>${esc(cifras)}</span>
                ${c.proximoEvento ? `<span class="consulta-proximo">Próximo: ${esc(formatearFechaCorta(c.proximoEvento))}</span>` : ''}
            </span>
            <i class="fa-solid fa-chevron-right consulta-cliente-flecha" aria-hidden="true"></i>
        </a>`;
}

function pintar(d: RespuestaDirectorio): void {
    fLimpiar.hidden = !hayFiltros(vista);
    conteoEl.textContent = textoConteo(d);

    if (d.clientes.length === 0) {
        listaEl.innerHTML = d.registrados === 0
            ? `<div class="empty-state"><i class="fa-solid fa-address-book consulta-vacio-icono" aria-hidden="true"></i>Todavía no hay clientes registrados. Aparecerán aquí cuando llegue la primera cotización.</div>`
            : `<div class="empty-state"><i class="fa-solid fa-filter-circle-xmark consulta-vacio-icono" aria-hidden="true"></i>Ningún cliente coincide con los filtros. Prueba con otra fecha u otro estado, o limpia la búsqueda.</div>`;
        pieEl.hidden = true;
        return;
    }

    listaEl.innerHTML = d.clientes.map(filaCliente).join('');
    intervaloEl.textContent = textoIntervalo(d.paginacion, 'cliente', 'clientes');
    pintarPaginacion(paginacionEl, d.paginacion.pagina, d.paginacion.totalPaginas);
    pieEl.hidden = false;
}

function mostrarError(): void {
    estadoEl.hidden = false;
    estadoEl.classList.add('error');
    estadoEl.innerHTML = `
        <p>No se pudieron cargar los clientes. Verifica tu conexión e intenta de nuevo.</p>
        <button type="button" class="btn btn-secondary btn-sm consulta-reintentar" id="btnReintentar">
            <i class="fa-solid fa-rotate-right"></i> Reintentar
        </button>`;
    $('btnReintentar').addEventListener('click', () => void cargar());
    listaEl.hidden = true;
    pieEl.hidden = true;
}

/** Pide al servidor la página de clientes que corresponde a la vista. true si la pintó. */
async function cargar(): Promise<boolean> {
    peticion?.abort();
    const esta = (peticion = new AbortController());
    actualizarUrl();

    if (primeraCarga) {
        estadoEl.hidden = false;
        estadoEl.classList.remove('error');
        estadoEl.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Cargando clientes...';
    }
    listaEl.setAttribute('aria-busy', 'true');

    try {
        const res = await apiFetch(`/api/consulta/clientes?${aParametros(vista)}`, { signal: esta.signal });
        if (!res.ok) throw new Error(`Respuesta ${res.status}`);
        const datos = (await res.json()) as RespuestaDirectorio;
        if (esta !== peticion) return false;

        // El servidor ajusta una página que ya no existe a la última.
        vista.pagina = datos.paginacion.pagina;
        actualizarUrl();
        primeraCarga = false;
        estadoEl.hidden = true;
        filtrosEl.hidden = false;
        listaEl.hidden = false;
        pintar(datos);
        return true;
    } catch (err) {
        if (esta !== peticion || (err as Error).name === 'AbortError') return false;
        console.error(err);
        mostrarError();
        return false;
    } finally {
        if (esta === peticion) listaEl.removeAttribute('aria-busy');
    }
}

/** Al cambiar de página, la lista vuelve a empezar justo debajo de la barra de filtros. */
function irAlInicioDeLaLista(): void {
    if (listaEl.getBoundingClientRect().top < 0) listaEl.scrollIntoView({ block: 'start' });
}

/** Si se vuelve de un perfil, la lista queda donde estaba y el foco en ese cliente. */
function restaurarPosicion(): void {
    const posicion = posicionAlRegresar(location.search);
    if (!posicion) return;
    window.scrollTo(0, posicion.scroll);
    listaEl.querySelector<HTMLElement>(`[data-cliente="${CSS.escape(posicion.cliente)}"]`)?.focus({ preventScroll: true });
}

// ---------- Inicio ----------
document.addEventListener('DOMContentLoaded', async () => {
    const sesion = await exigirSesion('administrador');
    initPanelLayout(sesion);
    // La posición al volver de un perfil la pone esta página cuando llegan los clientes.
    history.scrollRestoration = 'manual';

    // El alto de la barra fija cambia con el ancho y con "Limpiar filtros".
    new ResizeObserver(ajustarEspacioDeFoco).observe(filtrosFijosEl, { box: 'border-box' });
    window.addEventListener('resize', ajustarEspacioDeFoco);

    (Object.keys(ESTADO_LABEL) as EstadoCotizacion[]).forEach((estado) => {
        fEstado.add(new Option(ESTADO_LABEL[estado], estado));
    });
    ponerFiltrosEnPantalla();

    // Escribir el nombre pide resultados al hacer una pausa, no con cada letra.
    fNombre.addEventListener('input', () => {
        clearTimeout(esperaNombre);
        esperaNombre = setTimeout(cambiarFiltros, 300);
    });
    fEstado.addEventListener('change', cambiarFiltros);
    fDesde.addEventListener('change', cambiarFiltros);
    fHasta.addEventListener('change', cambiarFiltros);
    fLimpiar.addEventListener('click', limpiarFiltros);

    $('porPagina').outerHTML = htmlPorPagina('fPorPagina', vista.porPagina);
    $<HTMLSelectElement>('fPorPagina').addEventListener('change', (evento) => {
        vista.porPagina = Number((evento.target as HTMLSelectElement).value);
        vista.pagina = 1;
        void cargar();
    });
    conectarPaginacion(paginacionEl, async (pagina) => {
        vista.pagina = pagina;
        if (await cargar()) irAlInicioDeLaLista();
    });

    // Al abrir un perfil se recuerda cómo estaba el directorio, para volver igual.
    listaEl.addEventListener('click', (evento) => {
        const enlace = (evento.target as HTMLElement).closest<HTMLAnchorElement>('a[data-cliente]');
        if (enlace) guardarPosicionDirectorio({ busqueda: location.search, scroll: window.scrollY, cliente: enlace.dataset.cliente! });
    });

    if (await cargar()) restaurarPosicion();
});
