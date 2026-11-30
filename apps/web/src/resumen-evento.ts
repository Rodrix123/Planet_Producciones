// Pestaña Resumen del panel del evento (panel-evento.ts): solo consulta.
//
// A la izquierda, el horario de cada actividad; a la derecha, el personal agrupado por actividad, y
// abajo los datos del evento con "Volver al evento". No guarda nada propio: se pinta con lo que ya
// cargaron las otras pestañas (el evento y su personal asignado) y con el horario de cada actividad
// (guardado en el evento, con el borrador del navegador encima: shared/borradorHorario.ts), así que
// nunca muestra algo distinto de lo que muestran Horarios y Personal. "Editar horarios" y "Editar
// personal" llevan a esas pestañas (data-res-editar, que atiende panel-evento.ts).

import { esc } from './shared/panelShell';
import { horariosDelEvento } from './shared/borradorHorario';
import { datosDelEvento } from './shared/datosEvento';
import { agruparPorEtapa, ETAPA_INFO, ETAPAS, type AsignadoDto, type EventoDto } from './shared/etapasPersonal';
import { contarAsignadas } from './shared/horarioEvento';
import { htmlTablaHorarios } from './shared/tablaHorarios';

const etiquetaPersonas = (n: number): string => (n === 1 ? 'persona' : 'personas');

function htmlEditar(destino: 'horarios' | 'personal', texto: string): string {
    return `<button type="button" class="res-editar" data-res-editar="${destino}"><i class="fa-solid fa-pen" aria-hidden="true"></i> ${texto}</button>`;
}

function htmlHorarios(eventoId: number, evento: EventoDto | null): string {
    const horarios = evento ? horariosDelEvento(eventoId, evento) : null;
    const asignadas = horarios ? contarAsignadas(horarios) : 0;
    const cuerpo = !horarios
        ? '<p class="res-vacio"><i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Cargando horarios...</p>'
        : `${htmlTablaHorarios(horarios, 'res-tabla', 'Horario de cada actividad')}
           ${asignadas === 0 ? '<p class="res-nota"><i class="fa-regular fa-clock" aria-hidden="true"></i> Todavía no hay horarios asignados. Defínelos con «Editar horarios».</p>' : ''}`;
    return `
        <section class="res-seccion" aria-labelledby="resTituloHorario">
            <div class="res-seccion-cabeza">
                <h3 id="resTituloHorario"><i class="fa-regular fa-clock" aria-hidden="true"></i> Horarios</h3>
                ${htmlEditar('horarios', 'Editar horarios')}
            </div>
            ${cuerpo}
        </section>`;
}

function htmlEtapa(nombre: string, icono: string, lista: AsignadoDto[], clase = ''): string {
    const personas = lista.length
        ? `<ul class="res-personas">${lista.map((a) => `<li><i class="fa-regular fa-user" aria-hidden="true"></i> ${esc(a.nombre)}</li>`).join('')}</ul>`
        : '<p class="res-etapa-vacia">Sin personal asignado</p>';
    return `
        <section class="res-etapa ${clase}" aria-label="${esc(nombre)}">
            <h4><i class="${icono}" aria-hidden="true"></i> ${esc(nombre)} <span class="res-etapa-conteo">${lista.length}</span></h4>
            ${personas}
        </section>`;
}

function htmlPersonal(asignados: AsignadoDto[] | null): string {
    const { porEtapa, sinEtapa } = agruparPorEtapa(asignados ?? []);
    // Quien está en varias actividades aparece en cada una, pero el total cuenta a cada persona una vez.
    const total = asignados?.length ?? 0;
    const etapas = asignados === null
        ? '<p class="res-vacio"><i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Cargando personal...</p>'
        : [
            ...ETAPAS.map((e) => htmlEtapa(ETAPA_INFO[e].nombre, `fa-solid ${ETAPA_INFO[e].icono}`, porEtapa[e])),
            ...(sinEtapa.length > 0 ? [htmlEtapa('Sin etapa', 'fa-regular fa-circle-question', sinEtapa, 'res-sin-etapa')] : [])
        ].join('');
    return `
        <section class="res-seccion" aria-labelledby="resTituloPersonal">
            <div class="res-seccion-cabeza">
                <h3 id="resTituloPersonal"><i class="fa-solid fa-users" aria-hidden="true"></i> Personal</h3>
                <div class="res-seccion-acciones">
                    ${htmlEditar('personal', 'Editar personal')}
                    <span class="asig-pastilla asig-pastilla-fuerte" id="resTotal">${asignados === null ? '' : `${total} ${etiquetaPersonas(total)}`}</span>
                </div>
            </div>
            <div class="res-etapas">${etapas}</div>
        </section>`;
}

/**
 * @param asignados personal asignado al evento; null mientras todavía no se ha cargado
 */
export function htmlResumen(eventoId: number, evento: EventoDto | null, asignados: AsignadoDto[] | null): string {
    return `
        <h2 class="hor-oculto" id="resTitulo" tabindex="-1">Resumen del evento</h2>
        <div class="res-cuerpo">
            ${htmlHorarios(eventoId, evento)}
            ${htmlPersonal(asignados)}
        </div>
        <section class="res-pie" aria-label="Datos del evento">
            <span class="res-pie-icono" aria-hidden="true"><i class="fa-solid fa-list-check"></i></span>
            <div class="res-pie-datos">
                <h3>Resumen del evento</h3>
                <p>${evento ? esc(datosDelEvento(evento)) : 'Cargando evento...'}</p>
            </div>
            <button type="button" class="hor-btn-sec" data-panel-volver>
                <i class="fa-solid fa-arrow-left" aria-hidden="true"></i> Volver al evento
            </button>
        </section>`;
}
