// Pestaña Horarios del panel del evento (panel-evento.ts).
//
// Horario de cada actividad del evento, una por pestaña (Carga, Desmonte y Organización): se eligen
// la hora de inicio y la de finalización, "Actualizar horario" las aplica a la actividad y la tabla
// "Horarios asignados" y el contador del encabezado cambian al instante. Lo que se edita en cada
// pestaña se conserva al pasar a otra; "Aplicar a todas" usa el mismo horario en las tres. Los
// cálculos (duración, medianoche, ajustes y qué se puede guardar) están en shared/horarioEvento.ts.
//
// Guardado: hoy la base tiene un solo horario por evento (su hora de inicio y events.hora_fin), el
// mismo para las tres actividades. Si las tres comparten horario y empiezan a la hora del evento,
// "Guardar y continuar" guarda la hora de finalización con el endpoint que ya usa la pestaña Personal
// (POST /api/eventos/:id/personal, sin personas), así que el servidor aplica sus mismas reglas
// (evento confirmado, plazo de 12 horas, choques del personal ya asignado). Cualquier otro horario
// (distinto por actividad, incompleto o con otra hora de inicio) todavía no tiene dónde guardarse en
// la base: queda como borrador en el navegador (shared/borradorHorario.ts). Después pasa a Personal.

import './horarios-evento.css';
import { api } from './api';
import { esc } from './shared/panelShell';
import { ETAPA_INFO, ETAPAS, type ConsultaPersonal, type Etapa, type EventoDto, type ResultadoCambio } from './shared/etapasPersonal';
import {
    a12Horas,
    actividadesDistintas,
    AJUSTES_HORAS,
    AJUSTES_MINUTOS,
    ajustarDuracion,
    aMinutos,
    cambiarFin,
    cambiarInicio,
    contarAsignadas,
    de12Horas,
    duracion,
    estadoDeActividad,
    etiquetaAjuste,
    evaluarGuardado,
    fechaDeFin,
    formatearDuracion,
    formatearFechaMedia,
    formatearHora12,
    mismoHorario,
    mismoParaTodas,
    ORDEN_ACTIVIDADES,
    problemaDelHorario,
    terminaAlDiaSiguiente,
    DURACION_MAXIMA,
    type Horario,
    type HorariosPorActividad,
    type Periodo
} from './shared/horarioEvento';
import { borrarBorradorHorario, formatearGuardadoEn, guardarBorradorHorario, leerBorradorHorario } from './shared/borradorHorario';

export interface OpcionesHorarios {
    /** Aviso flotante de la página. */
    avisar: (mensaje: string) => void;
    /** "Cancelar": cerrar el panel sin guardar. */
    alCancelar: () => void;
    /** Se cargó el evento o cambiaron sus datos. */
    alCargarEvento: (evento: EventoDto) => void;
    /** Se guardó en el servidor: la respuesta trae el evento y su personal ya actualizados. */
    alGuardar: (respuesta: ResultadoCambio) => void;
    /** Después de "Guardar y continuar": pasar a la pestaña Personal. */
    alContinuar: () => void;
}

type Cual = 'inicio' | 'fin';
type Modo = 'extender' | 'quitar';

const MINUTOS_EN_LISTA = Array.from({ length: 12 }, (_, i) => i * 5);
const HORAS_EN_LISTA = Array.from({ length: 12 }, (_, i) => i + 1);
const ID: Record<Cual, { hora: string; minuto: string; periodo: string; nombre: string }> = {
    inicio: { hora: 'horInicioHora', minuto: 'horInicioMinuto', periodo: 'horInicioPeriodo', nombre: 'Hora de inicio' },
    fin: { hora: 'horFinHora', minuto: 'horFinMinuto', periodo: 'horFinPeriodo', nombre: 'Hora de finalización' }
};
const VACIO: Horario = { inicio: null, fin: null };
/** Guion de "sin información", con un texto para los lectores de pantalla. */
const HTML_GUION = '<span aria-hidden="true">—</span><span class="hor-oculto">Sin definir</span>';

const raiz = document.getElementById('vistaHorarios') as HTMLElement;

