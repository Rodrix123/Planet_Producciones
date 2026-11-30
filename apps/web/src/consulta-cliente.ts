// Perfil de un cliente en el directorio (consulta-cliente.html?id=<cliente>): sus datos, cuántos
// eventos y cotizaciones sin evento tiene y, en dos pestañas, esos registros en una tabla con
// búsqueda, filtros, orden y páginas que resuelve el servidor. Solo lectura.

import './style.css';
import './shared/panelRail.css';
import './consulta.css';
import { apiFetch, exigirSesion } from './shared/api';
import { initPanelLayout } from './shared/layout';
import { esc } from './shared/panelShell';
import { conectarPaginacion, htmlPorPagina, pintarPaginacion } from './consultaPaginacion';
import { marcarRegreso, rutaDirectorio } from './consultaRetorno';
import { iniciarVistaDetalle, type RegistroDeCliente } from './consultaVistaDetalle';
import {
    ESTADO_LABEL,
    ESTADOS_POR_TIPO,
    ID_SIN_CLIENTE,
    ORDEN_LABEL,
    REGISTROS_INICIAL,
    aParametros,
    deParametros,
    formatearCOP,
    formatearFechaCorta,
    formatearHora,
    hayFiltros,
    hoyEnColombia,
    iniciales,
    lugarTexto,
    nombreEvento,
    textoIntervalo,
    type OrdenRegistros,
    type PerfilCliente,
    type RegistroConsulta,
    type RespuestaRegistros,
    type TipoRegistro,
    type VistaRegistros
} from './shared/consultaDatos';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const estadoPerfil = $('estadoPerfil');
const perfilEl = $('perfil');
const panel = $('panelRegistros');
const estadoRegistros = $('estadoRegistros');
const marco = $('marcoRegistros');
const filas = $('filasRegistros');
const vacio = $('vacioRegistros');
const pie = $('pieRegistros');
const intervalo = $('intervaloRegistros');
const paginacionEl = $('paginacionRegistros');
const rBuscar = $<HTMLInputElement>('rBuscar');
const rEstado = $<HTMLSelectElement>('rEstado');
const rDesde = $<HTMLInputElement>('rDesde');
const rHasta = $<HTMLInputElement>('rHasta');
const rOrden = $<HTMLSelectElement>('rOrden');
const rLimpiar = $('rLimpiar');
const pestanas = [...document.querySelectorAll<HTMLButtonElement>('[role="tab"][data-tipo]')];

const TEXTOS: Record<TipoRegistro, { titulo: string; fecha: string; uno: string; varios: string; ninguno: string }> = {
    eventos: {
        titulo: 'Eventos agendados',
        fecha: 'Fecha del evento',
        uno: 'evento',
        varios: 'eventos',
        ninguno: 'Este cliente todavía no tiene eventos agendados.'
    },
    cotizaciones: {
        titulo: 'Cotizaciones sin evento',
        fecha: 'Fecha prevista',
        uno: 'cotización',
        varios: 'cotizaciones',
        ninguno: 'Este cliente no tiene cotizaciones pendientes de convertirse en evento.'
    }
};

const parametros = new URLSearchParams(location.search);
/** Id del cliente tal como va en la URL: un número o "sin-cliente". */
const idCliente = parametros.get('id')?.trim() ?? '';
/** Pestaña, filtros, orden y página; se reflejan en la URL para recargar o compartir el enlace. */
const vista: VistaRegistros = deParametros(parametros, REGISTROS_INICIAL);

let perfil: PerfilCliente | null = null;
/** Registros de la página visible, para abrir su detalle sin volver a pedirlos. */
let visibles: RegistroConsulta[] = [];
let peticion: AbortController | null = null;
/** true mientras la pestaña no ha mostrado nada: la primera carga muestra "Cargando...". */
let pestanaSinDatos = true;
let esperaBusqueda: ReturnType<typeof setTimeout> | undefined;
/** Cotización cuyo detalle se abrió, para devolverle el foco al volver. */
let filaOrigen: number | null = null;

