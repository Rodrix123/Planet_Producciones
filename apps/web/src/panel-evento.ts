// Panel del evento que abre "Asignar personal" en el menú Eventos (eventos.ts). Ocupa el lugar de la
// vista de eventos y se organiza en tres pestañas:
//   Horarios  horario del evento por tipo de actividad (horarios-evento.ts)
//   Personal  la asignación de personal por función (asignacion-personal.ts)
//   Resumen   consulta del horario y del personal (resumen-evento.ts)
// Cambiar de pestaña solo muestra u oculta cada una: lo que se está editando en las demás se conserva
// hasta volver al evento. Personal se carga la primera vez que se abre su pestaña. El título de la
// página muestra la ruta "Eventos / <pestaña>" y, a la derecha, la fecha y el lugar del evento
// (#panelRuta y #panelEventoDatos en eventos.html).
//
// Aquí vive lo que comparten las pestañas: el evento y su personal asignado. Cada pestaña avisa
// cuando lo cambia (al cargar, guardar, asignar o quitar) y el Resumen se pinta siempre desde ese
// mismo estado, sin tener uno propio.

import { abrirAsignacionPersonal, actualizarAsignacionPersonal, cerrarAsignacionPersonal } from './asignacion-personal';
import { abrirHorarios, actualizarEventoHorarios, cerrarHorarios } from './horarios-evento';
import { htmlResumen } from './resumen-evento';
import type { AsignadoDto, EventoDto } from './shared/etapasPersonal';
import { formatearFechaMedia } from './shared/horarioEvento';
import { esc } from './shared/panelShell';

export type Pestana = 'horarios' | 'personal' | 'resumen';
const PESTANAS: readonly Pestana[] = ['horarios', 'personal', 'resumen'];

export interface OpcionesPanelEvento {
    /** Aviso flotante de la página. */
    avisar: (mensaje: string) => void;
    /** Al volver al evento; `huboCambios` indica si hay que refrescar la lista de eventos. */
    alCerrar: (huboCambios: boolean) => void | Promise<void>;
}