let eventoId = 0;
let opciones: OpcionesHorarios = {
    avisar: () => undefined,
    alCancelar: () => undefined,
    alCargarEvento: () => undefined,
    alGuardar: () => undefined,
    alContinuar: () => undefined
};
let evento: EventoDto | null = null;
/** Horario que el evento tiene guardado en el servidor (el mismo para las tres actividades). */
let guardado: Horario = VACIO;
/** Horario asignado a cada actividad: lo que muestra la tabla y lo que se guarda. */
let asignados: HorariosPorActividad = mismoParaTodas(VACIO);
/** Lo que se está editando en la pestaña de cada actividad; se conserva al cambiar de pestaña. */
let edicion: HorariosPorActividad = mismoParaTodas(VACIO);
let activa: Etapa = ORDEN_ACTIVIDADES[0];
let modo: Modo = 'extender';
/** Tras pulsar "Actualizar horario" con un horario incompleto se señala la hora que falta. */
let marcarFaltantes = false;
let guardando = false;
let error: string | null = null;
/** Cuándo se guardó el borrador que se está mostrando (null = no hay borrador). */
let borradorGuardadoEn: string | null = null;
/** Cada carga y cada guardado llevan un número: lo que llegue de un evento anterior se descarta. */
let generacion = 0;

const $ = <T extends HTMLElement>(id: string): T | null => document.getElementById(id) as T | null;
const referenciaDe = (e: EventoDto): Horario => ({ inicio: aMinutos(e.horaInicio), fin: aMinutos(e.horaFin) });
/** Actividades con horas cambiadas que todavía no se aplicaron con "Actualizar horario". */
const sinAplicar = (): Etapa[] => actividadesDistintas(edicion, asignados);
const hayCambios = (): boolean => sinAplicar().length > 0 || ETAPAS.some((e) => !mismoHorario(asignados[e], guardado));
const textoPeriodo = (periodo: Periodo): string => (periodo === 'am' ? 'a. m.' : 'p. m.');

/** Solo reescribe si cambió: así las regiones aria-live no repiten lo mismo en cada cambio. */
function ponerHtml(el: HTMLElement | null, html: string): void {
    if (el && el.innerHTML !== html) el.innerHTML = html;
}

// ---------- Estructura ----------
function esqueleto(): string {
    return `
        <div class="hor-encabezado">
            <div class="hor-titulos">
                <h2 id="horTitulo" tabindex="-1">Horarios del evento</h2>
                <p class="hor-subtitulo">Configura los horarios de cada actividad.</p>
            </div>
            <p class="hor-contador" id="horContador" aria-live="polite" hidden></p>
        </div>
        <div id="horAviso"></div>
        <div class="hor-contenido" id="horContenido">
            <p class="asig-estado-carga"><i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Cargando horario...</p>
        </div>`;
}

function htmlSelect(id: string, etiqueta: string, opcionesHtml: string, clase = ''): string {
    return `
        <span class="hor-select ${clase}">
            <select id="${id}" aria-label="${esc(etiqueta)}">${opcionesHtml}</select>
            <i class="fa-solid fa-chevron-down" aria-hidden="true"></i>
        </span>`;
}

function htmlOpciones(valores: number[], texto: (v: number) => string): string {
    return `<option value="" hidden>--</option>${valores.map((v) => `<option value="${v}">${texto(v)}</option>`).join('')}`;
}

/** Hora, minutos y a. m./p. m. de la hora de inicio o de finalización. */
function htmlControlesHora(cual: Cual): string {
    const { hora, minuto, periodo, nombre } = ID[cual];
    return `
        ${htmlSelect(hora, `${nombre}: hora`, htmlOpciones(HORAS_EN_LISTA, String))}
        <span class="hor-dos-puntos" aria-hidden="true">:</span>
        ${htmlSelect(minuto, `${nombre}: minutos`, htmlOpciones(MINUTOS_EN_LISTA, (m) => String(m).padStart(2, '0')))}
        ${htmlSelect(periodo, `${nombre}: a. m. o p. m.`, `<option value="am">${textoPeriodo('am')}</option><option value="pm">${textoPeriodo('pm')}</option>`, 'hor-select-periodo')}`;
}

function htmlBotonAjuste(minutos: number): string {
    return `<button type="button" class="hor-ajuste" data-hor-ajuste="${minutos}">${etiquetaAjuste(minutos)}</button>`;
}

/** Ajustes rápidos de la duración (Extender / Quitar), plegados bajo la hora de finalización. */
function htmlAjustes(): string {
    return `
        <details class="hor-plegable">
            <summary>
                <i class="fa-solid fa-sliders" aria-hidden="true"></i>
                <span id="horEtiquetaAjuste">Ajustar tiempo desde el inicio</span>
                <i class="fa-solid fa-chevron-down hor-plegable-flecha" aria-hidden="true"></i>
            </summary>
            <div class="hor-plegable-cuerpo">
                <div class="asig-segmentos hor-modo" role="group" aria-labelledby="horEtiquetaAjuste">
                    <button type="button" class="asig-segmento" data-hor-modo="extender" aria-pressed="true">
                        <i class="fa-solid fa-arrow-up" aria-hidden="true"></i> Extender</button>
                    <button type="button" class="asig-segmento" data-hor-modo="quitar" aria-pressed="false">
                        <i class="fa-solid fa-arrow-down" aria-hidden="true"></i> Quitar</button>
                </div>
                <div class="hor-ajustes">
                    <span class="hor-ajustes-nombre">Ajustar por minutos</span>
                    <div class="hor-ajustes-botones">${AJUSTES_MINUTOS.map(htmlBotonAjuste).join('')}</div>
                    <span class="hor-ajustes-nombre">Ajustar por horas</span>
                    <div class="hor-ajustes-botones">${AJUSTES_HORAS.map(htmlBotonAjuste).join('')}</div>
                </div>
            </div>
        </details>`;
}

