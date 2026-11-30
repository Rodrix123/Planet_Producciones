// Pestaña Resumen del panel del evento (panel-evento.ts): solo consulta.
//
// Arriba, el plan operativo (cuántas actividades y personas hay);
// en medio, una tarjeta por actividad (Carga, Organización y Desmonte) con su horario y su personal; abajo,
// los datos del evento con "Volver al evento". No guarda nada propio: se pinta con lo que ya cargaron las
// otras pestañas (el evento, con el horario de cada actividad, y su personal asignado), así que nunca
// muestra algo distinto de lo que muestran Horarios y Personal. "Editar horarios" y "Editar personal" llevan
// a esas pestañas (data-res-editar, que atiende panel-evento.ts).

import { esc } from './shared/panelShell';
import { datosDelEvento } from './shared/datosEvento';
import { agruparPorEtapa, contarPersonas, ETAPA_INFO, ETAPAS, type AsignadoDto, type Etapa, type EventoDto } from './shared/etapasPersonal';
import {
    formatearDuracion,
    formatearHora12,
    horariosDeEvento,
    resumirActividad,
    terminaAlDiaSiguiente,
    type HorariosPorActividad
} from './shared/horarioEvento';
import { htmlTarjetaActividad, type DatosTarjeta, type HorarioTarjeta } from './shared/tarjetaActividad';

const plural = (n: number, singular: string, varias: string): string => `${n} ${n === 1 ? singular : varias}`;

function htmlEditar(destino: 'horarios' | 'personal', texto: string): string {
    return `<button type="button" class="res-editar" data-res-editar="${destino}"><i class="fa-solid fa-pen" aria-hidden="true"></i> ${texto}</button>`;
}

/** El horario de una actividad con las horas ya escritas; sin horario completo todo queda en null. */
function horarioDeTarjeta(horarios: HorariosPorActividad, etapa: Etapa): HorarioTarjeta {
    const r = resumirActividad(horarios[etapa], null);
    return {
        inicio: r.inicio === null ? null : formatearHora12(r.inicio),
        fin: r.fin === null ? null : formatearHora12(r.fin),
        duracion: r.duracion === null ? null : formatearDuracion(r.duracion),
        diaSiguiente: r.asignado && terminaAlDiaSiguiente(horarios[etapa])
    };
}

/** Las tarjetas de Carga, Organización y Desmonte, y la de "Sin etapa" si hay personal sin actividad. */
function tarjetas(evento: EventoDto | null, asignados: AsignadoDto[] | null): DatosTarjeta[] {
    const horarios = evento ? horariosDeEvento(evento) : null;
    const { porEtapa, sinEtapa } = agruparPorEtapa(asignados ?? []);
    const nombres = (lista: AsignadoDto[]): string[] | null => (asignados === null ? null : lista.map((a) => a.nombre));

    const porActividad = ETAPAS.map((etapa): DatosTarjeta => ({
        id: etapa,
        nombre: ETAPA_INFO[etapa].nombre,
        icono: `fa-solid ${ETAPA_INFO[etapa].icono}`,
        horario: horarios ? horarioDeTarjeta(horarios, etapa) : null,
        personas: nombres(porEtapa[etapa])
    }));
    return sinEtapa.length === 0
        ? porActividad
        : [...porActividad, { id: 'sin-etapa', nombre: 'Sin etapa', icono: 'fa-regular fa-circle-question', personas: nombres(sinEtapa) }];
}

/** Barra del plan operativo: título, indicadores y accesos a editar. Los indicadores esperan a tener todos los datos. */
function htmlPlan(evento: EventoDto | null, asignados: AsignadoDto[] | null): string {
    let indicadores = '';
    if (evento && asignados) {
        const horarios = horariosDeEvento(evento);
        const { porEtapa } = agruparPorEtapa(asignados);
        // Una actividad cuenta si ya tiene horario o ya tiene personal.
        const actividades = ETAPAS.filter((e) => resumirActividad(horarios[e], null).asignado || porEtapa[e].length > 0).length;
        indicadores = `
            <li class="res-chip"><i class="fa-regular fa-calendar-check" aria-hidden="true"></i> ${plural(actividades, 'actividad', 'actividades')}</li>
            <li class="res-chip" id="resTotal"><i class="fa-solid fa-users" aria-hidden="true"></i> ${plural(contarPersonas(asignados), 'persona', 'personas')}</li>`;
    }
    return `
        <section class="res-plan" aria-labelledby="resTituloPlan">
            <div class="res-plan-titulo">
                <span class="res-plan-icono" aria-hidden="true"><i class="fa-regular fa-calendar-check"></i></span>
                <h3 id="resTituloPlan">Plan operativo del evento</h3>
            </div>
            <ul class="res-plan-datos">${indicadores}</ul>
            <div class="res-plan-acciones">
                ${htmlEditar('horarios', 'Editar horarios')}
                ${htmlEditar('personal', 'Editar personal')}
            </div>
        </section>`;
}

/**
 * @param asignados personal asignado al evento; null mientras todavía no se ha cargado
 */
export function htmlResumen(evento: EventoDto | null, asignados: AsignadoDto[] | null): string {
    return `
        <h2 class="hor-oculto" id="resTitulo" tabindex="-1">Resumen del evento</h2>
        ${htmlPlan(evento, asignados)}
        <div class="res-actividades">
            ${tarjetas(evento, asignados).map(htmlTarjetaActividad).join('')}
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
