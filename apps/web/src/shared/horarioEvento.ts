// Horario de cada actividad del evento (pestaña Horarios del panel del evento).
//
// Funciones puras, sin navegador ni servidor, para poder probarlas (test/horarioEvento.test.ts).
// Las horas se manejan en minutos desde las 00:00 del día del evento (0 a 1439), igual que el
// servidor guarda el horario: la hora de inicio del evento y events.hora_fin, sin fecha propia.
// Si la hora de finalización es menor que la de inicio, el evento termina al día siguiente; si son
// iguales, el horario no es válido (apps/server/src/asignaciones/reglas.ts, intervaloDe).

import { ETAPA_INFO, ETAPAS, type Etapa } from './etapasPersonal';
import { unirNombres } from './listaPersonal';

export const MINUTOS_DIA = 24 * 60;
/** La duración va de 1 minuto a 23 h 59 min: el fin es una hora del día distinta de la de inicio. */
export const DURACION_MAXIMA = MINUTOS_DIA - 1;

export interface Horario {
    /** Minutos desde las 00:00 del día del evento; null = sin definir. */
    inicio: number | null;
    /** Hora del día en que termina, en minutos; menor que el inicio = termina al día siguiente. */
    fin: number | null;
}

export type Periodo = 'am' | 'pm';

/** Hora en formato de 12 horas, como la muestran los controles: 9:00 p. m. */
export interface Hora12 {
    hora: number; // 1 a 12
    minuto: number; // 0 a 59
    periodo: Periodo;
}

const FORMATO_HORA = /^([01]\d|2[0-3]):([0-5]\d)(:[0-5]\d)?$/;

const enElDia = (minutos: number): number => ((minutos % MINUTOS_DIA) + MINUTOS_DIA) % MINUTOS_DIA;

/** "21:00" o "21:00:00" -> 1260; null si no es una hora válida. */
export function aMinutos(hora: string | null | undefined): number | null {
    const partes = FORMATO_HORA.exec(hora ?? '');
    return partes ? Number(partes[1]) * 60 + Number(partes[2]) : null;
}