function htmlColumna(cual: Cual): string {
    const inicio = cual === 'inicio';
    return `
        <div class="hor-columna" role="group" aria-labelledby="horEtiqueta-${cual} horFecha-${cual}">
            <div class="hor-columna-cabeza">
                <span class="hor-columna-titulo" id="horEtiqueta-${cual}">
                    <i class="fa-solid ${inicio ? 'fa-circle-play hor-icono-inicio' : 'fa-flag hor-icono-fin'}" aria-hidden="true"></i>
                    ${inicio ? 'Inicio' : 'Finalización'}
                </span>
                <span class="hor-columna-fecha" id="horFecha-${cual}"></span>
            </div>
            <div class="hor-controles">${htmlControlesHora(cual)}</div>
            <p class="hor-ayuda" id="horAyuda-${cual}" aria-live="polite"></p>
            ${inicio ? '' : htmlAjustes()}
        </div>`;
}

function htmlPestanaActividad(etapa: Etapa): string {
    const { nombre, icono } = ETAPA_INFO[etapa];
    return `
        <button type="button" class="hor-actividad" role="tab" id="horPestana-${etapa}" data-hor-actividad="${etapa}"
            aria-controls="horFormulario" aria-selected="false" tabindex="-1">
            <i class="fa-solid ${icono}" aria-hidden="true"></i>
            <span>${nombre}</span>
            <span class="hor-actividad-punto" data-hor-punto hidden><span class="hor-oculto">(cambios sin aplicar)</span></span>
        </button>`;
}

function htmlFormulario(): string {
    return `
        <section class="hor-card hor-config" aria-label="Configuración de horarios">
            <div class="hor-card-cabeza">
                <div class="hor-actividades" role="tablist" aria-label="Actividad">
                    ${ORDEN_ACTIVIDADES.map(htmlPestanaActividad).join('')}
                </div>
            </div>

            <div class="hor-formulario" id="horFormulario" role="tabpanel">
                ${htmlColumna('inicio')}
                <span class="hor-divisor-v" aria-hidden="true"></span>
                ${htmlColumna('fin')}
            </div>

            <div class="hor-barra">
                <span class="hor-barra-icono" aria-hidden="true"><i class="fa-solid fa-hourglass-half"></i></span>
                <span class="hor-barra-divisor" aria-hidden="true"></span>
                <p class="hor-barra-dato"><strong>Desde:</strong> <span id="horDesde"></span></p>
                <span class="hor-barra-divisor" aria-hidden="true"></span>
                <p class="hor-barra-dato"><strong>Hasta:</strong> <span id="horHasta"></span></p>
                <div class="hor-barra-acciones">
                    <button type="button" class="hor-btn-sec hor-btn-todas" data-hor-aplicar-todas
                        aria-label="Aplicar este horario a ${esc(ORDEN_ACTIVIDADES.map((e) => ETAPA_INFO[e].nombre).join(', '))}">
                        <i class="fa-solid fa-layer-group" aria-hidden="true"></i> Aplicar a todas</button>
                    <button type="button" class="hor-btn-primario" data-hor-actualizar>Actualizar horario</button>
                </div>
            </div>
        </section>

        <section class="hor-card hor-asignados" aria-labelledby="horTituloAsignados">
            <div class="hor-card-cabeza">
                <i class="fa-solid fa-list-ul hor-card-icono" aria-hidden="true"></i>
                <h3 id="horTituloAsignados">Horarios asignados</h3>
            </div>
            <div class="hor-tabla-marco">
                <table class="hor-tabla" role="table" aria-labelledby="horTituloAsignados">
                    <thead role="rowgroup">
                        <tr role="row">
                            <th scope="col" role="columnheader">Actividad</th>
                            <th scope="col" role="columnheader">Inicio</th>
                            <th scope="col" role="columnheader">Finalización</th>
                            <th scope="col" role="columnheader">Duración</th>
                            <th scope="col" role="columnheader">Estado</th>
                        </tr>
                    </thead>
                    <tbody role="rowgroup" id="horTabla"></tbody>
                </table>
            </div>
        </section>

        <div class="hor-pie">
            <div class="hor-pie-estado">
                <p class="hor-estado" id="horEstadoGuardado"></p>
                <p class="hor-borrador" id="horBorrador" hidden></p>
                <p class="form-error hor-error" id="horError" role="alert" hidden></p>
            </div>
            <div class="hor-pie-botones">
                <button type="button" class="hor-btn-sec hor-btn-cancelar" data-hor-cancelar>Cancelar</button>
                <button type="button" class="hor-btn-primario hor-btn-guardar" data-hor-guardar></button>
            </div>
        </div>`;
}