// ---------- Vista en la URL ----------
function actualizarUrl(): void {
    const busqueda = new URLSearchParams({ id: idCliente });
    aParametros(vista, REGISTROS_INICIAL).forEach((valor, clave) => busqueda.set(clave, valor));
    history.replaceState(history.state, '', `?${busqueda}`);
}

/** Un estado que no corresponde a la pestaña (p. ej. "programada" en cotizaciones) no se aplica. */
function ajustarEstadoAlTipo(): void {
    if (vista.estado && !(ESTADOS_POR_TIPO[vista.tipo] as string[]).includes(vista.estado)) vista.estado = '';
}

function ponerFiltrosEnPantalla(): void {
    rEstado.length = 1; // conserva "Todos los estados"
    for (const estado of ESTADOS_POR_TIPO[vista.tipo]) rEstado.add(new Option(ESTADO_LABEL[estado], estado));
    rBuscar.value = vista.buscar;
    rEstado.value = vista.estado;
    rDesde.value = vista.desde;
    rHasta.value = vista.hasta;
    rHasta.min = vista.desde;
    rOrden.value = vista.orden;
}

/** Cambiar un filtro o el orden cambia los resultados: se vuelve a la primera página. */
function cambiarFiltros(): void {
    clearTimeout(esperaBusqueda);
    Object.assign(vista, {
        buscar: rBuscar.value,
        estado: rEstado.value,
        desde: rDesde.value,
        hasta: rHasta.value,
        orden: rOrden.value as OrdenRegistros,
        pagina: 1
    });
    rHasta.min = vista.desde;
    void cargarRegistros();
}

function limpiarFiltros(): void {
    Object.assign(vista, { buscar: '', estado: '', desde: '', hasta: '', pagina: 1 });
    ponerFiltrosEnPantalla();
    void cargarRegistros();
    rBuscar.focus();
}

// ---------- Pestañas ----------
/** Marca la pestaña y prepara la tabla y los filtros para su tipo de registro (sin pedir datos). */
function activarPestana(tipo: TipoRegistro, enfocar = false): void {
    if (vista.tipo !== tipo) {
        // Búsqueda, fechas y orden se conservan; la página y un estado de la otra pestaña no.
        vista.tipo = tipo;
        vista.pagina = 1;
        pestanaSinDatos = true;
    }
    ajustarEstadoAlTipo();
    ponerFiltrosEnPantalla();

    for (const boton of pestanas) {
        const activa = boton.dataset.tipo === tipo;
        boton.setAttribute('aria-selected', String(activa));
        boton.tabIndex = activa ? 0 : -1;
        if (activa) {
            panel.setAttribute('aria-labelledby', boton.id);
            if (enfocar) boton.focus();
        }
    }
    $('columnaFecha').textContent = TEXTOS[tipo].fecha;
    $('tituloTabla').textContent = TEXTOS[tipo].titulo;
}

/** Flechas, Inicio y Fin recorren las pestañas; al llegar a una, se muestra (activación automática). */
function moverEntrePestanas(evento: KeyboardEvent): void {
    const actual = pestanas.findIndex((p) => p.dataset.tipo === vista.tipo);
    const destino: Record<string, number> = {
        ArrowRight: (actual + 1) % pestanas.length,
        ArrowLeft: (actual - 1 + pestanas.length) % pestanas.length,
        Home: 0,
        End: pestanas.length - 1
    };
    if (!(evento.key in destino)) return;
    evento.preventDefault();
    elegirPestana(pestanas[destino[evento.key]!]!.dataset.tipo as TipoRegistro, true);
}

function elegirPestana(tipo: TipoRegistro, enfocar = false): void {
    const cambia = tipo !== vista.tipo;
    activarPestana(tipo, enfocar);
    if (cambia) void cargarRegistros();
}

// ---------- Encabezado del perfil ----------
function itemContacto(icono: string, texto: string | null, faltante: string): string {
    return `<li${texto ? '' : ' class="perfil-sin-dato"'}><i class="${icono}" aria-hidden="true"></i> ${esc(texto || faltante)}</li>`;
}

