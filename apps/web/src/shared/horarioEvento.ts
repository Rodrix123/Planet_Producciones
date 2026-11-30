// Horario de cada actividad del evento (pestaña Horarios del panel del evento).
//
// Funciones puras, sin navegador ni servidor, para poder probarlas (test/horarioEvento.test.ts).
// Las horas se manejan en minutos desde las 00:00 del día del evento (0 a 1439); el servidor guarda
// cada actividad con su fecha (events.carga_inicio...), que aquí es siempre la del evento o la del día
// siguiente. Si la hora de finalización es menor que la de inicio, la actividad termina al día
// siguiente; si son iguales, el horario no es válido (apps/server/src/asignaciones/reglas.ts).

import { ETAPA_INFO, ETAPAS, type Etapa, type HorariosDto } from './etapasPersonal';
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

/**
 * Horario de cada actividad, tal como lo tiene guardado el evento. Una actividad sin horario conserva,
 * como hora de inicio sugerida, la del evento; su hora de fin queda por definir.
 */
export function horariosDeEvento(e: { horaInicio: string | null; horarios: HorariosDto }): HorariosPorActividad {
    const sugerido = aMinutos(e.horaInicio);
    const horario = (etapa: Etapa): Horario => {
        const h = e.horarios[etapa];
        return h ? { inicio: aMinutos(h.inicio), fin: aMinutos(h.fin) } : { inicio: sugerido, fin: null };
    };
    return { carga: horario('carga'), organizacion: horario('organizacion'), desmonte: horario('desmonte') };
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
 * - invalido:    hay horarios editados sin aplicar con "Actualizar horario", o el tramo del evento es
 *                demasiado largo (no se guarda nada).
 * - sin-cambios: cada actividad tiene el horario que ya guarda el evento.
 * - listo:       se guardan los horarios (las actividades sin asignar van en null).
 */
export type Guardado =
    | { estado: 'invalido'; mensaje: string }
    | { estado: 'sin-cambios' }
    | { estado: 'listo'; horarios: HorariosDto };

export const MENSAJE_TRAMO_MUY_LARGO = 'Entre la primera hora de inicio y la última de finalización no pueden pasar 24 horas o más.';
export const MENSAJE_SIN_ACTIVIDADES = 'Asigna el horario de al menos una actividad.';

export function mensajeSinAplicar(etapas: readonly Etapa[]): string {
    return `Tienes cambios sin aplicar en ${nombresDeActividades(etapas)}: pulsa «Actualizar horario» o vuelve a la hora anterior.`;
}

/** Igual horario asignado: dos actividades sin asignar son iguales aunque tengan horas sueltas distintas. */
export const mismoAsignado = (a: Horario, b: Horario): boolean =>
    horarioRegistrado(a) ? horarioRegistrado(b) && mismoHorario(a, b) : !horarioRegistrado(b);

/** Minutos entre la primera hora de inicio y la última de finalización de las actividades asignadas; null si no hay ninguna. */
export function duracionDelTramo(horarios: HorariosPorActividad): number | null {
    const tramos = ETAPAS.filter((e) => horarioRegistrado(horarios[e])).map((e) => {
        const h = horarios[e];
        return { desde: h.inicio as number, hasta: (h.inicio as number) + (duracion(h) as number) };
    });
    if (tramos.length === 0) return null;
    return Math.max(...tramos.map((t) => t.hasta)) - Math.min(...tramos.map((t) => t.desde));
}

/**
 * @param horarios   horario asignado a cada actividad (la tabla "Horarios asignados")
 * @param guardado   horario que el evento tiene guardado
 * @param sinAplicar actividades con horas cambiadas que no se aplicaron con "Actualizar horario"
 */
export function evaluarGuardado(horarios: HorariosPorActividad, guardado: HorariosPorActividad, sinAplicar: readonly Etapa[]): Guardado {
    if (sinAplicar.length > 0) return { estado: 'invalido', mensaje: mensajeSinAplicar(sinAplicar) };
    if (ETAPAS.every((e) => mismoAsignado(horarios[e], guardado[e]))) return { estado: 'sin-cambios' };

    const tramo = duracionDelTramo(horarios);
    if (tramo === null) return { estado: 'invalido', mensaje: MENSAJE_SIN_ACTIVIDADES };
    if (tramo >= MINUTOS_DIA) return { estado: 'invalido', mensaje: MENSAJE_TRAMO_MUY_LARGO };

    const horario = (e: Etapa) => (horarioRegistrado(horarios[e]) ? { inicio: aHora(horarios[e].inicio as number), fin: aHora(horarios[e].fin as number) } : null);
    return { estado: 'listo', horarios: { carga: horario('carga'), organizacion: horario('organizacion'), desmonte: horario('desmonte') } };
}