// ---------- Pintar lo que cambia ----------
/** a. m./p. m. que se propone cuando una hora está vacía: el de la otra hora o, si no hay, p. m. */
function periodoPorDefecto(cual: Cual, h: Horario): Periodo {
    const otra = cual === 'inicio' ? h.fin : h.inicio;
    return otra === null ? 'pm' : a12Horas(otra).periodo;
}

/** Al abrir el formulario o cambiar de actividad: vacía las horas que la actividad no tiene. */
function cargarControles(): void {
    const h = edicion[activa];
    for (const cual of ['inicio', 'fin'] as const) {
        if (h[cual] !== null) continue; // pintar() pone las que sí tiene
        const hora = $<HTMLSelectElement>(ID[cual].hora);
        const minuto = $<HTMLSelectElement>(ID[cual].minuto);
        const periodo = $<HTMLSelectElement>(ID[cual].periodo);
        if (hora) hora.value = '';
        if (minuto) minuto.value = '';
        if (periodo) periodo.value = periodoPorDefecto(cual, h);
    }
}

/** Pone en los controles una hora; sin hora deja lo que haya (puede haber una elección a medias). */
function pintarHora(cual: Cual, minutos: number | null, habilitada: boolean): void {
    const hora = $<HTMLSelectElement>(ID[cual].hora);
    const minuto = $<HTMLSelectElement>(ID[cual].minuto);
    const periodo = $<HTMLSelectElement>(ID[cual].periodo);
    if (!hora || !minuto || !periodo) return;
    hora.disabled = minuto.disabled = periodo.disabled = !habilitada;
    if (minutos === null) return;
    const h = a12Horas(minutos);
    // Una hora guardada con minutos fuera de la lista (p. ej. 21:07) también se puede mostrar.
    if (!minuto.querySelector(`option[value="${h.minuto}"]`)) {
        minuto.insertAdjacentHTML('beforeend', `<option value="${h.minuto}">${String(h.minuto).padStart(2, '0')}</option>`);
    }
    hora.value = String(h.hora);
    minuto.value = String(h.minuto);
    periodo.value = h.periodo;
}

/** "29 nov. 2026, 8:08 a. m.": si no cabe, se parte entre la fecha y la hora, nunca dentro de ellas. */
function htmlMomento(fecha: string | null, minutos: number | null): string {
    if (minutos === null) return HTML_GUION;
    const hora = `<span class="hor-nw">${esc(formatearHora12(minutos))}</span>`;
    return `<span>${fecha ? `<span class="hor-nw">${esc(formatearFechaMedia(fecha))},</span> ${hora}` : hora}</span>`;
}

function htmlAlerta(mensaje: string): string {
    return `<i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> ${esc(mensaje)}`;
}

function textoAjuste(minutos: number): string {
    const horas = minutos / 60;
    return Number.isInteger(horas) ? `${horas} ${horas === 1 ? 'hora' : 'horas'}` : `${minutos} minutos`;
}