/** 1260 -> "21:00" (el formato que recibe el servidor). */
export function aHora(minutos: number): string {
    const m = enElDia(minutos);
    return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** 1260 -> { hora: 9, minuto: 0, periodo: 'pm' }; 0 -> 12:00 a. m.; 720 -> 12:00 p. m. */
export function a12Horas(minutos: number): Hora12 {
    const m = enElDia(minutos);
    const h24 = Math.floor(m / 60);
    return { hora: h24 % 12 || 12, minuto: m % 60, periodo: h24 < 12 ? 'am' : 'pm' };
}

export function de12Horas({ hora, minuto, periodo }: Hora12): number {
    return ((hora % 12) + (periodo === 'pm' ? 12 : 0)) * 60 + minuto;
}

/** "9:00 p. m." */
export function formatearHora12(minutos: number): string {
    const { hora, minuto, periodo } = a12Horas(minutos);
    return `${hora}:${String(minuto).padStart(2, '0')} ${periodo === 'am' ? 'a. m.' : 'p. m.'}`;
}

/** Minutos entre el inicio y el fin (pasando la medianoche si hace falta); null si falta algo o son iguales. */
export function duracion(h: Horario): number | null {
    if (h.inicio === null || h.fin === null) return null;
    const minutos = enElDia(h.fin - h.inicio);
    return minutos === 0 ? null : minutos;
}

export function terminaAlDiaSiguiente(h: Horario): boolean {
    return h.inicio !== null && h.fin !== null && h.fin < h.inicio;
}

/** "2026-11-29" + 1 -> "2026-11-30". Fechas de calendario, sin zona horaria. */
export function sumarDias(fecha: string, dias: number): string {
    const [anio, mes, dia] = fecha.split('-').map(Number);
    return new Date(Date.UTC(anio, mes - 1, dia + dias)).toISOString().slice(0, 10);
}

/** Fecha en que termina: la del evento o, si pasa la medianoche, la del día siguiente. */
export function fechaDeFin(fecha: string, h: Horario): string | null {
    if (h.fin === null) return null;
    return terminaAlDiaSiguiente(h) ? sumarDias(fecha, 1) : fecha;
}

/** Cambia la hora de inicio y conserva la duración (el fin se mueve con ella), como en un calendario. */
export function cambiarInicio(h: Horario, inicio: number): Horario {
    const minutos = duracion(h);
    return { inicio: enElDia(inicio), fin: minutos === null ? h.fin : enElDia(inicio + minutos) };
}

export function cambiarFin(h: Horario, fin: number): Horario {
    return { inicio: h.inicio, fin: enElDia(fin) };
}

/** "4 horas", "1 hora", "45 minutos", "4 h 30 min". */
export function formatearDuracion(minutos: number): string {
    const horas = Math.floor(minutos / 60);
    const resto = minutos % 60;
    if (horas > 0 && resto > 0) return `${horas} h ${resto} min`;
    if (horas > 0) return `${horas} ${horas === 1 ? 'hora' : 'horas'}`;
    return `${resto} ${resto === 1 ? 'minuto' : 'minutos'}`;
}

const MESES_CORTOS = ['ene.', 'feb.', 'mar.', 'abr.', 'may.', 'jun.', 'jul.', 'ago.', 'sept.', 'oct.', 'nov.', 'dic.'];

/** "2026-11-29" -> "29 nov. 2026" */
export function formatearFechaMedia(fecha: string): string {
    const [anio, mes, dia] = fecha.split('-').map(Number);
    return `${dia} ${MESES_CORTOS[mes - 1]} ${anio}`;
}

export const mismoHorario = (a: Horario, b: Horario): boolean => a.inicio === b.inicio && a.fin === b.fin;

// ---------- Horario de cada actividad ----------

/** Horario de Carga, Organización y Desmonte. */
export type HorariosPorActividad = Record<Etapa, Horario>;

/** El mismo horario para las tres actividades (así guarda hoy la base el horario del evento). */
export function mismoParaTodas(h: Horario): HorariosPorActividad {
    return { carga: { ...h }, organizacion: { ...h }, desmonte: { ...h } };
}

/** Un horario está asignado cuando tiene hora de inicio y de finalización, y son distintas. */
export const horarioRegistrado = (h: Horario): boolean => duracion(h) !== null;

export type EstadoAsignacion = 'asignado' | 'sin-asignar';

export const estadoDeActividad = (h: Horario): EstadoAsignacion => (horarioRegistrado(h) ? 'asignado' : 'sin-asignar');

/** Horario que el evento tiene guardado en el servidor (su hora de inicio y events.hora_fin). */
export const horarioGuardado = (e: { horaInicio: string | null; horaFin: string | null }): Horario => ({
    inicio: aMinutos(e.horaInicio),
    fin: aMinutos(e.horaFin)
});

/**
 * Horario de cada actividad: el guardado del evento para las tres, salvo las que el borrador
 * (shared/borradorHorario.ts) cambia por otro. Es lo que muestran la pestaña Horarios, el Resumen y
 * el detalle del evento, para que los tres coincidan.
 */
export function horariosConBorrador(guardado: Horario, borrador: Partial<Record<Etapa, Horario>> | undefined): HorariosPorActividad {
    const horarios = mismoParaTodas(guardado);
    for (const etapa of ETAPAS) {
        const delBorrador = borrador?.[etapa];
        if (delBorrador) horarios[etapa] = { ...delBorrador };
    }
    return horarios;
}

/** Lo que se muestra de una actividad en una tabla de horarios; sin horario completo todo queda en null. */
export interface ResumenActividad {
    asignado: boolean;
    inicio: number | null;
    fin: number | null;
    /** Minutos entre el inicio y el fin, también cuando pasan la medianoche. */
    duracion: number | null;
    /** Fecha en que termina (la del evento o la del día siguiente); null sin fecha o sin horario. */
    fechaFin: string | null;
}

/** Sin horario completo la fila no muestra horas sueltas: así ninguna tabla enseña un intervalo a medias. */
export function resumirActividad(h: Horario, fecha: string | null): ResumenActividad {
    const minutos = duracion(h);
    if (minutos === null) return { asignado: false, inicio: null, fin: null, duracion: null, fechaFin: null };
    return { asignado: true, inicio: h.inicio, fin: h.fin, duracion: minutos, fechaFin: fecha ? fechaDeFin(fecha, h) : null };
}

/** Cuántas actividades tienen su horario asignado (el contador "2 de 3 asignados"). */
export const contarAsignadas = (horarios: HorariosPorActividad): number => ETAPAS.filter((e) => horarioRegistrado(horarios[e])).length;

/** Actividades cuyo horario es distinto en `a` y en `b`, en su orden (Carga, Organización, Desmonte). */
export function actividadesDistintas(a: HorariosPorActividad, b: HorariosPorActividad): Etapa[] {
    return ETAPAS.filter((e) => !mismoHorario(a[e], b[e]));
}

/** "Carga y Organización", en su orden. */
export function nombresDeActividades(etapas: readonly Etapa[]): string {
    return unirNombres(ETAPAS.filter((e) => etapas.includes(e)).map((e) => ETAPA_INFO[e].nombre));
}

/**
 * Lo que falta para poder aplicar un horario a una actividad ("Actualizar horario"); null si está
 * completo. `campo` dice junto a qué hora se muestra el aviso.
 */
export function problemaDelHorario(h: Horario): { campo: 'inicio' | 'fin'; mensaje: string } | null {
    if (h.inicio === null) return { campo: 'inicio', mensaje: 'Elige la hora de inicio.' };
    if (h.fin === null) return { campo: 'fin', mensaje: 'Elige la hora de finalización.' };
    if (duracion(h) === null) return { campo: 'fin', mensaje: 'Debe ser distinta de la hora de inicio.' };
    return null;
}

// ---------- Qué se puede guardar ----------

/**
 * Lo que pasa al pulsar "Guardar y continuar":
 * - invalido:    hay horarios editados sin aplicar con "Actualizar horario" (no se guarda nada).
 * - borrador:    la base de datos todavía no tiene dónde guardarlos (horarios distintos por
 *                actividad, alguna sin asignar u otra hora de inicio): quedan como borrador en el
 *                navegador.
 * - sin-cambios: las tres actividades tienen el horario que ya guarda el evento.
 * - listo:       las tres comparten horario y empiezan a la hora del evento: se guarda la hora de
 *                finalización del evento con POST /api/eventos/:id/personal.
 */
export type Guardado =
    | { estado: 'invalido'; mensaje: string }
    | { estado: 'borrador'; mensaje: string }
    | { estado: 'sin-cambios' }
    | { estado: 'listo'; horaFin: string };

const AL_GUARDAR_BORRADOR = 'al guardar, los horarios quedan como borrador en este navegador.';
export const MENSAJE_HORARIOS_DISTINTOS = `Cada actividad tiene su propio horario y, por ahora, el evento guarda uno solo para las tres: ${AL_GUARDAR_BORRADOR}`;
export const MENSAJE_EVENTO_SIN_INICIO = `El evento no tiene hora de inicio registrada: ${AL_GUARDAR_BORRADOR}`;

export function mensajeOtroInicio(inicioDelEvento: number): string {
    return `La hora de inicio es distinta de la del evento (${formatearHora12(inicioDelEvento)}), que por ahora no se cambia desde aquí: ${AL_GUARDAR_BORRADOR}`;
}

export function mensajeSinAsignar(etapas: readonly Etapa[]): string {
    return `${nombresDeActividades(etapas)} ${etapas.length === 1 ? 'sigue' : 'siguen'} sin asignar: ${AL_GUARDAR_BORRADOR}`;
}

export function mensajeSinAplicar(etapas: readonly Etapa[]): string {
    return `Tienes cambios sin aplicar en ${nombresDeActividades(etapas)}: pulsa «Actualizar horario» o vuelve a la hora anterior.`;
}

/**
 * @param horarios   horario asignado a cada actividad (la tabla "Horarios asignados")
 * @param guardado   horario que el evento tiene guardado (su hora de inicio y events.hora_fin)
 * @param sinAplicar actividades con horas cambiadas que no se aplicaron con "Actualizar horario"
 */
export function evaluarGuardado(horarios: HorariosPorActividad, guardado: Horario, sinAplicar: readonly Etapa[]): Guardado {
    if (sinAplicar.length > 0) return { estado: 'invalido', mensaje: mensajeSinAplicar(sinAplicar) };
    if (ETAPAS.every((e) => mismoHorario(horarios[e], guardado))) return { estado: 'sin-cambios' };

    const sinAsignar = ETAPAS.filter((e) => !horarioRegistrado(horarios[e]));
    if (sinAsignar.length > 0) return { estado: 'borrador', mensaje: mensajeSinAsignar(sinAsignar) };

    const comun = horarios[ETAPAS[0]];
    if (!ETAPAS.every((e) => mismoHorario(horarios[e], comun))) return { estado: 'borrador', mensaje: MENSAJE_HORARIOS_DISTINTOS };
    if (guardado.inicio === null) return { estado: 'borrador', mensaje: MENSAJE_EVENTO_SIN_INICIO };
    if (comun.inicio !== guardado.inicio) return { estado: 'borrador', mensaje: mensajeOtroInicio(guardado.inicio) };
    // Las tres son iguales, están completas y empiezan a la hora del evento; como no son el horario
    // guardado, lo que cambia es la hora de finalización.
    return { estado: 'listo', horaFin: aHora(comun.fin as number) };
}
