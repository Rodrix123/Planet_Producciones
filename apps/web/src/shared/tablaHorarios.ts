// Tabla compacta de horarios (Actividad, Inicio, Finalización y Duración) que comparten la pestaña
// Resumen y el detalle del evento. Recibe el horario de cada actividad ya resuelto (guardado con el
// borrador encima: horariosDelEvento) y escribe una fila por actividad, con guion donde no hay horario.
// La pestaña Horarios tiene su propia tabla, con fechas y estado, pero usa los mismos cálculos.

import { esc } from './panelShell';
import { ETAPA_INFO, ETAPAS } from './etapasPersonal';
import {
    formatearDuracion,
    formatearHora12,
    resumirActividad,
    terminaAlDiaSiguiente,
    type HorariosPorActividad
} from './horarioEvento';

/** Guion de "sin información", con un texto para los lectores de pantalla (.hor-oculto, horarios-evento.css). */
export const HTML_GUION = '<span aria-hidden="true">—</span><span class="hor-oculto">Sin definir</span>';

/**
 * @param clase    clase de la tabla (cada pantalla la acomoda a su tarjeta)
 * @param etiqueta nombre de la tabla para los lectores de pantalla
 */
export function htmlTablaHorarios(horarios: HorariosPorActividad, clase: string, etiqueta: string): string {
    const filas = ETAPAS.map((etapa) => {
        const { nombre, icono } = ETAPA_INFO[etapa];
        const fila = resumirActividad(horarios[etapa], null);
        const celda = (texto: string | null): string => (texto === null ? HTML_GUION : `<span class="hor-nw">${esc(texto)}</span>`);
        // Una actividad que termina pasada la medianoche lo dice, para que 2:12 a. m. no parezca un error.
        const siguiente = fila.asignado && terminaAlDiaSiguiente(horarios[etapa]) ? ' <small class="tabla-hor-dia">(día siguiente)</small>' : '';
        return `
            <tr>
                <th scope="row"><span class="tabla-hor-actividad"><i class="fa-solid ${icono}" aria-hidden="true"></i> ${nombre}</span></th>
                <td data-etiqueta="Inicio">${celda(fila.inicio === null ? null : formatearHora12(fila.inicio))}</td>
                <td data-etiqueta="Finalización">${celda(fila.fin === null ? null : formatearHora12(fila.fin))}${siguiente}</td>
                <td data-etiqueta="Duración">${celda(fila.duracion === null ? null : formatearDuracion(fila.duracion))}</td>
            </tr>`;
    });
    // El marco deja desplazar la tabla de lado cuando la tarjeta es demasiado angosta, en vez de cortarla.
    return `
        <div class="tabla-hor-marco">
        <table class="${esc(clase)}" aria-label="${esc(etiqueta)}">
            <thead>
                <tr>
                    <th scope="col">Actividad</th>
                    <th scope="col">Inicio</th>
                    <th scope="col">Finalización</th>
                    <th scope="col">Duración</th>
                </tr>
            </thead>
            <tbody>${filas.join('')}</tbody>
        </table>
        </div>`;
}