function pintarFormulario(soloLectura: boolean): void {
    const fecha = evento?.fecha ?? null;
    const h = edicion[activa];
    const pendientes = sinAplicar();

    // Pestañas de actividad: la elegida y las que tienen cambios sin aplicar.
    raiz.querySelectorAll<HTMLButtonElement>('[data-hor-actividad]').forEach((b) => {
        const etapa = b.dataset.horActividad as Etapa;
        b.setAttribute('aria-selected', String(etapa === activa));
        b.tabIndex = etapa === activa ? 0 : -1;
        const punto = b.querySelector<HTMLElement>('[data-hor-punto]');
        if (punto) punto.hidden = !pendientes.includes(etapa);
    });
    $('horFormulario')?.setAttribute('aria-labelledby', `horPestana-${activa}`);

    pintarHora('inicio', h.inicio, !soloLectura);
    pintarHora('fin', h.fin, !soloLectura);

    // Fecha de cada hora: la del evento, o la del día siguiente si el horario pasa la medianoche.
    const diaSiguiente = terminaAlDiaSiguiente(h);
    const fechaFin = fecha ? (fechaDeFin(fecha, h) ?? fecha) : null;
    ponerHtml($('horFecha-inicio'), fecha ? `Fecha fija: ${esc(formatearFechaMedia(fecha))}` : 'Fecha por definir');
    const etiquetaFin = $('horFecha-fin');
    ponerHtml(etiquetaFin, !fechaFin ? 'Fecha por definir' : `${diaSiguiente ? 'Día siguiente' : 'Fecha fija'}: ${esc(formatearFechaMedia(fechaFin))}`);
    etiquetaFin?.classList.toggle('dia-siguiente', diaSiguiente);

    // Validación: horas iguales al momento; lo que falta, después de intentar actualizar.
    const problema = problemaDelHorario(h);
    const iguales = h.inicio !== null && h.fin !== null && duracion(h) === null;
    const visible = problema && (iguales || marcarFaltantes) ? problema : null;
    ponerHtml($('horAyuda-inicio'), visible?.campo === 'inicio' ? htmlAlerta(visible.mensaje) : '');
    ponerHtml($('horAyuda-fin'), visible?.campo === 'fin' ? htmlAlerta(visible.mensaje) : '');

    // Ajustes rápidos
    raiz.querySelectorAll<HTMLButtonElement>('[data-hor-modo]').forEach((b) => {
        b.setAttribute('aria-pressed', String(b.dataset.horModo === modo));
        b.disabled = soloLectura;
    });
    const signo = modo === 'extender' ? 1 : -1;
    raiz.querySelectorAll<HTMLButtonElement>('[data-hor-ajuste]').forEach((b) => {
        const minutos = Number(b.dataset.horAjuste);
        const posible = ajustarDuracion(h, signo * minutos) !== null;
        b.disabled = soloLectura || !posible;
        b.setAttribute('aria-label', `${modo === 'extender' ? 'Extender' : 'Quitar'} ${textoAjuste(minutos)}`);
        b.title = posible || soloLectura
            ? ''
            : h.inicio === null
                ? 'Primero elige la hora de inicio.'
                : modo === 'extender'
                    ? `La duración no puede pasar de ${formatearDuracion(DURACION_MAXIMA)}.`
                    : 'La duración no puede quedar en cero ni ser negativa.';
    });

    // Desde / Hasta de lo que se está editando
    ponerHtml($('horDesde'), htmlMomento(fecha, h.inicio));
    ponerHtml($('horHasta'), htmlMomento(fechaFin, h.fin));

    const actualizar = raiz.querySelector<HTMLButtonElement>('[data-hor-actualizar]');
    if (actualizar) {
        const aplicado = mismoHorario(h, asignados[activa]);
        actualizar.disabled = soloLectura || guardando || aplicado;
        actualizar.title = aplicado && !soloLectura ? `El horario de ${ETAPA_INFO[activa].nombre} ya está actualizado.` : '';
    }
    const todas = raiz.querySelector<HTMLButtonElement>('[data-hor-aplicar-todas]');
    if (todas) {
        const yaEnTodas = ETAPAS.every((e) => mismoHorario(asignados[e], h) && mismoHorario(edicion[e], h));
        todas.disabled = soloLectura || guardando || yaEnTodas;
        todas.title = yaEnTodas && !soloLectura ? 'Las tres actividades ya tienen este horario.' : '';
    }
}

/** Tabla "Horarios asignados": lo aplicado a cada actividad, con guion donde no hay información. */
function pintarTabla(): void {
    const fecha = evento?.fecha ?? null;
    const filas = ORDEN_ACTIVIDADES.map((etapa) => {
        const h = asignados[etapa];
        const { nombre, icono } = ETAPA_INFO[etapa];
        const asignado = estadoDeActividad(h) === 'asignado';
        // Sin horario completo, la fila no muestra horas sueltas: todo queda en guion.
        const minutos = asignado ? duracion(h) : null;
        return `
            <tr role="row">
                <th scope="row" role="rowheader">
                    <span class="hor-tabla-actividad"><i class="fa-solid ${icono}" aria-hidden="true"></i> ${nombre}</span>
                </th>
                <td role="cell" class="hor-celda-dato" data-etiqueta="Inicio">${htmlMomento(fecha, asignado ? h.inicio : null)}</td>
                <td role="cell" class="hor-celda-dato" data-etiqueta="Finalización">${htmlMomento(fecha && asignado ? fechaDeFin(fecha, h) : null, asignado ? h.fin : null)}</td>
                <td role="cell" class="hor-celda-dato" data-etiqueta="Duración">${minutos === null ? HTML_GUION : esc(formatearDuracion(minutos))}</td>
                <td role="cell" class="hor-celda-estado">${asignado
                    ? '<span class="hor-estado-actividad asignado"><i class="fa-solid fa-circle-check" aria-hidden="true"></i> Asignado</span>'
                    : '<span class="hor-estado-actividad"><i class="fa-solid fa-circle-minus" aria-hidden="true"></i> Sin asignar</span>'}</td>
            </tr>`;
    });
    ponerHtml($('horTabla'), filas.join(''));
}