function pintarPerfil(p: PerfilCliente): void {
    const { cliente } = p;
    document.title = `${cliente.nombre} | Directorio de clientes | Planet Producciones`;
    $('migaCliente').textContent = cliente.nombre;
    $('perfilAvatar').textContent = iniciales(cliente.nombre);
    $('perfilNombre').textContent = cliente.nombre;
    $('perfilContacto').innerHTML = cliente.id === null
        ? '<li class="perfil-sin-dato"><i class="fa-solid fa-circle-info" aria-hidden="true"></i> Cotizaciones que no están asociadas a ningún cliente.</li>'
        : itemContacto('fa-regular fa-envelope', cliente.correo, 'Sin correo registrado') +
          itemContacto('fa-solid fa-phone', cliente.telefono, 'Sin teléfono registrado');
    $('cifraEventos').textContent = String(p.eventos);
    $('cifraCotizaciones').textContent = String(p.cotizaciones);
    for (const tipo of ['eventos', 'cotizaciones'] as const) {
        document.querySelector(`[data-cuenta="${tipo}"]`)!.textContent = `(${p[tipo]})`;
    }
}

function mostrarFallaPerfil(noExiste: boolean): void {
    estadoPerfil.hidden = false;
    estadoPerfil.classList.add('error');
    estadoPerfil.innerHTML = noExiste
        ? `<p>No encontramos este cliente. Puede que el enlace esté incompleto o que el cliente ya no exista.</p>
           <a class="btn btn-secondary btn-sm consulta-reintentar" href="${esc(rutaDirectorio())}" data-volver>
               <i class="fa-solid fa-arrow-left" aria-hidden="true"></i> Volver a clientes
           </a>`
        : `<p>No se pudo cargar el cliente. Verifica tu conexión e intenta de nuevo.</p>
           <button type="button" class="btn btn-secondary btn-sm consulta-reintentar" id="btnReintentarPerfil">
               <i class="fa-solid fa-rotate-right" aria-hidden="true"></i> Reintentar
           </button>`;
    $('btnReintentarPerfil')?.addEventListener('click', () => void iniciarPerfil());
}

async function cargarPerfil(): Promise<boolean> {
    if (!/^[1-9]\d*$/.test(idCliente) && idCliente !== ID_SIN_CLIENTE) {
        mostrarFallaPerfil(true);
        return false;
    }
    estadoPerfil.hidden = false;
    estadoPerfil.classList.remove('error');
    estadoPerfil.innerHTML = '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Cargando cliente...';

    try {
        const res = await apiFetch(`/api/consulta/clientes/${encodeURIComponent(idCliente)}`);
        if (res.status === 404) {
            mostrarFallaPerfil(true);
            return false;
        }
        if (!res.ok) throw new Error(`Respuesta ${res.status}`);
        perfil = (await res.json()) as PerfilCliente;
    } catch (err) {
        console.error(err);
        mostrarFallaPerfil(false);
        return false;
    }

    pintarPerfil(perfil);
    estadoPerfil.hidden = true;
    perfilEl.hidden = false;
    return true;
}

// ---------- Tabla de registros ----------
function filaRegistro(r: RegistroConsulta, hoy: string): string {
    const pasado = r.fecha !== null && r.fecha < hoy;
    // Una cotización sin fecha no tiene hora que mostrar todavía; un evento sí la indica.
    const detalles = [r.evento || r.fecha ? formatearHora(r.hora) : null, lugarTexto(r)].filter(Boolean) as string[];
    const nombre = nombreEvento(r);

    return `
        <tr class="registros-fila${pasado ? ' registros-fila-pasada' : ''}" data-cotizacion="${r.cotizacionId}">
            <td class="registros-codigo" data-etiqueta="Código">${esc(r.numeroReferencia)}</td>
            <td class="registros-tipo" data-etiqueta="Tipo de evento">
                <strong>${esc(nombre)}</strong>
                <span class="servicios-incluye">${detalles.map(esc).join(' · ')}</span>
            </td>
            <td class="registros-fecha" data-etiqueta="${esc(TEXTOS[vista.tipo].fecha)}">${esc(r.fecha ? formatearFechaCorta(r.fecha) : 'Por definir')}</td>
            <td class="registros-estado" data-etiqueta="Estado">
                <span class="badge consulta-estado" data-estado="${esc(r.estado)}">${esc(ESTADO_LABEL[r.estado] ?? r.estado)}</span>
            </td>
            <td class="num registros-valor" data-etiqueta="Valor">${esc(formatearCOP(r.total))}</td>
            <td class="registros-accion">
                <button type="button" class="registros-ir" data-cotizacion="${r.cotizacionId}"
                        aria-label="${esc(`Ver el detalle de ${r.numeroReferencia} (${nombre})`)}">
                    <i class="fa-solid fa-chevron-right" aria-hidden="true"></i>
                </button>
            </td>
        </tr>`;
}

