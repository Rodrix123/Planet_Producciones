// Borrador de los horarios de un evento (pestaña Horarios).
//
// La base de datos todavía no tiene dónde guardar un horario por actividad, así que el borrador
// vive en el navegador, como el del evento en creación (borrador-evento.ts). Usa localStorage para
// que dure aunque se cierre la pestaña; solo lo ve quien lo guardó, en ese navegador. Se borra al
// guardar el horario en el servidor o al descartarlo.

import { ETAPAS, type Etapa } from './etapasPersonal';
import { horarioGuardado, horariosConBorrador, MINUTOS_DIA, type Horario, type HorariosPorActividad } from './horarioEvento';

export interface BorradorHorario {
    /** Fecha del evento cuando se guardó: si el evento cambia de fecha, el borrador ya no sirve. */
    fecha: string;
    /** Horario de cada actividad; las que falten conservan el horario guardado del evento. */
    horarios: Partial<Record<Etapa, Horario>>;
    /** Momento en que se guardó (ISO 8601). */
    guardadoEn: string;
}

/** Lo que se usa del almacenamiento; las pruebas pasan uno en memoria. */
export type Almacen = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const PREFIJO = 'planet.horarioBorrador.';

function almacenDelNavegador(): Almacen | null {
    try {
        return window.localStorage;
    } catch {
        return null; // sin navegador o con el almacenamiento bloqueado
    }
}

const esMinuto = (valor: unknown): valor is number | null =>
    valor === null || (Number.isInteger(valor) && (valor as number) >= 0 && (valor as number) < MINUTOS_DIA);

const esObjeto = (valor: unknown): valor is Record<string, unknown> =>
    typeof valor === 'object' && valor !== null && !Array.isArray(valor);

const esEtapa = (valor: string): valor is Etapa => (ETAPAS as readonly string[]).includes(valor);

/** Horarios por actividad del formato actual; null si alguno está dañado. */
function leerHorarios(crudo: unknown): Partial<Record<Etapa, Horario>> | null {
    if (!esObjeto(crudo)) return null;
    const horarios: Partial<Record<Etapa, Horario>> = {};
    for (const [clave, h] of Object.entries(crudo)) {
        if (!esEtapa(clave) || !esObjeto(h) || !esMinuto(h.inicio) || !esMinuto(h.fin)) return null;
        horarios[clave] = { inicio: h.inicio, fin: h.fin };
    }
    return horarios;
}

/**
 * Formato anterior (un solo horario para los tipos de actividad elegidos): se lee como ese horario
 * en cada tipo elegido, para no perder borradores guardados antes del horario por actividad.
 */
function leerFormatoAnterior(b: Record<string, unknown>): Partial<Record<Etapa, Horario>> | null {
    const { inicio, fin, etapas } = b;
    if (!esMinuto(inicio) || !esMinuto(fin) || !Array.isArray(etapas)) return null;
    const elegidas = ETAPAS.filter((e) => etapas.includes(e));
    if (elegidas.length !== etapas.length) return null;
    return Object.fromEntries(elegidas.map((e) => [e, { inicio, fin }]));
}

/** Devuelve false si no se pudo guardar (almacenamiento bloqueado o lleno). */
export function guardarBorradorHorario(eventoId: number, borrador: BorradorHorario, almacen = almacenDelNavegador()): boolean {
    try {
        almacen?.setItem(PREFIJO + eventoId, JSON.stringify(borrador));
        return almacen !== null;
    } catch {
        return false;
    }
}

/** El borrador del evento, o null si no hay, está dañado o es de otra fecha del evento. */
export function leerBorradorHorario(eventoId: number, fecha: string, almacen = almacenDelNavegador()): BorradorHorario | null {
    try {
        const crudo = almacen?.getItem(PREFIJO + eventoId);
        if (!crudo) return null;
        const b: unknown = JSON.parse(crudo);
        if (!esObjeto(b) || b.fecha !== fecha || typeof b.guardadoEn !== 'string') return null;
        const horarios = 'horarios' in b ? leerHorarios(b.horarios) : leerFormatoAnterior(b);
        return horarios ? { fecha, horarios, guardadoEn: b.guardadoEn } : null;
    } catch {
        return null;
    }
}

export function borrarBorradorHorario(eventoId: number, almacen = almacenDelNavegador()): void {
    try {
        almacen?.removeItem(PREFIJO + eventoId);
    } catch {
        // sin almacenamiento no hay nada que borrar
    }
}

/** Horario de cada actividad del evento: el guardado, con el borrador del navegador encima si lo hay. */
export function horariosDelEvento(
    eventoId: number,
    evento: { fecha: string | null; horaInicio: string | null; horaFin: string | null },
    almacen = almacenDelNavegador()
): HorariosPorActividad {
    const borrador = evento.fecha ? leerBorradorHorario(eventoId, evento.fecha, almacen) : null;
    return horariosConBorrador(horarioGuardado(evento), borrador?.horarios);
}

/** "16 nov. 2026, 10:30 a. m." para el aviso del borrador. */
export function formatearGuardadoEn(iso: string): string {
    const fecha = new Date(iso);
    if (Number.isNaN(fecha.getTime())) return '';
    return fecha.toLocaleString('es-CO', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}