/** "3 de 3 asignados" en el encabezado: verde con todas, naranja con algunas, gris con ninguna. */
function pintarContador(): void {
    const contador = $('horContador');
    if (!contador) return;
    const n = contarAsignadas(asignados);
    const total = ETAPAS.length;
    const [clase, icono] = n === total ? ['todas', 'fa-circle-check'] : n > 0 ? ['algunas', 'fa-circle-half-stroke'] : ['', 'fa-circle-minus'];
    contador.hidden = false;
    contador.className = `hor-contador ${clase}`.trim();
    ponerHtml(contador, `<i class="fa-solid ${icono}" aria-hidden="true"></i> ${n} de ${total} asignados`);
}

function pintarPie(soloLectura: boolean): void {
    const resultado = evaluarGuardado(asignados, guardado, sinAplicar());
    const estado = $('horEstadoGuardado');
    if (estado) {
        const [clase, icono, texto] = soloLectura
            ? ['pendiente', 'fa-lock', evento?.motivo?.mensaje ?? 'Este horario ya no se puede modificar.']
            : resultado.estado === 'listo'
                ? ['listo', 'fa-circle-check', 'Al guardar se actualiza la hora de finalización del evento para Carga, Desmonte y Organización.']
                : resultado.estado === 'sin-cambios'
                    ? ['', 'fa-circle-check', 'Los horarios son los que ya tiene guardados el evento.']
                    : ['pendiente', 'fa-circle-info', resultado.mensaje];
        estado.className = `hor-estado ${clase}`.trim();
        ponerHtml(estado, `<i class="fa-solid ${icono}" aria-hidden="true"></i> ${esc(texto)}`);
    }

    const borrador = $('horBorrador');
    if (borrador) {
        borrador.hidden = !borradorGuardadoEn;
        ponerHtml(borrador, borradorGuardadoEn
            ? `<i class="fa-regular fa-floppy-disk" aria-hidden="true"></i> Borrador guardado en este navegador el ${esc(formatearGuardadoEn(borradorGuardadoEn))}.
               <button type="button" class="asig-btn-texto" data-hor-descartar ${soloLectura || guardando ? 'disabled' : ''}>Descartar borrador</button>`
            : '');
    }

    const errorEl = $('horError');
    if (errorEl) {
        errorEl.textContent = error ?? '';
        errorEl.hidden = !error;
    }

    const guardar = raiz.querySelector<HTMLButtonElement>('[data-hor-guardar]');
    if (guardar) {
        guardar.disabled = soloLectura || guardando || resultado.estado === 'invalido';
        guardar.innerHTML = guardando
            ? '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Guardando...'
            : '<i class="fa-solid fa-floppy-disk" aria-hidden="true"></i> Guardar y continuar';
    }
}

function pintar(): void {
    if (!evento || !$('horFormulario')) return;
    const soloLectura = !evento.asignable;
    pintarFormulario(soloLectura);
    pintarTabla();
    pintarContador();
    pintarPie(soloLectura);
}

/** Aviso del evento (sin confirmar, plazo vencido...) bajo el encabezado. */
function pintarAviso(): void {
    ponerHtml($('horAviso'), evento?.motivo
        ? `<p class="asig-aviso"><i class="fa-solid fa-circle-info" aria-hidden="true"></i> ${esc(evento.motivo.mensaje)}</p>`
        : '');
}

// ---------- Datos ----------
/** Arranca el formulario con el horario del evento o, si lo hay, con el borrador guardado. */
function iniciarFormulario(e: EventoDto): void {
    evento = e;
    guardado = referenciaDe(e);
    const borrador = e.fecha ? leerBorradorHorario(eventoId, e.fecha) : null;
    asignados = mismoParaTodas(guardado);
    for (const etapa of ETAPAS) {
        const delBorrador = borrador?.horarios[etapa];
        if (delBorrador) asignados[etapa] = { ...delBorrador };
    }
    edicion = { ...asignados };
    activa = ORDEN_ACTIVIDADES[0];
    marcarFaltantes = false;
    borradorGuardadoEn = borrador?.guardadoEn ?? null;
    $('horContenido')!.innerHTML = htmlFormulario();
    pintarAviso();
    cargarControles();
    pintar();
    opciones.alCargarEvento(e);
}