function pintarRegistros(d: RespuestaRegistros): void {
    const textos = TEXTOS[vista.tipo];
    const conFiltros = hayFiltros(vista);
    rLimpiar.hidden = !conFiltros;
    visibles = d.registros;

    if (d.paginacion.total === 0) {
        marco.hidden = true;
        pie.hidden = true;
        vacio.hidden = false;
        vacio.innerHTML = conFiltros
            ? `<p>Ningún registro coincide con los filtros.</p>
               <button type="button" class="btn btn-secondary btn-sm" data-rol="limpiar">
                   <i class="fa-solid fa-filter-circle-xmark" aria-hidden="true"></i> Limpiar filtros
               </button>`
            : `<p>${esc(textos.ninguno)}</p>`;
        return;
    }

    const hoy = hoyEnColombia();
    filas.innerHTML = d.registros.map((r) => filaRegistro(r, hoy)).join('');
    vacio.hidden = true;
    marco.hidden = false;
    intervalo.textContent = textoIntervalo(d.paginacion, textos.uno, textos.varios);
    pintarPaginacion(paginacionEl, d.paginacion.pagina, d.paginacion.totalPaginas);
    pie.hidden = false;
}

function mostrarFallaRegistros(): void {
    marco.hidden = true;
    vacio.hidden = true;
    pie.hidden = true;
    estadoRegistros.hidden = false;
    estadoRegistros.classList.add('error');
    estadoRegistros.innerHTML = `
        <p>No se pudieron cargar los registros. Verifica tu conexión e intenta de nuevo.</p>
        <button type="button" class="btn btn-secondary btn-sm consulta-reintentar" id="btnReintentarRegistros">
            <i class="fa-solid fa-rotate-right" aria-hidden="true"></i> Reintentar
        </button>`;
    $('btnReintentarRegistros').addEventListener('click', () => void cargarRegistros());
}

/** Pide al servidor la página de la pestaña actual. true si la pintó. */
async function cargarRegistros(): Promise<boolean> {
    peticion?.abort();
    const esta = (peticion = new AbortController());
    actualizarUrl();

    estadoRegistros.classList.remove('error');
    if (pestanaSinDatos) {
        // Primera vez en esta pestaña: no hay nada que mantener a la vista mientras llega.
        marco.hidden = true;
        vacio.hidden = true;
        pie.hidden = true;
        estadoRegistros.hidden = false;
        estadoRegistros.innerHTML = '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Cargando registros...';
    } else {
        estadoRegistros.hidden = true;
    }
    panel.setAttribute('aria-busy', 'true');

    try {
        const res = await apiFetch(`/api/consulta/clientes/${encodeURIComponent(idCliente)}/registros?${aParametros(vista)}`, { signal: esta.signal });
        if (!res.ok) throw new Error(`Respuesta ${res.status}`);
        const datos = (await res.json()) as RespuestaRegistros;
        if (esta !== peticion) return false;

        vista.pagina = datos.paginacion.pagina; // el servidor ajusta una página que ya no existe
        actualizarUrl();
        pestanaSinDatos = false;
        estadoRegistros.hidden = true;
        pintarRegistros(datos);
        return true;
    } catch (err) {
        if (esta !== peticion || (err as Error).name === 'AbortError') return false;
        console.error(err);
        pestanaSinDatos = true;
        mostrarFallaRegistros();
        return false;
    } finally {
        if (esta === peticion) panel.removeAttribute('aria-busy');
    }
}

