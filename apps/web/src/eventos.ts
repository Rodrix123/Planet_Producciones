// Eventos de la administradora: calendario mensual y lista de eventos vigentes con filtros (estado y
// rango de fechas) y un panel de detalle. Todo se filtra en el navegador a partir de /api/eventos.

import './style.css';
import './panel.css';
import './eventos.css';
import { api } from './api';
import { exigirSesion, rutaPanelPorRol, type SesionActual } from './shared/api';
import { initPanelLayout } from './shared/layout';
import { abrirPanelEvento } from './panel-evento';
import { hidratarBloquePersonal, htmlBloqueHorarios, htmlComposicionPersonal, htmlPersonalPorEtapa } from './personal-evento';
import type { ConsultaPersonal } from './shared/etapasPersonal';

// Un evento tal como lo devuelve /api/eventos.
interface Evento {
    id: number;
    fecha: string | null; // YYYY-MM-DD; nulo si el evento aún no tiene fecha
    hora: string | null; // HH:MM:SS; nulo si el evento aún no tiene hora
    tipo: string | null;
    lugar: string | null;
    ciudad: string | null;
    direccion: string | null;
    cliente: { nombre: string; email: string | null; telefono: string | null } | null;
    total: number | null;
    totalPagado: number;
    confirmado: boolean;
    pagoInicial: boolean;
    firmado: boolean;
    contratoEnviadoEn: string | null;
    actualizadoEn: string | null;
    personal: string[];
    transporte: string | null;
}

interface ElementoEvento {
    tipo: string;
    nombre: string;
    descripcion: string;
    cantidad: number;
    nota: string | null;
}

type ClaveToggle = 'confirmado' | 'pagoInicial' | 'firmado';
/** Cada filtro de estado busca los que sí cumplen, los que no, o todos (sin filtrar). */
type ValorFiltro = 'todos' | 'si' | 'no';

// Eventos que se muestran en una casilla del calendario antes de pasar a "ver más", y duración (ms) del fundido del detalle.
const MAX_VISIBLES = 4;
const FADE_MS = 180;

// Parámetro que deja la página de cotizaciones al volver: ?creado=<id> marca el evento recién creado.
const parametros = new URLSearchParams(window.location.search);
if (window.location.search) window.history.replaceState(null, '', window.location.pathname);

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const toast = $('toast');
const estadoCarga = $('estado');
const deck = $('deck');
const detalle = $('detalle');
const detalleContenido = $('detalleContenido');
const modal = $('modal');
const modalContenido = $('modalContenido');
const listaEventos = $('listaEventos');
const listaConteo = $('listaConteo');
const calTitulo = $('calTitulo');
const calGrid = $('calGrid');
const fDesde = $<HTMLInputElement>('fDesde');
const fHasta = $<HTMLInputElement>('fHasta');
const fLimpiar = $('fLimpiar');
const segmentos = document.querySelectorAll<HTMLButtonElement>('.segmento');

// Estado de la pantalla: eventos cargados, evento elegido, día con el cuadro "ver más" abierto y filtros de estado.
let eventos: Evento[] = [];
let seleccionadoId: number | null = null;
let popoverFecha: string | null = null;
let fadeTimer: number | undefined;
let toastTimer: number | undefined;
// Cambia al abrir o cerrar el menú de elementos: una respuesta de un pedido anterior se descarta.
let pedidoElementos = 0;
let botonElementos: HTMLElement | null = null;
// Vista del menú de elementos; se recuerda entre aperturas mientras la página esté abierta.
type VistaElementos = 'tabla' | 'tipo';
let vistaElementos: VistaElementos = 'tabla';
let elementosActuales: ElementoEvento[] = [];
const filtrosEstado: Record<ClaveToggle, ValorFiltro> = { confirmado: 'todos', pagoInicial: 'todos', firmado: 'todos' };
const CLAVES_ESTADO = Object.keys(filtrosEstado) as ClaveToggle[];

// Mes que muestra el calendario (siempre día 1).
const hoy = new Date();
let mes = new Date(hoy.getFullYear(), hoy.getMonth(), 1);

// ---------- Utilidades ----------
function avisar(mensaje: string): void {
    toast.textContent = mensaje;
    toast.classList.add('visible');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.classList.remove('visible'), 3500);
}