/** Datos nuevos del evento; si no se estaba editando nada, el formulario pasa a mostrarlos. */
function aplicarEvento(e: EventoDto, reiniciar: boolean): void {
    const limpio = !hayCambios();
    evento = e;
    guardado = referenciaDe(e);
    if (reiniciar || limpio) {
        asignados = mismoParaTodas(guardado);
        edicion = { ...asignados };
        marcarFaltantes = false;
        cargarControles();
    }
    pintarAviso();
    pintar();
    opciones.alCargarEvento(e);
}

async function cargar(): Promise<void> {
    const mia = ++generacion;
    try {
        const consulta = await api<ConsultaPersonal>('GET', `/api/eventos/${eventoId}/personal?vista=asignados`);
        if (mia !== generacion) return;
        iniciarFormulario(consulta.evento);
    } catch (err) {
        if (mia !== generacion) return;
        $('horContenido')!.innerHTML = `
            <div class="hor-card hor-card-error">
                <p class="asig-aviso asig-aviso-error"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> No se pudo cargar el horario: ${esc((err as Error).message)}</p>
                <div class="hor-pie-botones"><button type="button" class="hor-btn-primario" data-hor-reintentar>Reintentar</button></div>
            </div>`;
    }
}

function cambiarActividad(etapa: Etapa): void {
    if (etapa === activa) return;
    activa = etapa;
    marcarFaltantes = false;
    cargarControles();
    pintar();
}

/** "Actualizar horario" (solo la actividad elegida) o "Aplicar a todas". */
function aplicar(destino: readonly Etapa[]): void {
    const h = edicion[activa];
    const problema = problemaDelHorario(h);
    if (problema) {
        marcarFaltantes = true;
        pintar();
        $(ID[problema.campo].hora)?.focus();
        return;
    }
    marcarFaltantes = false;
    for (const etapa of destino) {
        asignados = { ...asignados, [etapa]: h };
        edicion = { ...edicion, [etapa]: h };
    }
    error = null;
    pintar();
    opciones.avisar(destino.length === 1
        ? `Horario de ${ETAPA_INFO[activa].nombre} actualizado.`
        : 'Horario aplicado a Carga, Desmonte y Organización.');
}

function descartarBorrador(): void {
    borrarBorradorHorario(eventoId);
    borradorGuardadoEn = null;
    asignados = mismoParaTodas(guardado);
    edicion = { ...asignados };
    marcarFaltantes = false;
    error = null;
    cargarControles();
    pintar();
    opciones.avisar('Se descartó el borrador del horario.');
}

/** Sin dónde guardarse en la base: los horarios quedan como borrador en el navegador. */
function guardarComoBorrador(): boolean {
    if (!evento?.fecha) {
        error = 'El evento no tiene fecha: los horarios todavía no se pueden guardar.';
        return false;
    }
    const guardadoEn = new Date().toISOString();
    if (!guardarBorradorHorario(eventoId, { fecha: evento.fecha, horarios: { ...asignados }, guardadoEn })) {
        error = 'No se pudo guardar el borrador: este navegador no permite guardar datos (revisa si está en modo privado).';
        return false;
    }
    borradorGuardadoEn = guardadoEn;
    error = null;
    return true;
}

async function guardarYContinuar(): Promise<void> {
    const resultado = evaluarGuardado(asignados, guardado, sinAplicar());
    if (resultado.estado === 'invalido') {
        error = resultado.mensaje;
        pintar();
        return;
    }
    if (resultado.estado === 'sin-cambios') {
        // Ya es el horario guardado del evento: un borrador igual no hace falta.
        borrarBorradorHorario(eventoId);
        borradorGuardadoEn = null;
        error = null;
        pintar();
        opciones.alContinuar();
        return;
    }
    if (resultado.estado === 'borrador') {
        const ok = guardarComoBorrador();
        pintar();
        if (!ok) return;
        opciones.avisar('Horarios guardados como borrador en este navegador.');
        opciones.alContinuar();
        return;
    }
    guardando = true;
    error = null;
    pintar();
    const mia = generacion;
    try {
        const respuesta = await api<ResultadoCambio>('POST', `/api/eventos/${eventoId}/personal`, { horaFin: resultado.horaFin, personal: [] });
        if (mia !== generacion) return;
        guardando = false;
        borrarBorradorHorario(eventoId);
        borradorGuardadoEn = null;
        aplicarEvento(respuesta.evento, true);
        opciones.alGuardar(respuesta);
        opciones.avisar(respuesta.mensaje);
        opciones.alContinuar();
    } catch (err) {
        if (mia !== generacion) return;
        guardando = false;
        error = (err as Error).message;
        pintar();
    }
}