// ---------- Detalle de una cotización ----------
async function buscarRegistro(cotizacionId: number): Promise<RegistroDeCliente | null> {
    if (!perfil) return null;
    let registro = visibles.find((r) => r.cotizacionId === cotizacionId) ?? null;
    if (!registro) {
        const res = await apiFetch(`/api/consulta/clientes/${encodeURIComponent(idCliente)}/registros/${cotizacionId}`);
        if (res.status === 404) return null;
        if (!res.ok) throw new Error(`Respuesta ${res.status}`);
        registro = ((await res.json()) as { registro: RegistroConsulta }).registro;
    }
    return { cliente: perfil.cliente, registro };
}

const detalle = iniciarVistaDetalle({
    vistaPrincipal: $('vistaPerfil'),
    buscar: buscarRegistro,
    alCerrar: () => {
        if (filaOrigen !== null) filas.querySelector<HTMLElement>(`button[data-cotizacion="${filaOrigen}"]`)?.focus({ preventScroll: true });
    }
});

function abrirDetalle(cotizacionId: number): void {
    const registro = visibles.find((r) => r.cotizacionId === cotizacionId);
    if (!perfil || !registro) return;
    filaOrigen = cotizacionId;
    detalle.abrir({ cliente: perfil.cliente, registro });
}

// ---------- Inicio ----------
async function iniciarPerfil(): Promise<void> {
    if (!(await cargarPerfil())) return;
    activarPestana(vista.tipo);
    await cargarRegistros();
    await detalle.restaurar();
}

document.addEventListener('DOMContentLoaded', async () => {
    const sesion = await exigirSesion('administrador');
    initPanelLayout(sesion);

    // Los enlaces de regreso llevan al directorio tal como se dejó (filtros, página y posición).
    document.querySelectorAll<HTMLAnchorElement>('a[data-volver]').forEach((enlace) => { enlace.href = rutaDirectorio(); });
    document.addEventListener('click', (evento) => {
        if ((evento.target as HTMLElement).closest('a[data-volver]')) marcarRegreso();
    });

    for (const [orden, texto] of Object.entries(ORDEN_LABEL)) rOrden.add(new Option(texto, orden));
    for (const boton of pestanas) {
        boton.addEventListener('click', () => elegirPestana(boton.dataset.tipo as TipoRegistro));
        boton.addEventListener('keydown', moverEntrePestanas);
    }

    // Escribir pide resultados al hacer una pausa, no con cada letra.
    rBuscar.addEventListener('input', () => {
        clearTimeout(esperaBusqueda);
        esperaBusqueda = setTimeout(cambiarFiltros, 300);
    });
    for (const control of [rEstado, rDesde, rHasta, rOrden]) control.addEventListener('change', cambiarFiltros);
    rLimpiar.addEventListener('click', limpiarFiltros);
    vacio.addEventListener('click', (evento) => {
        if ((evento.target as HTMLElement).closest('[data-rol="limpiar"]')) limpiarFiltros();
    });

    $('porPaginaRegistros').outerHTML = htmlPorPagina('rPorPagina', vista.porPagina);
    $<HTMLSelectElement>('rPorPagina').addEventListener('change', (evento) => {
        vista.porPagina = Number((evento.target as HTMLSelectElement).value);
        vista.pagina = 1;
        void cargarRegistros();
    });
    conectarPaginacion(paginacionEl, async (pagina) => {
        vista.pagina = pagina;
        if (await cargarRegistros() && panel.getBoundingClientRect().top < 0) panel.scrollIntoView({ block: 'start' });
    });

    // Toda la fila abre el detalle con el ratón; con el teclado, su botón (el último de la fila).
    filas.addEventListener('click', (evento) => {
        const fila = (evento.target as HTMLElement).closest<HTMLElement>('tr[data-cotizacion]');
        if (fila) abrirDetalle(Number(fila.dataset.cotizacion));
    });

    await iniciarPerfil();
});