function esc(texto: string): string {
    const d = document.createElement('div');
    d.textContent = texto;
    // innerHTML no escapa las comillas: sin esto, un texto dentro de un atributo (title="…") lo cerraría.
    return d.innerHTML.replace(/"/g, '&quot;');
}

function aISO(d: Date): string {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function deISO(iso: string): Date {
    return new Date(`${iso}T00:00:00`);
}

const HOY_ISO = aISO(hoy);

function capitalizar(texto: string): string {
    return texto.charAt(0).toUpperCase() + texto.slice(1);
}

function formatearHora(hora: string): string {
    const [h = '0', m = '0'] = hora.split(':');
    const d = new Date(2000, 0, 1, Number(h), Number(m));
    return d.toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' });
}

function horaTexto(e: Evento): string {
    return e.hora ? formatearHora(e.hora) : 'Hora por definir';
}

/** Del más antiguo al más reciente; los eventos sin fecha al final y, en un mismo día, los sin hora. */
function porFechaYHora(a: Evento, b: Evento): number {
    const clave = (e: Evento) => `${e.fecha ?? '9999-99-99'} ${e.hora ?? '99:99:99'}`;
    return clave(a).localeCompare(clave(b));
}

function formatearFechaLarga(iso: string): string {
    return capitalizar(deISO(iso).toLocaleDateString('es-CO', {
        weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
    }));
}

function formatearMoneda(valor: number | null): string {
    if (valor === null) return '—';
    return valor.toLocaleString('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 });
}

function formatearFechaHora(iso: string | null): string {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric' });
}

function nombreTipo(e: Evento): string {
    return e.tipo?.trim() || 'Evento';
}

/** Tipo del evento y, a su lado, el nombre del cliente si lo tiene. */
function tituloEvento(e: Evento): string {
    const cliente = e.cliente ? ` <span class="evento-cliente">· ${esc(e.cliente.nombre)}</span>` : '';
    return `${esc(nombreTipo(e))}${cliente}`;
}

function lugarTexto(e: Evento): string {
    return [e.lugar, e.ciudad].filter(Boolean).join(' · ') || 'Lugar por definir';
}

// ---------- Filtros ----------
/** El rango con el que arranca la página: desde hoy y sin fecha final. */
function rangoInicial(): boolean {
    return fDesde.value === HOY_ISO && fHasta.value === '';
}

function reiniciarRango(): void {
    fDesde.value = HOY_ISO;
    fHasta.value = '';
    fHasta.min = HOY_ISO;
}

function hayFiltrosEstado(): boolean {
    return CLAVES_ESTADO.some(c => filtrosEstado[c] !== 'todos');
}

function hayFiltros(): boolean {
    return hayFiltrosEstado() || !rangoInicial();
}

function enRango(e: Evento): boolean {
    const desde = fDesde.value;
    const hasta = fHasta.value;
    // Sin fecha no se puede saber si cae dentro de un rango: se oculta si se eligió uno.
    // No cuenta el rango inicial: esos eventos están pendientes y no se pueden dar por pasados.
    if (!e.fecha) return rangoInicial() || (!desde && !hasta);
    if (desde && e.fecha < desde) return false;
    if (hasta && e.fecha > hasta) return false;
    return true;
}

/** 'si' deja solo los que cumplen; 'no', solo los que no; 'todos' no filtra. */
function cumpleEstados(e: Evento): boolean {
    return CLAVES_ESTADO.every(clave => {
        const valor = filtrosEstado[clave];
        return valor === 'todos' || e[clave] === (valor === 'si');
    });
}

function filtrar(): Evento[] {
    return eventos.filter(e => enRango(e) && cumpleEstados(e));
}

// ---------- Lista de eventos ----------
function iconosEstado(e: Evento): string {
    return `<span class="estados">
        <i class="fa-solid fa-circle-check ${e.confirmado ? 'on' : ''}" title="Confirmado"></i>
        <i class="fa-solid fa-money-bill-wave ${e.pagoInicial ? 'on' : ''}" title="Pago inicial"></i>
        <i class="fa-solid fa-file-signature ${e.firmado ? 'on' : ''}" title="Firmado"></i>
    </span>`;
}

function renderLista(visibles: Evento[]): void {

    // Todos los eventos que pasan los filtros, del más antiguo al más reciente.
    const items = [...visibles].sort(porFechaYHora);
    // Único contador de eventos. El total son los del rango de fechas; con filtros de estado activos
    // se muestra "N de M": N son los de ese rango que además pasan esos filtros.
    listaConteo.textContent = hayFiltrosEstado()
        ? `${items.length} de ${eventos.filter(enRango).length}`
        : String(items.length);
    listaConteo.title = `${listaConteo.textContent} eventos`;


    if (items.length === 0) {
        // Sin filtros y con eventos solo pasados, la lista queda vacía y sin aviso.
        const soloPasados = !hayFiltros() && eventos.length > 0;
        listaEventos.innerHTML = soloPasados ? '' : `<p class="lista-vacia">${hayFiltros()
            ? 'Ningún evento coincide con los filtros.'
            : 'No hay eventos registrados.'}</p>`;
        return;
    }

    listaEventos.innerHTML = items.map(e => {

        let dia = '—';
        let mesCorto = 'sin fecha';
        if (e.fecha) {
            const d = deISO(e.fecha);
            dia = String(d.getDate());
            mesCorto = d.toLocaleDateString('es-CO', { month: 'short' }).replace('.', '');
        }
        return `
        <button type="button" class="lista-item" data-evento="${e.id}">
            <div class="lista-fecha"><strong>${dia}</strong><span>${esc(mesCorto)}</span></div>

            <div class="lista-info">
                <div class="lista-tipo">${tituloEvento(e)}</div>
                <div class="lista-sub">${esc(horaTexto(e))} · ${esc(lugarTexto(e))}</div>
            </div>
            ${iconosEstado(e)}
        </button>`;
    }).join('');

    listaEventos.scrollTop = 0;
}

// ---------- Calendario ----------
// Etiqueta de un evento dentro de una casilla del calendario.
function pildora(e: Evento, conHora = false): string {
    const hora = conHora ? `<span class="pop-hora">${esc(e.hora ? formatearHora(e.hora) : '—')}</span>` : '';
    return `<button type="button" class="cal-evt" data-evento="${e.id}" data-confirmado="${e.confirmado}"
        title="${esc(nombreTipo(e))} · ${esc(lugarTexto(e))}">${hora}${esc(nombreTipo(e))}</button>`;
}

// Dibuja el mes (la semana empieza el lunes) con los eventos que pasan los filtros.
function renderCalendario(visibles: Evento[]): void {
    cerrarPopover();
    calTitulo.textContent = capitalizar(mes.toLocaleDateString('es-CO', { month: 'long', year: 'numeric' }));

    const porDia = new Map<string, Evento[]>();
    for (const e of visibles) {
        if (!e.fecha) continue; // sin fecha no tiene casilla: solo aparece en la lista
        const lista = porDia.get(e.fecha) ?? [];
        lista.push(e);
        porDia.set(e.fecha, lista);
    }
    for (const lista of porDia.values()) lista.sort(porFechaYHora);

    // Semana que empieza en lunes.
    const desfase = (mes.getDay() + 6) % 7;
    const diasMes = new Date(mes.getFullYear(), mes.getMonth() + 1, 0).getDate();
    const semanas = Math.ceil((desfase + diasMes) / 7);
    const inicio = new Date(mes.getFullYear(), mes.getMonth(), 1 - desfase);

    const celdas: string[] = [];
    for (let i = 0; i < semanas * 7; i++) {
        const d = new Date(inicio.getFullYear(), inicio.getMonth(), inicio.getDate() + i);
        const iso = aISO(d);
        const delDia = porDia.get(iso) ?? [];
        const visiblesDia = delDia.slice(0, MAX_VISIBLES);
        const clases = ['cal-dia'];
        if (d.getMonth() !== mes.getMonth()) clases.push('otro-mes');
        if (iso === HOY_ISO) clases.push('hoy');
        celdas.push(`
            <div class="${clases.join(' ')}" data-fecha="${iso}">
                <span class="cal-num">${d.getDate()}</span>
                ${visiblesDia.map(e => pildora(e)).join('')}
                ${delDia.length > MAX_VISIBLES
                    ? `<button type="button" class="cal-mas" data-mas="${iso}">ver más</button>` : ''}
            </div>`);
    }
    calGrid.innerHTML = celdas.join('');
    marcarSeleccion();
}

function abrirPopover(fecha: string): void {
    cerrarPopover();
    const delDia = filtrar().filter(e => e.fecha === fecha).sort(porFechaYHora);
    if (delDia.length === 0) return;
    popoverFecha = fecha;

    const pop = document.createElement('div');
    pop.className = 'cal-popover';
    pop.innerHTML = `
        <div class="pop-head">
            <span>${esc(capitalizar(deISO(fecha).toLocaleDateString('es-CO', { day: 'numeric', month: 'long' })))} · ${delDia.length} eventos</span>
            <button type="button" data-cerrar-pop aria-label="Cerrar"><i class="fa-solid fa-xmark"></i></button>
        </div>
        ${delDia.map(e => pildora(e, true)).join('')}`;
    calGrid.appendChild(pop);
    posicionarPopover();
    marcarSeleccion();
}

/** Coloca el cuadro sobre la casilla del día elegido, sin salirse del calendario. */
function posicionarPopover(): void {
    const pop = calGrid.querySelector<HTMLElement>('.cal-popover');
    const celda = popoverFecha ? calGrid.querySelector<HTMLElement>(`.cal-dia[data-fecha="${popoverFecha}"]`) : null;
    if (!pop || !celda) return;

    const ancho = Math.min(Math.max(celda.offsetWidth * 1.4, 210), calGrid.clientWidth);
    const izquierda = Math.min(celda.offsetLeft, calGrid.clientWidth - ancho);
    let arriba = celda.offsetTop;
    if (calGrid.clientHeight - arriba < 200) arriba = Math.max(0, calGrid.clientHeight - 200);

    pop.style.width = `${ancho}px`;
    pop.style.left = `${Math.max(0, izquierda)}px`;
    pop.style.top = `${arriba}px`;
    pop.style.maxHeight = `${calGrid.clientHeight - arriba}px`;
}

function cerrarPopover(): void {
    calGrid.querySelector('.cal-popover')?.remove();
    popoverFecha = null;
}

// ---------- Selección y detalle ----------
function marcarSeleccion(): void {
    document.querySelectorAll<HTMLElement>('[data-evento]').forEach(el => {
        el.classList.toggle('seleccionado', Number(el.dataset.evento) === seleccionadoId);
    });
}

// Sección con título del panel de detalle.
function bloque(titulo: string, contenido: string): string {
    return `<div class="detalle-bloque"><h3>${titulo}</h3>${contenido}</div>`;
}

// Dato de la franja de información general: ícono en un recuadro y, al lado, su título y contenido.
function celdaInfo(icono: string, titulo: string, contenido: string): string {
    return `
        <div class="detalle-info-celda">
            <span class="detalle-info-icono" aria-hidden="true"><i class="${icono}"></i></span>
            ${bloque(titulo, contenido)}
        </div>`;
}

// Tarjeta con título e ícono (detalles del evento, logística y contrato).
function tarjeta(clase: string, id: string, icono: string, titulo: string, contenido: string): string {
    return `
        <section class="detalle-tarjeta ${clase}" aria-labelledby="${id}">
            <h3 id="${id}"><i class="${icono}" aria-hidden="true"></i> ${titulo}</h3>
            ${contenido}
        </section>`;
}

// Etiqueta de sí/no (confirmado, pago inicial, firmado).
function badge(activo: boolean, icono: string, texto: string): string {
    return `<span class="badge ${activo ? 'on' : ''}"><i class="fa-solid ${icono}"></i> ${texto}</span>`;
}

// Contenido del panel de detalle de un evento: cliente, fecha y lugar, pagos, personal y logística.
function htmlDetalle(e: Evento): string {
    const saldo = e.total === null ? null : Math.max(0, e.total - e.totalPagado);
    const cliente = e.cliente
        ? `<p>${esc(e.cliente.nombre)}</p>
           <p><small>${esc(e.cliente.email ?? 'Sin correo')}</small></p>
           <p><small>${esc(e.cliente.telefono ?? 'Sin teléfono')}</small></p>`
        : '<p>—</p>';
    // Solo un evento confirmado admite personal (el servidor lo vuelve a comprobar).
    const accionPersonal = e.confirmado
        ? `<button type="button" class="btn-asignar-personal" data-asignar-personal="${e.id}">
               <i class="fa-solid fa-user-plus" aria-hidden="true"></i> Asignar personal</button>`
        : '';

    return `
        <div class="detalle-head">
            <h2>${tituloEvento(e)}</h2>
            <div class="detalle-badges">
                ${badge(e.confirmado, 'fa-circle-check', 'Confirmado')}
                ${badge(e.pagoInicial, 'fa-money-bill-wave', 'Pago inicial')}
                ${badge(e.firmado, 'fa-file-signature', 'Firmado')}
            </div>
            ${accionPersonal}
        </div>
        <div class="detalle-info">
            ${celdaInfo('fa-regular fa-calendar', 'Fecha y hora', `<p>${esc(e.fecha ? formatearFechaLarga(e.fecha) : 'Fecha por definir')}</p><p><small>${esc(horaTexto(e))}</small></p>`)}
            ${celdaInfo('fa-solid fa-location-dot', 'Lugar', `<p>${esc(lugarTexto(e))}</p><p><small>${esc(e.direccion ?? 'Sin dirección')}</small></p>`)}
            ${celdaInfo('fa-regular fa-user', 'Cliente', cliente)}
            ${celdaInfo('fa-solid fa-coins', 'Cotización', `
                <p>Total: ${esc(formatearMoneda(e.total))}</p>
                <p>Pagado: ${esc(formatearMoneda(e.totalPagado))}</p>
                <p>Saldo: ${esc(formatearMoneda(saldo))}</p>`)}
        </div>
        <div class="detalle-fila detalle-fila-datos">
            ${tarjeta('detalle-detalles', 'detallesEventoTitulo', 'fa-solid fa-circle-info', 'Detalles del evento', `
                <ul class="detalle-lista">
                    <li>Tipo: ${esc(nombreTipo(e))}</li>
                    <li>Última actualización: ${esc(formatearFechaHora(e.actualizadoEn))}</li>
                </ul>`)}
            ${htmlBloqueHorarios()}
        </div>
        <div class="detalle-fila detalle-fila-logistica">
            ${tarjeta('detalle-logistica', 'logisticaTitulo', 'fa-solid fa-truck', 'Logística y contrato', `
                <p>Transporte: ${esc(e.transporte ?? '—')}</p>
                <p>Contrato enviado: ${esc(formatearFechaHora(e.contratoEnviadoEn))}</p>`)}
            ${htmlComposicionPersonal(e)}
        </div>
        ${htmlPersonalPorEtapa(e)}
        <div class="detalle-acciones">
            <button type="button" class="btn-secundario" data-elementos="${e.id}">
                <i class="fa-solid fa-boxes-stacked"></i> Ver elementos
            </button>
        </div>`;
}

const HTML_VACIO = `<div class="detalle-vacio"><i class="fa-regular fa-hand-pointer"></i>
    Selecciona un evento en la lista o en el calendario para ver su información.</div>`;

// ---------- Plazo para asignar personal ----------
// El servidor cierra la asignación cuando termina el evento, es decir, cuando acaba la actividad que
// termina más tarde (sin hora de fin, al terminar el día del evento) y rechaza lo que llegue después. El
// detalle lo refleja con la consulta del personal que ya hace: el botón se quita y en su lugar queda el
// aviso, y si el plazo vence con el detalle abierto se quita en ese momento.
let plazoTimer: number | undefined;
// setTimeout no admite esperas de más de ~24,8 días: un plazo tan lejano se programa al volver a abrir el detalle.
const ESPERA_MAXIMA_MS = 2 ** 31 - 1;

/** Plazo vencido: el botón "Asignar personal" desaparece y en su lugar queda el aviso de que está cerrada. */
function cerrarAsignacion(boton: HTMLButtonElement): void {
    if (!boton.isConnected) return;
    boton.insertAdjacentHTML('afterend', `
        <p class="asignacion-cerrada" id="asignacionCerrada" role="status">
            <i class="fa-solid fa-lock" aria-hidden="true"></i> La asignación de personal está cerrada para este evento
        </p>`);
    boton.remove();
}

function aplicarPlazoAsignacion(datos: ConsultaPersonal | null): void {
    const boton = datos && detalleContenido.querySelector<HTMLButtonElement>(`[data-asignar-personal="${datos.evento.id}"]`);
    const faltan = datos?.evento.asignacionCierraEnMs ?? null;
    if (!boton || faltan === null) return;
    window.clearTimeout(plazoTimer);
    if (faltan === 0) cerrarAsignacion(boton);
    else if (faltan <= ESPERA_MAXIMA_MS) plazoTimer = window.setTimeout(() => cerrarAsignacion(boton), faltan);
}

/** Cambia el contenido del detalle con un fade out / fade in. */
function mostrarDetalle(id: number | null, inmediato = false): void {
    const evento = id === null ? undefined : eventos.find(e => e.id === id);
    const html = evento ? htmlDetalle(evento) : HTML_VACIO;
    window.clearTimeout(fadeTimer);
    window.clearTimeout(plazoTimer); // el plazo pendiente era del evento que se deja de mostrar
    if (inmediato) {
        detalleContenido.innerHTML = html;
        void hidratarBloquePersonal(detalleContenido).then(aplicarPlazoAsignacion);
        return;
    }
    detalleContenido.classList.add('oculto');
    fadeTimer = window.setTimeout(() => {
        detalleContenido.innerHTML = html;
        detalleContenido.classList.remove('oculto');
        void hidratarBloquePersonal(detalleContenido).then(aplicarPlazoAsignacion); // personal por etapa y plazo
    }, FADE_MS);
}

// Elige un evento (tocarlo otra vez lo deselecciona) y lo muestra en el detalle.
function seleccionar(id: number): void {
    seleccionadoId = seleccionadoId === id ? null : id;
    marcarSeleccion();
    mostrarDetalle(seleccionadoId);

    // Si el evento está en otro mes, llevar el calendario hasta él.
    const evento = eventos.find(e => e.id === seleccionadoId);
    if (evento?.fecha) {
        const d = deISO(evento.fecha);
        if (d.getFullYear() !== mes.getFullYear() || d.getMonth() !== mes.getMonth()) {
            mes = new Date(d.getFullYear(), d.getMonth(), 1);
            renderCalendario(filtrar());
        }
    }
}

// ---------- Menú de elementos del evento ----------
function envolverTabla(encabezados: string, filas: string): string {
    return `
        <div class="elementos-tabla-wrap">
            <table class="elementos-tabla">
                <thead><tr>${encabezados}</tr></thead>
                <tbody>${filas}</tbody>
            </table>
        </div>`;
}

/** Vista "Tabla": una fila por elemento, en el orden del API (tipo y nombre). */
function htmlTablaElementos(elementos: ElementoEvento[]): string {
    const filas = elementos.map(el => `
        <tr>
            <td>${esc(el.nombre)}</td>
            <td class="col-tipo">${esc(el.tipo)}</td>
            <td class="num">${el.cantidad}</td>
        </tr>`).join('');
    return envolverTabla(
        '<th scope="col">Elementos</th><th scope="col" class="col-tipo">Tipo</th><th scope="col" class="num">Cantidad</th>',
        filas);
}

/** Vista "Por tipo": una tabla por tipo, con el tipo como encabezado del elemento y la cantidad. */
function htmlElementosPorTipo(elementos: ElementoEvento[]): string {
    // El API los entrega ordenados por tipo: basta con agruparlos en orden de llegada.
    const porTipo = new Map<string, ElementoEvento[]>();
    for (const el of elementos) porTipo.set(el.tipo, [...(porTipo.get(el.tipo) ?? []), el]);

    return [...porTipo].map(([tipo, lista]) => `
        <div class="elementos-grupo">
            ${envolverTabla(
                `<th scope="col">${esc(tipo)}</th><th scope="col" class="num">Cantidad</th>`,
                lista.map(el => `<tr><td>${esc(el.nombre)}</td><td class="num">${el.cantidad}</td></tr>`).join(''))}
        </div>`).join('');
}

function htmlVistaElementos(): string {
    return vistaElementos === 'tipo'
        ? htmlElementosPorTipo(elementosActuales)
        : htmlTablaElementos(elementosActuales);
}

function htmlElementos(elementos: ElementoEvento[]): string {
    if (elementos.length === 0) return '<p class="modal-texto">Este evento no tiene elementos registrados.</p>';

    const botonVista = (vista: VistaElementos, texto: string) =>
        `<button type="button" class="segmento" data-vista="${vista}" aria-pressed="${vistaElementos === vista}">${texto}</button>`;
    return `
        <div class="segmentos elementos-vistas" role="group" aria-label="Vista de los elementos">
            ${botonVista('tabla', 'Tabla')}${botonVista('tipo', 'Por tipo')}
        </div>
        <div id="elementosVista" class="elementos-vista">${htmlVistaElementos()}</div>`;
}

/** Cambia de vista sin volver a pedir los elementos; solo se reemplaza la vista, el selector conserva el foco. */
function cambiarVista(vista: VistaElementos): void {
    vistaElementos = vista;
    modal.querySelectorAll<HTMLElement>('[data-vista]').forEach(b =>
        b.setAttribute('aria-pressed', String(b.dataset.vista === vista)));
    $('elementosVista').innerHTML = htmlVistaElementos();
}

async function abrirElementos(boton: HTMLElement): Promise<void> {
    const evento = eventos.find(e => e.id === Number(boton.dataset.elementos));
    if (!evento) return;
    const pedido = ++pedidoElementos;
    botonElementos = boton;

    modalContenido.innerHTML = `
        <div class="elementos-head">
            <h2 id="elementosTitulo">Elementos del evento</h2>
            <button type="button" class="modal-cerrar" id="elementosCerrar" aria-label="Cerrar"><i class="fa-solid fa-xmark"></i></button>
        </div>
        <div id="elementosCuerpo"><p class="modal-texto"><i class="fa-solid fa-spinner fa-spin"></i> Cargando...</p></div>`;
    modal.classList.add('open');
    modal.setAttribute('aria-hidden', 'false');
    $('elementosCerrar').focus();

    let cuerpo: string;
    try {
        const json = await api<{ elementos: ElementoEvento[] }>('GET', `/api/eventos/${evento.id}/elementos`);
        if (pedido !== pedidoElementos) return;
        elementosActuales = json.elementos;
        cuerpo = htmlElementos(json.elementos);
    } catch (err) {
        if (pedido !== pedidoElementos) return;
        console.error(err);
        cuerpo = `<p class="modal-texto"><i class="fa-solid fa-triangle-exclamation"></i> No se pudo cargar el contenido</p>`;
    }
    $('elementosCuerpo').innerHTML = cuerpo;
}

function cerrarElementos(): void {
    pedidoElementos++;
    elementosActuales = [];
    modal.classList.remove('open');
    modal.setAttribute('aria-hidden', 'true');
    modalContenido.innerHTML = '';
    botonElementos?.focus();
    botonElementos = null;
}

// ---------- Render general ----------
function render(): void {
    const visibles = filtrar();

    // El detalle seguirá mostrándose solo si el evento sigue pasando los filtros.
    if (seleccionadoId !== null && !visibles.some(e => e.id === seleccionadoId)) {
        seleccionadoId = null;
        mostrarDetalle(null);
    }

    fLimpiar.hidden = !hayFiltros();
    segmentos.forEach(s => s.setAttribute(
        'aria-pressed', String(filtrosEstado[s.dataset.filtro as ClaveToggle] === s.dataset.valor)));

    renderLista(visibles);
    renderCalendario(visibles);
    marcarSeleccion();
}

// ---------- Carga ----------
// Trae los eventos vigentes y pinta la pantalla.
async function cargar(): Promise<void> {
    try {
        const json = await api<{ eventos: Evento[] }>('GET', '/api/eventos');
        eventos = json.eventos;
        estadoCarga.hidden = true;
        deck.hidden = false;
        detalle.hidden = false;
        mostrarDetalle(null, true);
        render();

        // Recién creado desde la página de cotizaciones: llevarlo a la vista.
        const creado = Number(parametros.get('creado'));
        if (creado && eventos.some(e => e.id === creado)) {
            seleccionar(creado);
            avisar('Evento creado');
        }
    } catch (err) {
        // Si el fallo ocurrió al pintar, los paneles ya estaban visibles y quedaban en blanco sin explicación.
        deck.hidden = true;
        detalle.hidden = true;
        estadoCarga.hidden = false;
        estadoCarga.classList.add('error');
        console.error(err);
        estadoCarga.innerHTML = `<i class="fa-solid fa-triangle-exclamation"></i> No se pudo cargar el contenido`;
    }
}

/** Vuelve a pedir los eventos sin perder la selección (p. ej. después de asignar personal). */
async function recargarEventos(): Promise<void> {
    try {
        const json = await api<{ eventos: Evento[] }>('GET', '/api/eventos');
        eventos = json.eventos;
        render();
        mostrarDetalle(seleccionadoId, true);
    } catch (err) {
        avisar(`No se pudo actualizar la lista de eventos: ${(err as Error).message}`);
    }
}

/**
 * "Asignar personal" abre el panel del evento (pestañas Horarios, Personal y Resumen), que ocupa el
 * lugar de la vista de eventos (filtros, lista, calendario y detalle); al volver se muestran de nuevo
 * y, si hubo cambios, se refrescan.
 */
function abrirPanelPersonal(id: number): void {
    const vista = [document.querySelector<HTMLElement>('.eventos-filtros'), deck, detalle];
    vista.forEach(el => { if (el) el.hidden = true; });
    abrirPanelEvento(id, {
        avisar,
        alCerrar: async (huboCambios) => {
            vista.forEach(el => { if (el) el.hidden = false; });
            if (huboCambios) await recargarEventos();
            detalle.scrollIntoView({ block: 'start' });
            detalleContenido.querySelector<HTMLElement>('[data-asignar-personal]')?.focus({ preventScroll: true });
        }
    });
    window.scrollTo({ top: 0 });
}

// ---------- Eventos de la interfaz ----------
detalleContenido.addEventListener('click', ev => {
    const boton = (ev.target as HTMLElement).closest<HTMLButtonElement>('[data-asignar-personal]');
    if (boton && !boton.disabled) abrirPanelPersonal(Number(boton.dataset.asignarPersonal));
});

segmentos.forEach(s => s.addEventListener('click', () => {
    filtrosEstado[s.dataset.filtro as ClaveToggle] = s.dataset.valor as ValorFiltro;
    render();
}));

function alCambiarRango(): void {
    // La fecha final nunca puede ser anterior a la inicial.
    if (fDesde.value && fHasta.value && fHasta.value < fDesde.value) fHasta.value = fDesde.value;
    fHasta.min = fDesde.value;
    if (fDesde.value) {
        const d = deISO(fDesde.value);
        mes = new Date(d.getFullYear(), d.getMonth(), 1);
    }
    render();
}
fDesde.addEventListener('change', alCambiarRango);
fHasta.addEventListener('change', alCambiarRango);
reiniciarRango();

fLimpiar.addEventListener('click', () => {
    CLAVES_ESTADO.forEach(c => { filtrosEstado[c] = 'todos'; });
    reiniciarRango();
    mes = new Date(hoy.getFullYear(), hoy.getMonth(), 1);
    render();
});

function irAMes(delta: number): void {
    mes = new Date(mes.getFullYear(), mes.getMonth() + delta, 1);
    renderCalendario(filtrar());
}
$('calPrev').addEventListener('click', () => irAMes(-1));
$('calNext').addEventListener('click', () => irAMes(1));
$('calHoy').addEventListener('click', () => {
    mes = new Date(hoy.getFullYear(), hoy.getMonth(), 1);
    renderCalendario(filtrar());
});

// Pin: deja el calendario extendido (y la lista retraída) aunque el cursor se vaya; otro clic lo suelta.
const calPin = $('calPin');
calPin.addEventListener('click', () => {
    const fijado = $('panelCal').classList.toggle('fijado');
    const texto = fijado ? 'Soltar calendario (se extiende solo al pasar el cursor)' : 'Fijar calendario extendido';
    calPin.setAttribute('aria-pressed', String(fijado));
    calPin.setAttribute('aria-label', texto);
    calPin.title = texto;
});

listaEventos.addEventListener('click', ev => {
    const item = (ev.target as HTMLElement).closest<HTMLElement>('[data-evento]');
    if (item) seleccionar(Number(item.dataset.evento));
});

calGrid.addEventListener('click', ev => {
    const objetivo = ev.target as HTMLElement;
    if (objetivo.closest('[data-cerrar-pop]')) {
        cerrarPopover();
        return;
    }
    const mas = objetivo.closest<HTMLElement>('[data-mas]');
    if (mas?.dataset.mas) {
        abrirPopover(mas.dataset.mas);
        return;
    }
    const item = objetivo.closest<HTMLElement>('[data-evento]');
    if (item) seleccionar(Number(item.dataset.evento));
});

// Cerrar el cuadro "ver más" al hacer click fuera de él o con Esc.
document.addEventListener('click', ev => {
    const t = ev.target as HTMLElement;
    if (popoverFecha && !t.closest('.cal-popover') && !t.closest('[data-mas]')) cerrarPopover();
});
document.addEventListener('keydown', ev => {
    if (ev.key !== 'Escape') return;
    cerrarPopover();
    if (modal.classList.contains('open')) cerrarElementos();
});

// El contenido del detalle se reemplaza al cambiar de evento: el clic se escucha en su contenedor.
detalleContenido.addEventListener('click', ev => {
    const boton = (ev.target as HTMLElement).closest<HTMLElement>('[data-elementos]');
    if (boton) void abrirElementos(boton);
});

// Cerrar el menú de elementos con la X o al hacer click en el fondo.
modal.addEventListener('click', ev => {
    const objetivo = ev.target as HTMLElement;
    if (objetivo === modal || objetivo.closest('#elementosCerrar')) {
        cerrarElementos();
        return;
    }
    const vista = objetivo.closest<HTMLElement>('[data-vista]');
    if (vista) cambiarVista(vista.dataset.vista as VistaElementos);
});

// El calendario cambia de ancho al hacer hover (se extiende y la lista se retrae) y al redimensionar la
// ventana: reubicar el cuadro abierto.
new ResizeObserver(() => posicionarPopover()).observe(calGrid);

// Arranque: solo la administradora entra a esta pantalla; los demás roles van a su panel.
document.addEventListener('DOMContentLoaded', async () => {
    const sesion = (await exigirSesion()) as SesionActual;
    if (sesion.rol !== 'administrador') {
        window.location.href = rutaPanelPorRol(sesion.rol);
        return;
    }
    initPanelLayout(sesion);

    await cargar();
});