/** Lee la hora elegida en los controles; null si todavía no hay hora. */
function horaDeLosControles(cual: Cual): number | null {
    const hora = $<HTMLSelectElement>(ID[cual].hora)?.value ?? '';
    if (hora === '') return null;
    const minuto = $<HTMLSelectElement>(ID[cual].minuto)?.value ?? '';
    const periodo = ($<HTMLSelectElement>(ID[cual].periodo)?.value ?? 'pm') as Periodo;
    return de12Horas({ hora: Number(hora), minuto: minuto === '' ? 0 : Number(minuto), periodo });
}

function alCambiarHora(cual: Cual): void {
    const minutos = horaDeLosControles(cual);
    if (minutos !== null) {
        const h = edicion[activa];
        edicion = { ...edicion, [activa]: cual === 'inicio' ? cambiarInicio(h, minutos) : cambiarFin(h, minutos) };
    }
    error = null;
    pintar();
}

// ---------- Eventos de la pestaña ----------
raiz.addEventListener('click', (ev) => {
    const boton = (ev.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (!boton || boton.disabled) return;
    if (boton.matches('[data-hor-reintentar]')) {
        $('horContenido')!.innerHTML = '<p class="asig-estado-carga"><i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Cargando horario...</p>';
        void cargar();
    } else if (boton.dataset.horActividad) {
        cambiarActividad(boton.dataset.horActividad as Etapa);
    } else if (boton.dataset.horModo) {
        modo = boton.dataset.horModo as Modo;
        pintar();
    } else if (boton.dataset.horAjuste) {
        const minutos = Number(boton.dataset.horAjuste) * (modo === 'extender' ? 1 : -1);
        const ajustado = ajustarDuracion(edicion[activa], minutos);
        if (ajustado) edicion = { ...edicion, [activa]: ajustado };
        error = null;
        pintar();
    } else if (boton.matches('[data-hor-actualizar]')) {
        aplicar([activa]);
    } else if (boton.matches('[data-hor-aplicar-todas]')) {
        aplicar(ETAPAS);
    } else if (boton.matches('[data-hor-cancelar]')) {
        opciones.alCancelar();
    } else if (boton.matches('[data-hor-descartar]')) {
        descartarBorrador();
    } else if (boton.matches('[data-hor-guardar]')) {
        void guardarYContinuar();
    }
});

// Teclado de las pestañas de actividad (patrón de pestañas de WAI-ARIA): flechas, Inicio y Fin.
raiz.addEventListener('keydown', (ev) => {
    const boton = (ev.target as HTMLElement).closest<HTMLButtonElement>('[data-hor-actividad]');
    if (!boton) return;
    const actual = ORDEN_ACTIVIDADES.indexOf(boton.dataset.horActividad as Etapa);
    const total = ORDEN_ACTIVIDADES.length;
    const destino =
        ev.key === 'ArrowRight' ? (actual + 1) % total
            : ev.key === 'ArrowLeft' ? (actual - 1 + total) % total
                : ev.key === 'Home' ? 0
                    : ev.key === 'End' ? total - 1
                        : -1;
    if (destino < 0) return;
    ev.preventDefault();
    cambiarActividad(ORDEN_ACTIVIDADES[destino]);
    $(`horPestana-${ORDEN_ACTIVIDADES[destino]}`)?.focus();
});

raiz.addEventListener('change', (ev) => {
    const id = (ev.target as HTMLElement).id;
    if (id === ID.inicio.hora || id === ID.inicio.minuto || id === ID.inicio.periodo) alCambiarHora('inicio');
    else if (id === ID.fin.hora || id === ID.fin.minuto || id === ID.fin.periodo) alCambiarHora('fin');
});

// ---------- Lo que usa panel-evento.ts ----------
/** Abre la pestaña para un evento y carga su horario. */
export function abrirHorarios(id: number, opts: OpcionesHorarios): void {
    eventoId = id;
    opciones = opts;
    evento = null;
    guardado = VACIO;
    asignados = mismoParaTodas(VACIO);
    edicion = mismoParaTodas(VACIO);
    activa = ORDEN_ACTIVIDADES[0];
    modo = 'extender';
    marcarFaltantes = false;
    guardando = false;
    error = null;
    borradorGuardadoEn = null;
    raiz.innerHTML = esqueleto();
    void cargar();
}

/** Otra pestaña guardó cambios del evento (p. ej. la hora de finalización desde Personal). */
export function actualizarEventoHorarios(e: EventoDto): void {
    if (!evento || e.id !== eventoId || guardando) return;
    aplicarEvento(e, false);
}

/** Al cerrar el panel: lo que siga en camino ya no se pinta. */
export function cerrarHorarios(): void {
    generacion += 1;
    raiz.innerHTML = '';
}
