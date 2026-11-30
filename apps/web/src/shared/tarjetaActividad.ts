// Tarjeta de una actividad del evento (Carga, Organización, Desmonte) de la pestaña Resumen: su horario
// (inicio, fin y duración) y el personal asignado. Solo presentación: recibe los textos ya preparados
// (resumen-evento.ts hace los cálculos) y escribe el HTML, así que las tres actividades comparten una
// misma estructura.

import { esc } from './panelShell';
import { HTML_GUION } from './tablaHorarios';

/** Horario ya formateado; null en un campo = sin definir (se muestra un guion). */
export interface HorarioTarjeta {
    inicio: string | null;
    fin: string | null;
    duracion: string | null;
    /** La actividad termina pasada la medianoche. */
    diaSiguiente: boolean;
}

export interface DatosTarjeta {
    /** Identifica la tarjeta (ids y clases): "carga", "organizacion", "desmonte" o "sin-etapa". */
    id: string;
    nombre: string;
    /** Clases de Font Awesome del icono, por ejemplo "fa-solid fa-dolly". */
    icono: string;
    /** undefined: la tarjeta no lleva horario (personal sin actividad); null: todavía cargando. */
    horario?: HorarioTarjeta | null;
    /** Nombres del personal asignado; null mientras todavía no se ha cargado. */
    personas: string[] | null;
}

const etiquetaPersonas = (n: number): string => (n === 1 ? 'persona' : 'personas');

const celda = (texto: string | null): string => (texto === null ? HTML_GUION : `<span class="hor-nw">${esc(texto)}</span>`);

function htmlDato(clase: string, icono: string, etiqueta: string, valor: string): string {
    return `
        <div class="res-act-dato ${clase}">
            <dt><i class="${icono}" aria-hidden="true"></i> ${etiqueta}</dt>
            <dd>${valor}</dd>
        </div>`;
}

function htmlHorario(h: HorarioTarjeta | null): string {
    if (h === null) return '<p class="res-act-vacio"><i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Cargando horarios...</p>';
    const sinHorario = h.inicio === null && h.fin === null && h.duracion === null;
    const siguiente = h.diaSiguiente ? '<small class="res-act-dia">día siguiente</small>' : '';
    return `
        <dl class="res-act-horario">
            ${htmlDato('', 'fa-regular fa-clock', 'Inicio', celda(h.inicio))}
            ${htmlDato('', 'fa-regular fa-clock', 'Fin', celda(h.fin) + siguiente)}
            ${htmlDato('res-act-dato-duracion', 'fa-solid fa-hourglass-half', 'Duración', celda(h.duracion))}
        </dl>
        ${sinHorario ? '<p class="res-act-nota"><i class="fa-regular fa-clock" aria-hidden="true"></i> Sin horario asignado. Defínelo con «Editar horarios».</p>' : ''}`;
}

const htmlPersona = (nombre: string): string => `<li><i class="fa-regular fa-user" aria-hidden="true"></i> ${esc(nombre)}</li>`;

function htmlPersonas(personas: string[] | null): string {
    if (personas === null) return '<p class="res-act-vacio"><i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Cargando personal...</p>';
    if (personas.length === 0) return '<p class="res-act-vacio">Sin personal asignado</p>';
    return `<ul class="res-act-personas">${personas.map(htmlPersona).join('')}</ul>`;
}

export function htmlTarjetaActividad(d: DatosTarjeta): string {
    const titulo = `resAct-${d.id}`;
    const conteo = d.personas === null ? '' : `<span class="res-act-conteo"><i class="fa-solid fa-users" aria-hidden="true"></i> ${d.personas.length} ${etiquetaPersonas(d.personas.length)}</span>`;
    const horario = d.horario === undefined
        ? ''
        : `<div class="res-act-bloque">
               <h4 class="res-act-subtitulo"><i class="fa-regular fa-calendar" aria-hidden="true"></i> Horario</h4>
               ${htmlHorario(d.horario)}
           </div>`;
    return `
        <section class="res-act res-act-${esc(d.id)}" aria-labelledby="${titulo}">
            <div class="res-act-cabeza">
                <span class="res-act-icono" aria-hidden="true"><i class="${esc(d.icono)}"></i></span>
                <h3 id="${titulo}">${esc(d.nombre)}</h3>
                ${conteo}
            </div>
            ${horario}
            <div class="res-act-bloque">
                <h4 class="res-act-subtitulo"><i class="fa-solid fa-people-group" aria-hidden="true"></i> Personal asignado</h4>
                ${htmlPersonas(d.personas)}
            </div>
        </section>`;
}