const panel = document.getElementById('panelAsignacion') as HTMLElement;
const ruta = document.getElementById('panelRuta');
const rutaPestana = document.getElementById('panelRutaPestana');
const datosEvento = document.getElementById('panelEventoDatos');
const botones = [...panel.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
const vistas: Record<Pestana, HTMLElement> = {
    horarios: document.getElementById('vistaHorarios') as HTMLElement,
    personal: document.getElementById('vistaPersonal') as HTMLElement,
    resumen: document.getElementById('vistaResumen') as HTMLElement
};
/** Nombre de cada pestaña en la ruta del título: "Eventos / Personal". */
const NOMBRE: Record<Pestana, string> = { horarios: 'Horarios', personal: 'Personal', resumen: 'Resumen' };
/** Título de cada pestaña: recibe el foco al entrar en ella desde un botón del panel. */
const TITULO: Record<Pestana, string> = { horarios: 'horTitulo', personal: 'asigTitulo', resumen: 'resTitulo' };

let eventoId = 0;
let opciones: OpcionesPanelEvento = { avisar: () => undefined, alCerrar: () => undefined };
let personalAbierto = false;
let huboCambios = false;
let evento: EventoDto | null = null;
/** Personal asignado al evento; null hasta que alguna pestaña lo carga. */
let asignados: AsignadoDto[] | null = null;

// ---------- Resumen ----------
function pintarResumen(): void {
    vistas.resumen.innerHTML = htmlResumen(eventoId, evento, asignados);
}

/** Fecha y lugar del evento, a la derecha del título de la página. */
function pintarDatosEvento(): void {
    if (!datosEvento) return;
    datosEvento.hidden = !evento;
    if (!evento) {
        datosEvento.innerHTML = '';
        return;
    }
    datosEvento.innerHTML = `
        <span><i class="fa-regular fa-calendar" aria-hidden="true"></i> ${evento.fecha ? esc(formatearFechaMedia(evento.fecha)) : 'Fecha por definir'}</span>
        <span class="panel-evento-sep" aria-hidden="true"></span>
        <span><i class="fa-solid fa-location-dot" aria-hidden="true"></i> ${esc(evento.lugar ?? 'Lugar por definir')}</span>`;
}

/** Datos nuevos del evento desde cualquier pestaña. */
function alCambiarEvento(e: EventoDto): void {
    evento = e;
    pintarDatosEvento();
    pintarResumen();
}

/** Personal asignado nuevo (al cargar, guardar, asignar o quitar), con el evento que viene con él. */
function alCambiarPersonal(respuesta: { evento: EventoDto; asignados: AsignadoDto[] }): void {
    asignados = respuesta.asignados;
    alCambiarEvento(respuesta.evento);
}

// ---------- Pestañas ----------
function activar(pestana: Pestana, foco: 'pestana' | 'titulo'): void {
    for (const boton of botones) {
        const elegida = boton.dataset.pestana === pestana;
        boton.setAttribute('aria-selected', String(elegida));
        boton.tabIndex = elegida ? 0 : -1;
    }
    for (const p of PESTANAS) vistas[p].hidden = p !== pestana;
    if (ruta) ruta.hidden = false;
    if (rutaPestana) rutaPestana.textContent = NOMBRE[pestana];
    // El horario puede haber quedado como borrador al guardar en Horarios: el Resumen lo lee al abrirse.
    if (pestana === 'resumen') pintarResumen();

    if (pestana === 'personal' && !personalAbierto) {
        personalAbierto = true;
        abrirAsignacionPersonal(eventoId, {
            avisar: opciones.avisar,
            alCerrar: (cambios) => {
                huboCambios ||= cambios;
                cerrar();
            },
            alActualizar: (respuesta) => {
                huboCambios = true;
                actualizarEventoHorarios(respuesta.evento);
                alCambiarPersonal(respuesta);
            },
            alContinuar: () => activar('resumen', 'titulo'),
            irAHorarios: () => activar('horarios', 'titulo')
        });
    }

    if (foco === 'pestana') botones.find((b) => b.dataset.pestana === pestana)?.focus();
    else document.getElementById(TITULO[pestana])?.focus();
}

function cerrar(): void {
    if (panel.hidden) return;
    cerrarHorarios();
    if (personalAbierto) cerrarAsignacionPersonal();
    personalAbierto = false;
    vistas.resumen.innerHTML = '';
    panel.hidden = true;
    if (ruta) ruta.hidden = true;
    evento = null;
    pintarDatosEvento();
    void opciones.alCerrar(huboCambios);
}

panel.addEventListener('click', (ev) => {
    const t = ev.target as HTMLElement;
    const pestana = t.closest<HTMLElement>('[role="tab"]')?.dataset.pestana as Pestana | undefined;
    if (pestana) {
        activar(pestana, 'pestana');
        return;
    }
    if (t.closest('[data-panel-volver]')) {
        cerrar();
        return;
    }
    // "Editar horarios" y "Editar personal" del Resumen llevan a su pestaña.
    const editar = t.closest<HTMLElement>('[data-res-editar]')?.dataset.resEditar as Pestana | undefined;
    if (editar) activar(editar, 'titulo');
});

// Teclado de las pestañas (patrón de pestañas de WAI-ARIA): flechas, Inicio y Fin.
panel.querySelector('[role="tablist"]')?.addEventListener('keydown', (ev) => {
    const tecla = (ev as KeyboardEvent).key;
    const actual = botones.indexOf(document.activeElement as HTMLButtonElement);
    if (actual < 0) return;
    const destino =
        tecla === 'ArrowRight' ? (actual + 1) % botones.length
            : tecla === 'ArrowLeft' ? (actual - 1 + botones.length) % botones.length
                : tecla === 'Home' ? 0
                    : tecla === 'End' ? botones.length - 1
                        : -1;
    if (destino < 0) return;
    ev.preventDefault();
    activar(botones[destino].dataset.pestana as Pestana, 'pestana');
});

/** Abre el panel de un evento en la pestaña Horarios. Quien llama oculta la vista de eventos. */
export function abrirPanelEvento(id: number, opts: OpcionesPanelEvento): void {
    eventoId = id;
    opciones = opts;
    personalAbierto = false;
    huboCambios = false;
    evento = null;
    asignados = null;
    panel.hidden = false;
    abrirHorarios(id, {
        avisar: opts.avisar,
        alCancelar: cerrar,
        alCargarEvento: alCambiarEvento,
        alCargarPersonal: (personal) => {
            asignados = personal;
            pintarResumen();
        },
        alGuardar: (respuesta) => {
            huboCambios = true;
            if (personalAbierto) actualizarAsignacionPersonal(respuesta);
            alCambiarPersonal(respuesta);
        },
        alContinuar: () => activar('personal', 'titulo')
    });
    pintarResumen();
    activar('horarios', 'titulo');
}
