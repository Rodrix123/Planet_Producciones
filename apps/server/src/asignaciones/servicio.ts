// Asignación de personal a eventos confirmados (historia de usuario 2).
//
// Reutiliza lo que ya existe en la base (ver supabase/migrations/0011_asignacion_personal.sql):
// - Cada asignación es una fila de event_staff (evento + perfil). Las hechas aquí, a mano, van sin
//   convocatoria y sin respuesta; las que llegan del flujo de WhatsApp (rama
//   feature/disponibilidad-personal-whatsapp) traen su convocatoria y cuentan solo si quedaron
//   CONFIRMADO. Las PENDIENTE o RECHAZADO no son personal asignado.
// - El personal es la nómina activa (empleados) más las cuentas con el rol "trabajador". Como
//   event_staff apunta a profiles, cada persona de la nómina se asigna con su cuenta: la de su
//   celular si ya existe y, si no, una que se crea aquí la primera vez que se le asigna (usuario de
//   Supabase Auth solo con su celular, sin correo ni contraseña, y su perfil "trabajador").
// - Fecha y hora de inicio salen del evento o, si faltan, de su cotización; la hora de fin es
//   events.hora_fin, que la administradora define al asignar.
// - Cada actividad (Carga, Organización y Desmonte) puede tener su propio horario: seis columnas de
//   events (migración 20261130110000, guardarHorarios). Con alguna asignada, el evento va de la primera
//   hora de inicio a la última de finalización de sus actividades (HORA_INICIO_SQL y HORA_FIN_SQL):
//   con ese tramo se comprueban los choques, el plazo de asignación y la disponibilidad del personal.
//   Sin ninguna, rige el horario de antes (events.hora_fin) y es el mismo para las tres.
// - La asignación (y quitar personal) se cierra cuando termina el evento (la última actividad), en la
//   hora de Colombia (reglas.ts, cierreDeAsignacion); después solo se puede consultar.
//
// Las consultas reciben la conexión por parámetro (ver conexion.ts) para poder probarlas con un
// Postgres embebido sin tocar la base real.

import { descifrar } from '@my-app/db/cifrado';
import type { BaseDeDatos, Conexion } from './conexion';
import {
    cierreDeAsignacion,
    esHora,
    intervaloDe,
    motivoDelEvento,
    motivosDePersona,
    msHastaElCierre,
    normalizarCelular,
    terminaAlDiaSiguiente,
    diasQueOcupa,
    type Compromiso,
    type Intervalo,
    type MotivoPersona
} from './reglas';

/** Rol de profiles del personal operativo (el mismo nombre que usa la rama de WhatsApp). */
export const ROL_TRABAJADOR = 'trabajador';

const MAX_PERSONAS = 100;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALFABETICO = new Intl.Collator('es', { sensitivity: 'base', numeric: true });

/** Error esperado con su código HTTP; el router lo convierte en { status: 'error', codigo, message }. */
export class ErrorAsignacion extends Error {
    constructor(
        readonly estadoHttp: number,
        readonly codigo: string,
        mensaje: string,
        readonly detalles?: unknown
    ) {
        super(mensaje);
    }
}

const falla = (estadoHttp: number, codigo: string, mensaje: string, detalles?: unknown) =>
    new ErrorAsignacion(estadoHttp, codigo, mensaje, detalles);

/**
 * Etapas fijas del evento, en su orden (migración 0012). Una persona puede estar en varias; la lista
 * se guarda en event_staff.etapas siempre en este orden y sin repetir. NULL = asignada sin etapa.
 * Cada etapa puede tener su horario (guardarHorarios), pero los choques se calculan con el tramo
 * completo del evento, de la primera hora de inicio a la última de finalización.
 */
export const ETAPAS = ['carga', 'organizacion', 'desmonte'] as const;
export type Etapa = (typeof ETAPAS)[number];

export const ETIQUETA_ETAPA: Record<Etapa, string> = {
    carga: 'Carga',
    organizacion: 'Organización',
    desmonte: 'Desmonte'
};

export const esEtapa = (valor: unknown): valor is Etapa => typeof valor === 'string' && (ETAPAS as readonly string[]).includes(valor);

/** Etapas válidas en el orden de ETAPAS, sin repetir; null si no queda ninguna. */
function ordenarEtapas(etapas: readonly unknown[] | null | undefined): Etapa[] | null {
    const lista = ETAPAS.filter((e) => (etapas ?? []).includes(e));
    return lista.length > 0 ? lista : null;
}

/** Crea los usuarios de Supabase Auth del personal. Se inyecta para probar sin tocar Supabase. */
export interface CuentasDePersonal {
    /** Usuario solo con celular (sin correo ni contraseña). `yaExiste` si ese celular ya tiene usuario. */
    crearUsuario(datos: { telefono: string; nombre: string; empleadoId: string }): Promise<{ id: string } | { yaExiste: true }>;
    eliminarUsuario(id: string): Promise<void>;
}

// ---------------------------------------------------------------------------------------------
// Lo que recibe la pantalla
// ---------------------------------------------------------------------------------------------

/** Horario de una actividad: horas HH:MM; si el fin es menor o igual que el inicio, termina al día siguiente. */
export interface HorarioActividadDto {
    inicio: string;
    fin: string;
}

/** Horario de cada actividad; null = sin asignar. */
export type HorariosDto = Record<Etapa, HorarioActividadDto | null>;

export interface EventoDto {
    id: number;
    nombre: string;
    fecha: string | null;
    /** Primera hora de inicio de las actividades (o la hora del evento, si ninguna tiene horario propio). */
    horaInicio: string | null;
    /** Última hora de finalización de las actividades (o events.hora_fin, si ninguna tiene horario propio). */
    horaFin: string | null;
    horarios: HorariosDto;
    lugar: string | null;
    confirmado: boolean;
    asignable: boolean;
    motivo: { codigo: string; mensaje: string } | null;
    /**
     * Milisegundos que faltan para que se cierre la asignación de personal (cuando termina
     * el evento; ver cierreDeAsignacion), medidos con el reloj del servidor. 0 si ya se cerró;
     * null si el evento no tiene fecha. La pantalla lo usa para bloquear "Asignar personal" a tiempo.
     */
    asignacionCierraEnMs: number | null;
}

export interface AsignadoDto {
    perfilId: string;
    nombre: string;
    /** manual = asignado en esta pantalla; whatsapp = confirmó una convocatoria. */
    origen: 'manual' | 'whatsapp';
    horaInicio: string | null;
    horaFin: string | null;
    puedeQuitarse: boolean;
    /** Etapas en las que trabaja (en orden); null = asignado sin etapa. */
    etapas: Etapa[] | null;
    /**
     * Tipo de contrato de su ficha de la nómina (empleados.tipo_contrato, enlazada por el celular):
     * con_contrato, freelance_fijo o freelance_no_fijo. null si su cuenta no está en la nómina.
     */
    tipoContrato: string | null;
    /** Choques con otros eventos según la hora de finalización evaluada (vacío = sin problema). */
    motivos: MotivoPersona[];
}

export type EstadoPersona =
    | 'DISPONIBLE'
    | 'ASIGNADO'
    | 'CONVOCADO'
    | 'RECHAZO_WHATSAPP'
    | 'NO_DISPONIBLE'
    | 'SIN_CELULAR'
    | 'SIN_COMPROBAR';

export interface PersonaDto {
    /** Lo que se envía al asignar: "p:<perfil>" si ya tiene cuenta, "e:<empleado>" si aún no. */
    clave: string;
    perfilId: string | null;
    empleadoId: string | null;
    nombre: string;
    /** Tipo de vinculación: con contrato, freelance... */
    detalle: string;
    /**
     * Código del tipo de contrato de la nómina (empleados.tipo_contrato): con_contrato, freelance_fijo
     * o freelance_no_fijo. null para las cuentas "trabajador" que no están en la nómina. Lo usa el
     * filtro "Tipo de contrato" de la pantalla.
     */
    tipoContrato: string | null;
    estado: EstadoPersona;
    /**
     * Se puede elegir para asignar. Quien ya está en el evento (ASIGNADO) también se puede elegir para
     * sumarle otra etapa; la pantalla no lo ofrece para una etapa en la que ya está (ver `etapas`).
     */
    seleccionable: boolean;
    /** Etapas en las que ya está en este evento (solo si está ASIGNADO); null si no tiene. */
    etapas: Etapa[] | null;
    motivos: { codigo: string; mensaje: string }[];
}

export interface ConsultaPersonalDto {
    evento: EventoDto;
    /** Hora de finalización con la que se calculó la disponibilidad (la propuesta o la guardada). */
    horaFinEvaluada: string | null;
    terminaAlDiaSiguiente: boolean;
    asignados: AsignadoDto[];
    personal: PersonaDto[];
}

// ---------------------------------------------------------------------------------------------
// Consultas
// ---------------------------------------------------------------------------------------------

interface FilaEvento {
    id: string;
    confirmado: boolean;
    cancelado: boolean;
    fecha: string | null;
    hora_inicio: string | null;
    hora_fin: string | null;
    /** Alguna actividad tiene horario propio (columnas de la migración 20261130110000). */
    con_horarios: boolean;
    carga_inicio: string | null;
    carga_fin: string | null;
    organizacion_inicio: string | null;
    organizacion_fin: string | null;
    desmonte_inicio: string | null;
    desmonte_fin: string | null;
    nombre: string;
    lugar: string | null;
    /** Ahora en Colombia, en minutos desde la época como reglas.minutosDesdeEpoca (con fracción). */
    ahora: number;
}

// La hora 00:00 de events es relleno de "finalizar cotización" cuando nadie indicó la hora: se toma la
// de la cotización. Una medianoche real se conserva porque crearEvento la guarda en las dos tablas.
// Con horarios por actividad, el evento empieza con la primera actividad y termina con la última (en la
// hora de Colombia); sin ellos, el horario de antes. least/greatest ignoran las actividades sin asignar.
const HORA_INICIO_SQL = `coalesce((least(e.carga_inicio, e.organizacion_inicio, e.desmonte_inicio) at time zone 'America/Bogota')::time, nullif(e.hour, time '00:00'), q.hour)`;
const HORA_FIN_SQL = `coalesce((greatest(e.carga_fin, e.organizacion_fin, e.desmonte_fin) at time zone 'America/Bogota')::time, e.hora_fin)`;
const CON_HORARIOS_SQL = `(e.carga_inicio is not null or e.organizacion_inicio is not null or e.desmonte_inicio is not null)`;
const HORA_DE_ACTIVIDAD_SQL = (columna: string): string => `to_char(e.${columna} at time zone 'America/Bogota', 'HH24:MI')`;
const NOMBRE_EVENTO_SQL = `coalesce(nullif(btrim(e.event_type), ''), nullif(btrim(q.event_type), ''), 'Evento')`;

async function leerEvento(c: Conexion, eventoId: number, bloquear = false): Promise<FilaEvento | null> {
    const { rows } = await c.query<FilaEvento>(
        `select e.id::text as id,
                e.confirmed as confirmado,
                (q.estado = 'cancelada') as cancelado,
                coalesce(e.date, q.date)::text as fecha,
                to_char(${HORA_INICIO_SQL}, 'HH24:MI') as hora_inicio,
                to_char(${HORA_FIN_SQL}, 'HH24:MI') as hora_fin,
                ${CON_HORARIOS_SQL} as con_horarios,
                ${HORA_DE_ACTIVIDAD_SQL('carga_inicio')} as carga_inicio,
                ${HORA_DE_ACTIVIDAD_SQL('carga_fin')} as carga_fin,
                ${HORA_DE_ACTIVIDAD_SQL('organizacion_inicio')} as organizacion_inicio,
                ${HORA_DE_ACTIVIDAD_SQL('organizacion_fin')} as organizacion_fin,
                ${HORA_DE_ACTIVIDAD_SQL('desmonte_inicio')} as desmonte_inicio,
                ${HORA_DE_ACTIVIDAD_SQL('desmonte_fin')} as desmonte_fin,
                ${NOMBRE_EVENTO_SQL} as nombre,
                nullif(concat_ws(' · ', coalesce(v.name, e.venue_nombre_manual, q.venue_nombre_manual), v.city), '') as lugar,
                -- Hora de pared de Colombia: extract da los segundos "nominales" desde 1970, sin zona
                extract(epoch from (now() at time zone 'America/Bogota'))::float8 / 60 as ahora
           from public.events e
           join public.quote q on q.id = e.quote_id
           left join public.venue v on v.id = coalesce(e.venue_id, q.venue_id)
          where e.id = $1
          ${bloquear ? 'for update of e' : ''}`,
        [eventoId]
    );
    return rows[0] ?? null;
}

interface FilaDelEvento {
    perfil_id: string;
    nombre: string;
    de_whatsapp: boolean;
    estado_respuesta: string | null;
    etapas: string[] | null;
    conv_inicio: string | null;
    conv_fin: string | null;
    tipo_contrato: string | null;
}

/**
 * Celular de una ficha de la nómina en el formato de auth.users.phone: solo dígitos y, si es un
 * celular colombiano de 10 dígitos (empieza por 3), con el 57 delante. A diferencia de
 * normalizarCelular (reglas.ts) no descarta números raros: solo sirve para buscar la cuenta.
 * El teléfono se guarda cifrado en la base, por eso esta comparación se hace aquí y no en SQL.
 */
function celularDeNomina(telefonoGuardado: string | null): string | null {
    const digitos = (descifrar(telefonoGuardado) ?? '').replace(/\D/g, '');
    if (/^3\d{9}$/.test(digitos)) return `57${digitos}`;
    return digitos || null;
}

interface FichaNomina {
    empleado_id: string;
    nombre: string;
    tipo_contrato: string | null;
    activo: boolean;
    /** Celular ya descifrado y normalizado (celularDeNomina). */
    telefono: string | null;
}

/** Todas las fichas de la nómina (activas e inactivas), con el celular descifrado. */
async function fichasNomina(c: Conexion): Promise<FichaNomina[]> {
    const { rows } = await c.query<Omit<FichaNomina, 'telefono'> & { telefono: string | null }>(
        `select e.id::text as empleado_id, btrim(e.nombre) as nombre, e.tipo_contrato, e.activo, e.telefono
           from public.empleados e`
    );
    return rows.map((f) => ({ ...f, telefono: celularDeNomina(f.telefono) }));
}

/** Filas de event_staff de este evento (asignadas, convocadas o que rechazaron). */
async function filasDelEvento(c: Conexion, eventoId: number): Promise<FilaDelEvento[]> {
    // Una tras otra: dentro de una transacción la conexión es una sola.
    const { rows } = await c.query<Omit<FilaDelEvento, 'tipo_contrato'> & { celular: string | null }>(
            `select s.profile_id::text as perfil_id,
                    coalesce(nullif(btrim(p.nombre), ''), p.correo, 'Sin nombre') as nombre,
                    (s.convocatoria_id is not null) as de_whatsapp,
                    s.estado_respuesta,
                    s.etapas,
                    to_char(cv.hora_inicio, 'HH24:MI') as conv_inicio,
                    to_char(cv.hora_fin, 'HH24:MI') as conv_fin,
                    u.phone as celular
               from public.event_staff s
               join public.profiles p on p.id = s.profile_id
               left join public.convocatorias cv on cv.id = s.convocatoria_id
               left join auth.users u on u.id = s.profile_id
              where s.event_id = $1`,
            [eventoId]
        );
    const nomina = await fichasNomina(c);

    // Su ficha de la nómina: la del mismo celular, la activa primero.
    const contratoPorCelular = new Map<string, string | null>();
    for (const ficha of [...nomina].sort((a, b) => Number(b.activo) - Number(a.activo))) {
        if (ficha.telefono && !contratoPorCelular.has(ficha.telefono)) contratoPorCelular.set(ficha.telefono, ficha.tipo_contrato);
    }
    return rows.map(({ celular, ...fila }) => ({
        ...fila,
        tipo_contrato: celular ? contratoPorCelular.get(celular) ?? null : null
    }));
}

const cuentaComoAsignado = (estadoRespuesta: string | null): boolean =>
    estadoRespuesta === null || estadoRespuesta === 'CONFIRMADO';

interface Candidato {
    empleadoId: string | null;
    perfilId: string | null;
    nombre: string;
    tipoContrato: string | null;
    telefono: string | null;
}

const DETALLE_CONTRATO: Record<string, string> = {
    con_contrato: 'Con contrato',
    freelance_fijo: 'Freelance fijo',
    freelance_no_fijo: 'Freelance no fijo'
};

/**
 * El personal que se puede asignar: la nómina activa (con la cuenta de su celular, si la tiene) y
 * las cuentas "trabajador" que no son de la nómina. Una cuenta de alguien que salió de la nómina
 * (activo = false) no aparece. El celular se normaliza igual que normalizarCelular (reglas.ts).
 */
async function listarCandidatos(c: Conexion): Promise<Candidato[]> {
    const nomina = await fichasNomina(c);
    const celularesNomina = new Set(nomina.map((n) => n.telefono).filter((t): t is string => !!t));

    // La cuenta (y su perfil) de cada celular de la nómina.
    const cuentas = await c.query<{ phone: string; perfil_id: string | null }>(
            `select u.phone, p.id::text as perfil_id
               from auth.users u
               left join public.profiles p on p.id = u.id
              where u.phone = any($1::text[])`,
            [[...celularesNomina]]
        );
    // Las cuentas "trabajador".
    const trabajadores = await c.query<{ perfil_id: string; nombre: string; phone: string | null }>(
            `select p.id::text as perfil_id, coalesce(nullif(btrim(p.nombre), ''), p.correo, 'Sin nombre') as nombre, u.phone
               from public.profiles p
               join public.role r on r.id = p.role_id
               left join auth.users u on u.id = p.id
              where r.name = $1`,
            [ROL_TRABAJADOR]
        );
    const perfilPorCelular = new Map(cuentas.rows.map((f) => [f.phone, f.perfil_id]));

    const rows: { empleado_id: string | null; perfil_id: string | null; nombre: string; tipo_contrato: string | null; telefono: string | null }[] = [
        ...nomina
            .filter((n) => n.activo)
            .map((n) => ({
                empleado_id: n.empleado_id,
                perfil_id: (n.telefono && perfilPorCelular.get(n.telefono)) || null,
                nombre: n.nombre,
                tipo_contrato: n.tipo_contrato,
                telefono: n.telefono
            })),
        // ...y las que no son de nadie en la nómina (ni siquiera de alguien que ya salió).
        ...trabajadores.rows
            .filter((t) => !(t.phone && celularesNomina.has(t.phone)))
            .map((t) => ({ empleado_id: null, perfil_id: t.perfil_id, nombre: t.nombre, tipo_contrato: null, telefono: t.phone }))
    ];

    // Dos fichas de nómina con el mismo celular llevarían a la misma cuenta: se lista una sola vez.
    const vistos = new Set<string>();
    const candidatos: Candidato[] = [];
    for (const fila of rows) {
        if (fila.perfil_id) {
            if (vistos.has(fila.perfil_id)) continue;
            vistos.add(fila.perfil_id);
        }
        candidatos.push({
            empleadoId: fila.empleado_id,
            perfilId: fila.perfil_id,
            nombre: fila.nombre || 'Sin nombre',
            tipoContrato: fila.tipo_contrato,
            telefono: fila.telefono
        });
    }
    return candidatos.sort((a, b) => ALFABETICO.compare(a.nombre, b.nombre));
}

const claveDe = (c: Candidato): string => (c.perfilId ? `p:${c.perfilId}` : `e:${c.empleadoId}`);

/** Eventos (distintos de este) en los que cada persona ya está asignada, del día anterior al siguiente. */
async function compromisosDe(
    c: Conexion,
    perfilIds: string[],
    eventoId: number,
    fecha: string
): Promise<Map<string, Compromiso[]>> {
    const porPerfil = new Map<string, Compromiso[]>();
    if (perfilIds.length === 0) return porPerfil;
    const { rows } = await c.query<{
        perfil_id: string;
        evento_id: string;
        nombre: string;
        fecha: string | null;
        hora_inicio: string | null;
        hora_fin: string | null;
    }>(
        `select s.profile_id::text as perfil_id, e.id::text as evento_id,
                ${NOMBRE_EVENTO_SQL} as nombre,
                coalesce(e.date, q.date)::text as fecha,
                to_char(case when cv.id is null then ${HORA_INICIO_SQL} else cv.hora_inicio end, 'HH24:MI') as hora_inicio,
                to_char(case when cv.id is null then ${HORA_FIN_SQL} else cv.hora_fin end, 'HH24:MI') as hora_fin
           from public.event_staff s
           join public.events e on e.id = s.event_id
           join public.quote q on q.id = e.quote_id
           left join public.convocatorias cv on cv.id = s.convocatoria_id
          where s.profile_id = any($1::uuid[])
            and s.event_id <> $2
            and (s.estado_respuesta is null or s.estado_respuesta = 'CONFIRMADO')
            and q.estado <> 'cancelada'
            and coalesce(e.date, q.date) between $3::date - 1 and $3::date + 1
          order by fecha, hora_inicio`,
        [perfilIds, eventoId, fecha]
    );
    for (const fila of rows) {
        const lista = porPerfil.get(fila.perfil_id) ?? [];
        lista.push({
            eventoId: Number(fila.evento_id),
            nombreEvento: fila.nombre,
            fecha: fila.fecha,
            horaInicio: fila.hora_inicio,
            horaFin: fila.hora_fin
        });
        porPerfil.set(fila.perfil_id, lista);
    }
    return porPerfil;
}

/** Días marcados como no disponibles (unavailability_users) entre los indicados. */
async function diasNoDisponiblesDe(c: Conexion, perfilIds: string[], dias: string[]): Promise<Map<string, string[]>> {
    const porPerfil = new Map<string, string[]>();
    if (perfilIds.length === 0) return porPerfil;
    const { rows } = await c.query<{ perfil_id: string; fecha: string }>(
        `select id_user::text as perfil_id, date::text as fecha
           from public.unavailability_users
          where id_user = any($1::uuid[]) and date = any($2::date[])`,
        [perfilIds, dias]
    );
    for (const fila of rows) porPerfil.set(fila.perfil_id, [...(porPerfil.get(fila.perfil_id) ?? []), fila.fecha]);
    return porPerfil;
}

/** Motivos por persona para un intervalo del evento: choques con otros eventos y días no disponibles. */
async function evaluarPerfiles(
    c: Conexion,
    eventoId: number,
    fecha: string,
    intervalo: Intervalo,
    perfilIds: string[]
): Promise<Map<string, MotivoPersona[]>> {
    // Una tras otra: dentro de una transacción comparten la misma conexión.
    const compromisos = await compromisosDe(c, perfilIds, eventoId, fecha);
    const noDisponibles = await diasNoDisponiblesDe(c, perfilIds, diasQueOcupa(intervalo));
    const motivos = new Map<string, MotivoPersona[]>();
    for (const id of perfilIds) {
        motivos.set(id, motivosDePersona({ fecha, intervalo }, compromisos.get(id) ?? [], noDisponibles.get(id) ?? []));
    }
    return motivos;
}

/**
 * Horario de cada actividad. Con horarios propios, los de sus columnas (una actividad sin ellos queda
 * sin asignar); sin ninguno, el horario del evento es el mismo para las tres (si tiene hora de fin).
 */
function horariosDe(fila: FilaEvento): HorariosDto {
    const propio = (etapa: Etapa): HorarioActividadDto | null => {
        const inicio = fila[`${etapa}_inicio`];
        const fin = fila[`${etapa}_fin`];
        return inicio && fin ? { inicio, fin } : null;
    };
    if (fila.con_horarios) return { carga: propio('carga'), organizacion: propio('organizacion'), desmonte: propio('desmonte') };
    const compartido = esHora(fila.hora_inicio) && esHora(fila.hora_fin) && fila.hora_inicio !== fila.hora_fin
        ? { inicio: fila.hora_inicio, fin: fila.hora_fin }
        : null;
    return { carga: compartido && { ...compartido }, organizacion: compartido && { ...compartido }, desmonte: compartido && { ...compartido } };
}

function aEventoDto(fila: FilaEvento): EventoDto {
    const motivo = motivoDelEvento({
        confirmado: fila.confirmado,
        cancelado: fila.cancelado,
        fecha: fila.fecha,
        horaInicio: fila.hora_inicio,
        horaFin: fila.hora_fin,
        ahora: Number(fila.ahora)
    });
    return {
        id: Number(fila.id),
        nombre: fila.nombre,
        fecha: fila.fecha,
        horaInicio: fila.hora_inicio,
        horaFin: fila.hora_fin,
        horarios: horariosDe(fila),
        lugar: fila.lugar,
        confirmado: fila.confirmado,
        asignable: motivo === null,
        motivo,
        asignacionCierraEnMs: msHastaElCierre(cierreDeAsignacion(fila.fecha, fila.hora_inicio, fila.hora_fin), Number(fila.ahora))
    };
}

async function eventoExistente(c: Conexion, eventoId: number, bloquear = false): Promise<FilaEvento> {
    const fila = await leerEvento(c, eventoId, bloquear);
    if (!fila) throw falla(404, 'EVENTO_NO_ENCONTRADO', 'No existe un evento con ese identificador.');
    return fila;
}

function leerHoraFin(valor: unknown, campo = 'La hora de finalización'): string {
    if (!esHora(valor)) throw falla(400, 'HORA_FIN_INVALIDA', `${campo} debe tener el formato HH:MM (por ejemplo 23:30).`);
    return valor;
}

function intervaloDelEvento(fila: FilaEvento, horaFin: string): Intervalo {
    const intervalo = intervaloDe(fila.fecha, fila.hora_inicio, horaFin);
    if (!intervalo) {
        throw falla(400, 'HORA_FIN_INVALIDA', 'La hora de finalización no puede ser igual a la hora de inicio.');
    }
    return intervalo;
}

// ---------------------------------------------------------------------------------------------
// Consultar (GET)
// ---------------------------------------------------------------------------------------------

/**
 * Evento, personal asignado (con sus etapas) y, si el evento admite asignaciones, todo el personal
 * con su disponibilidad. La disponibilidad se calcula con `horaFinPropuesta` (lo que la administradora
 * está escribiendo) o, si no viene, con la hora de finalización guardada; sin ninguna no se puede
 * comprobar. Con `soloAsignados` devuelve solo el evento y su personal, sin calcular disponibilidad:
 * es lo que usa el detalle del evento para mostrar el personal por etapa.
 */
export async function consultarPersonal(
    db: Conexion,
    eventoId: number,
    horaFinPropuesta?: unknown,
    opciones: { soloAsignados?: boolean } = {}
): Promise<ConsultaPersonalDto> {
    const fila = await eventoExistente(db, eventoId);
    const evento = aEventoDto(fila);
    const propuesta =
        horaFinPropuesta === undefined || horaFinPropuesta === '' ? null : leerHoraFin(horaFinPropuesta);
    const horaFin = propuesta ?? fila.hora_fin;
    const intervalo = evento.asignable && horaFin && !opciones.soloAsignados ? intervaloDelEvento(fila, horaFin) : null;

    const filas = await filasDelEvento(db, eventoId);
    const asignadas = filas.filter((f) => cuentaComoAsignado(f.estado_respuesta));
    const manuales = asignadas.filter((f) => !f.de_whatsapp).map((f) => f.perfil_id);
    const motivosAsignados =
        intervalo && fila.fecha ? await evaluarPerfiles(db, eventoId, fila.fecha, intervalo, manuales) : new Map<string, MotivoPersona[]>();

    const asignados: AsignadoDto[] = asignadas
        .map((f) => ({
            perfilId: f.perfil_id,
            nombre: f.nombre,
            origen: f.de_whatsapp ? ('whatsapp' as const) : ('manual' as const),
            horaInicio: f.de_whatsapp ? f.conv_inicio : fila.hora_inicio,
            horaFin: f.de_whatsapp ? f.conv_fin : horaFin,
            puedeQuitarse: evento.asignable && !f.de_whatsapp,
            etapas: ordenarEtapas(f.etapas),
            tipoContrato: f.tipo_contrato,
            motivos: motivosAsignados.get(f.perfil_id) ?? []
        }))
        .sort((a, b) => ALFABETICO.compare(a.nombre, b.nombre));

    const respuesta: ConsultaPersonalDto = {
        evento,
        horaFinEvaluada: horaFin,
        terminaAlDiaSiguiente: intervalo ? terminaAlDiaSiguiente(intervalo) : false,
        asignados,
        personal: []
    };
    if (!evento.asignable || opciones.soloAsignados) return respuesta;

    const candidatos = await listarCandidatos(db);
    const enEvento = new Map(filas.map((f) => [f.perfil_id, f]));
    const conCuenta = candidatos.map((c) => c.perfilId).filter((id): id is string => id !== null && !enEvento.has(id));
    const motivos =
        intervalo && fila.fecha ? await evaluarPerfiles(db, eventoId, fila.fecha, intervalo, conCuenta) : new Map<string, MotivoPersona[]>();

    respuesta.personal = candidatos.map((c): PersonaDto => {
        const base = {
            clave: claveDe(c),
            perfilId: c.perfilId,
            empleadoId: c.empleadoId,
            nombre: c.nombre,
            detalle: (c.tipoContrato && DETALLE_CONTRATO[c.tipoContrato]) || 'Personal de eventos',
            tipoContrato: c.tipoContrato,
            etapas: null
        };
        const propia = c.perfilId ? enEvento.get(c.perfilId) : undefined;
        if (propia) {
            if (cuentaComoAsignado(propia.estado_respuesta)) {
                // Ya está en el evento: se puede elegir para sumarle otra etapa.
                return { ...base, estado: 'ASIGNADO', seleccionable: true, etapas: ordenarEtapas(propia.etapas), motivos: [] };
            }
            return propia.estado_respuesta === 'PENDIENTE'
                ? { ...base, estado: 'CONVOCADO', seleccionable: false, motivos: [{ codigo: 'YA_CONVOCADO', mensaje: 'Fue convocado por WhatsApp a este evento y aún no responde.' }] }
                : { ...base, estado: 'RECHAZO_WHATSAPP', seleccionable: false, motivos: [{ codigo: 'RECHAZO_WHATSAPP', mensaje: 'Rechazó la convocatoria de este evento por WhatsApp.' }] };
        }
        if (!c.perfilId && !normalizarCelular(c.telefono)) {
            return {
                ...base,
                estado: 'SIN_CELULAR',
                seleccionable: false,
                motivos: [{ codigo: 'SIN_CELULAR', mensaje: 'Registra un celular válido en su ficha de la nómina para poder asignarlo.' }]
            };
        }
        if (!intervalo) {
            return {
                ...base,
                estado: 'SIN_COMPROBAR',
                seleccionable: false,
                motivos: [{ codigo: 'SIN_HORA_FIN', mensaje: 'Indica la hora de finalización del evento para comprobar su disponibilidad.' }]
            };
        }
        const suyos: MotivoPersona[] = c.perfilId ? motivos.get(c.perfilId) ?? [] : [];
        return suyos.length > 0
            ? { ...base, estado: 'NO_DISPONIBLE', seleccionable: false, motivos: suyos }
            : { ...base, estado: 'DISPONIBLE', seleccionable: true, motivos: [] };
    });
    return respuesta;
}

// ---------------------------------------------------------------------------------------------
// Asignar (POST)
// ---------------------------------------------------------------------------------------------

export interface SolicitudAsignar {
    horaFin: string;
    /** Etapa a la que se asigna la selección; obligatoria si hay personas. */
    etapa: Etapa | null;
    claves: string[];
}

function leerEtapa(valor: unknown): Etapa | null {
    if (valor === undefined || valor === null || valor === '') return null;
    if (!esEtapa(valor)) throw falla(400, 'ETAPA_INVALIDA', 'La etapa debe ser Carga, Organización o Desmonte.');
    return valor;
}

export function validarSolicitudAsignar(cuerpo: unknown): SolicitudAsignar {
    if (typeof cuerpo !== 'object' || cuerpo === null || Array.isArray(cuerpo)) {
        throw falla(400, 'SOLICITUD_INVALIDA', 'El cuerpo de la solicitud debe ser un objeto JSON.');
    }
    const datos = cuerpo as Record<string, unknown>;
    const horaFin = leerHoraFin(datos.horaFin);
    const personal = datos.personal ?? [];
    if (!Array.isArray(personal)) throw falla(400, 'SOLICITUD_INVALIDA', '"personal" debe ser una lista.');
    const claves = [...new Set(personal)];
    for (const clave of claves) {
        if (typeof clave !== 'string' || !/^[pe]:/.test(clave) || !UUID.test(clave.slice(2))) {
            throw falla(400, 'PERSONA_INVALIDA', 'La selección de personal no es válida. Actualiza la ventana e intenta de nuevo.');
        }
    }
    if (claves.length > MAX_PERSONAS) {
        throw falla(400, 'DEMASIADAS_PERSONAS', `No se pueden asignar más de ${MAX_PERSONAS} personas a la vez.`);
    }
    const etapa = leerEtapa(datos.etapa);
    if (claves.length > 0 && etapa === null) {
        throw falla(400, 'ETAPA_INVALIDA', 'Elige la etapa a la que vas a asignar: Carga, Organización o Desmonte.');
    }
    return { horaFin, etapa, claves: claves as string[] };
}

interface Problema {
    clave: string;
    nombre: string;
    codigo: string;
    mensaje: string;
}

interface Evaluacion {
    evento: FilaEvento;
    /** Personas que aún no están en el evento; las que no tienen cuenta todavía llevan perfilId null. */
    nuevos: Candidato[];
    /** Personas ya asignadas a las que se les suma la etapa, con su lista de etapas resultante. */
    existentes: { perfilId: string; etapas: Etapa[] }[];
    horaFinCambia: boolean;
    problemas: Problema[];
}

/**
 * Aplica todas las reglas a una solicitud. Con `bloquear` (dentro de la transacción) bloquea el
 * evento y los perfiles para que otra asignación simultánea no use datos viejos.
 */
async function evaluarSolicitud(c: Conexion, eventoId: number, solicitud: SolicitudAsignar, bloquear: boolean): Promise<Evaluacion> {
    const fila = await eventoExistente(c, eventoId, bloquear);
    const evento = aEventoDto(fila);
    if (evento.motivo) throw falla(409, evento.motivo.codigo, evento.motivo.mensaje);
    // Con horarios por actividad la hora de fin sale de ellos (guardarHorarios) y la de la solicitud no cuenta.
    const horaFin = fila.con_horarios ? (fila.hora_fin as string) : solicitud.horaFin;
    const intervalo = intervaloDelEvento(fila, horaFin);
    const fecha = fila.fecha as string; // motivoDelEvento ya descartó un evento sin fecha
    const horaFinCambia = fila.hora_fin !== horaFin;
    if (solicitud.claves.length === 0 && !horaFinCambia) {
        throw falla(400, 'SIN_SELECCION', 'Selecciona al menos una persona para asignar.');
    }

    const candidatos = await listarCandidatos(c);
    const porClave = new Map<string, Candidato>();
    for (const cand of candidatos) {
        porClave.set(claveDe(cand), cand);
        if (cand.empleadoId) porClave.set(`e:${cand.empleadoId}`, cand); // clave vieja de antes de crear su cuenta
    }

    const problemas: Problema[] = [];
    const seleccion: Candidato[] = [];
    const yaElegidos = new Set<Candidato>();
    for (const clave of solicitud.claves) {
        const cand = porClave.get(clave);
        if (!cand) {
            problemas.push({ clave, nombre: 'Persona', codigo: 'NO_ENCONTRADO', mensaje: 'Ya no está en la nómina activa ni es personal de eventos.' });
        } else if (!yaElegidos.has(cand)) {
            yaElegidos.add(cand);
            seleccion.push(cand);
        }
    }

    const perfiles = seleccion.map((s) => s.perfilId).filter((id): id is string => id !== null);
    const filas = await filasDelEvento(c, eventoId);
    const manuales = filas.filter((f) => !f.de_whatsapp && cuentaComoAsignado(f.estado_respuesta));
    if (bloquear) {
        const aBloquear = [...new Set([...perfiles, ...(horaFinCambia ? manuales.map((f) => f.perfil_id) : [])])];
        if (aBloquear.length > 0) {
            await c.query('select id from public.profiles where id = any($1::uuid[]) order by id for update', [aBloquear]);
        }
    }

    const enEvento = new Map(filas.map((f) => [f.perfil_id, f]));
    const libres: string[] = [];
    const nuevos: Candidato[] = [];
    const existentes: { perfilId: string; etapas: Etapa[] }[] = [];
    for (const s of seleccion) {
        const propia = s.perfilId ? enEvento.get(s.perfilId) : undefined;
        if (propia && cuentaComoAsignado(propia.estado_respuesta)) {
            // Ya está en el evento: solo se le suma la etapa (su horario no cambia, es el del evento).
            const etapa = solicitud.etapa as Etapa; // validarSolicitudAsignar la exige si hay personas
            const actuales = ordenarEtapas(propia.etapas) ?? [];
            if (actuales.includes(etapa)) {
                problemas.push({ clave: claveDe(s), nombre: s.nombre, codigo: 'YA_EN_ETAPA', mensaje: `Ya está en ${ETIQUETA_ETAPA[etapa]}.` });
            } else {
                existentes.push({ perfilId: propia.perfil_id, etapas: ordenarEtapas([...actuales, etapa]) as Etapa[] });
            }
        } else if (propia?.estado_respuesta === 'PENDIENTE') {
            problemas.push({ clave: claveDe(s), nombre: s.nombre, codigo: 'YA_CONVOCADO', mensaje: 'Fue convocado por WhatsApp a este evento y aún no responde.' });
        } else if (propia) {
            problemas.push({ clave: claveDe(s), nombre: s.nombre, codigo: 'RECHAZO_WHATSAPP', mensaje: 'Rechazó la convocatoria de este evento por WhatsApp.' });
        } else if (!s.perfilId && !normalizarCelular(s.telefono)) {
            problemas.push({ clave: claveDe(s), nombre: s.nombre, codigo: 'SIN_CELULAR', mensaje: 'No tiene un celular válido en su ficha de la nómina.' });
        } else {
            nuevos.push(s);
            if (s.perfilId) libres.push(s.perfilId);
        }
    }

    // Si cambia la hora de finalización, el personal ya asignado a mano también debe seguir sin choques.
    const aRevisar = [...libres, ...(horaFinCambia ? manuales.map((f) => f.perfil_id) : [])];
    const motivos = await evaluarPerfiles(c, eventoId, fecha, intervalo, [...new Set(aRevisar)]);
    for (const s of seleccion) {
        const suyos = s.perfilId && libres.includes(s.perfilId) ? motivos.get(s.perfilId) ?? [] : [];
        if (suyos.length > 0) problemas.push({ clave: claveDe(s), nombre: s.nombre, codigo: suyos[0].codigo, mensaje: suyos.map((m) => m.mensaje).join(' ') });
    }
    if (horaFinCambia) {
        for (const f of manuales) {
            const suyos = motivos.get(f.perfil_id) ?? [];
            if (suyos.length > 0) {
                problemas.push({
                    clave: `p:${f.perfil_id}`,
                    nombre: f.nombre,
                    codigo: 'CAMBIO_HORARIO',
                    mensaje: `Con la nueva hora de finalización tendría un choque: ${suyos.map((m) => m.mensaje).join(' ')}`
                });
            }
        }
    }
    return { evento: fila, nuevos, existentes, horaFinCambia, problemas };
}

function errorDeProblemas(problemas: Problema[]): ErrorAsignacion {
    const resumen = problemas
        .slice(0, 5)
        .map((p) => `${p.nombre}: ${p.mensaje}`)
        .join(' ');
    const resto = problemas.length > 5 ? ` Y ${problemas.length - 5} más.` : '';
    return falla(409, 'PERSONAL_NO_DISPONIBLE', `No se guardó ninguna asignación. ${resumen}${resto}`, problemas);
}

interface CuentaPorCelular {
    usuario_id: string;
    perfil_id: string | null;
}

async function cuentaPorCelular(db: Conexion, telefono: string): Promise<CuentaPorCelular | null> {
    const { rows } = await db.query<CuentaPorCelular>(
        `select u.id::text as usuario_id, p.id::text as perfil_id
           from auth.users u left join public.profiles p on p.id = u.id
          where u.phone = $1`,
        [telefono]
    );
    return rows[0] ?? null;
}

/**
 * Perfil con el que se asigna a una persona de la nómina que aún no tiene cuenta: el de su celular si
 * ya existe (otra pestaña pudo crearlo) o uno nuevo con el rol "trabajador". Si el perfil no se puede
 * guardar, se borra el usuario recién creado para no dejar un usuario sin perfil.
 */
async function asegurarCuenta(db: Conexion, cuentas: CuentasDePersonal, persona: Candidato): Promise<string> {
    const telefono = normalizarCelular(persona.telefono) as string; // evaluarSolicitud ya lo exigió
    const existente = await cuentaPorCelular(db, telefono);
    if (existente?.perfil_id) return existente.perfil_id;

    const rol = await db.query<{ id: string }>('select id::text as id from public.role where name = $1 order by id limit 1', [ROL_TRABAJADOR]);
    if (!rol.rows[0]) {
        throw falla(503, 'FALTA_MIGRACION', 'Falta el rol "trabajador": aplica supabase/migrations/0011_asignacion_personal.sql en la base de datos.');
    }

    let usuarioId = existente?.usuario_id ?? null;
    let creadoAqui = false;
    if (!usuarioId) {
        let resultado: { id: string } | { yaExiste: true };
        try {
            resultado = await cuentas.crearUsuario({ telefono, nombre: persona.nombre, empleadoId: persona.empleadoId as string });
        } catch (error) {
            throw falla(502, 'CUENTA_NO_CREADA', `No se pudo crear la cuenta de ${persona.nombre}: ${(error as Error).message}. No se guardó ninguna asignación.`);
        }
        if ('yaExiste' in resultado) {
            const otra = await cuentaPorCelular(db, telefono);
            if (otra?.perfil_id) return otra.perfil_id;
            if (!otra) throw falla(409, 'CUENTA_EN_CREACION', `La cuenta de ${persona.nombre} se está creando en este momento. Intenta de nuevo.`);
            usuarioId = otra.usuario_id;
        } else {
            usuarioId = resultado.id;
            creadoAqui = true;
        }
    }

    try {
        await db.query(
            'insert into public.profiles (id, role_id, nombre) values ($1, $2, $3) on conflict (id) do nothing',
            [usuarioId, Number(rol.rows[0].id), persona.nombre]
        );
    } catch (error) {
        if (creadoAqui) await cuentas.eliminarUsuario(usuarioId).catch(() => undefined);
        throw error;
    }
    return usuarioId;
}

export interface ResultadoAsignacion extends ConsultaPersonalDto {
    mensaje: string;
    asignadosAhora: number;
    cuentasCreadas: number;
}

/**
 * Asigna personal a un evento confirmado, todo o nada: si alguien no se puede asignar (ya está en
 * el evento, choca con otro evento, marcó el día como no disponible...) no se guarda nada y se
 * explica el motivo de cada uno. También guarda la hora de finalización del evento.
 *
 * 1) Se validan las reglas sin escribir nada.
 * 2) Se crean las cuentas que falten (Supabase Auth no participa de la transacción de la base).
 * 3) En una transacción, con el evento y los perfiles bloqueados, se vuelven a validar las reglas y
 *    se guardan la hora de finalización y las filas de event_staff.
 */
export async function asignarPersonal(
    db: BaseDeDatos,
    cuentas: CuentasDePersonal,
    eventoId: number,
    cuerpo: unknown
): Promise<ResultadoAsignacion> {
    const solicitud = validarSolicitudAsignar(cuerpo);

    const previa = await evaluarSolicitud(db, eventoId, solicitud, false);
    if (previa.problemas.length > 0) throw errorDeProblemas(previa.problemas);

    let cuentasCreadas = 0;
    const claves: string[] = previa.existentes.map((x) => `p:${x.perfilId}`);
    for (const persona of previa.nuevos) {
        if (persona.perfilId) {
            claves.push(`p:${persona.perfilId}`);
        } else {
            claves.push(`p:${await asegurarCuenta(db, cuentas, persona)}`);
            cuentasCreadas += 1;
        }
    }

    const asignadosAhora = await db.transaccion(async (c) => {
        const final = await evaluarSolicitud(c, eventoId, { ...solicitud, claves }, true);
        if (final.problemas.length > 0) throw errorDeProblemas(final.problemas);
        if (final.horaFinCambia) {
            await c.query('update public.events set hora_fin = $2, updated_at = now() where id = $1', [eventoId, solicitud.horaFin]);
        }
        const perfiles = final.nuevos.map((s) => s.perfilId as string);
        if (perfiles.length > 0) {
            await c.query(
                `insert into public.event_staff (event_id, profile_id, etapas)
                 select $1::bigint, perfil, $3::text[] from unnest($2::uuid[]) as perfil`,
                [eventoId, perfiles, [solicitud.etapa]]
            );
        }
        for (const x of final.existentes) {
            await c.query('update public.event_staff set etapas = $3::text[] where event_id = $1 and profile_id = $2', [
                eventoId,
                x.perfilId,
                x.etapas
            ]);
        }
        return perfiles.length + final.existentes.length;
    });

    const resultado = await consultarPersonal(db, eventoId);
    const destino = solicitud.etapa ? ETIQUETA_ETAPA[solicitud.etapa] : '';
    const mensaje =
        asignadosAhora === 0
            ? 'Se guardó la hora de finalización del evento.'
            : `Se ${asignadosAhora === 1 ? 'asignó 1 persona' : `asignaron ${asignadosAhora} personas`} a ${destino}.`;
    return { ...resultado, mensaje, asignadosAhora, cuentasCreadas };
}

// ---------------------------------------------------------------------------------------------
// Quitar (DELETE)
// ---------------------------------------------------------------------------------------------

/**
 * Quita a una persona del evento o, si se indica `etapa`, solo de esa etapa. Si era su única etapa,
 * sale del evento. Las confirmaciones por WhatsApp no se borran desde aquí: a esas personas solo se
 * les puede quitar la etapa (quedan "sin etapa", pero siguen asignadas).
 */
export async function quitarAsignacion(
    db: BaseDeDatos,
    eventoId: number,
    perfilId: string,
    etapaIndicada?: unknown
): Promise<ConsultaPersonalDto & { mensaje: string }> {
    if (!UUID.test(perfilId)) throw falla(400, 'PERSONA_INVALIDA', 'La persona indicada no es válida.');
    const etapa = leerEtapa(etapaIndicada);

    const mensaje = await db.transaccion(async (c) => {
        const evento = aEventoDto(await eventoExistente(c, eventoId, true));
        if (evento.motivo) throw falla(409, evento.motivo.codigo, evento.motivo.mensaje);
        const { rows } = await c.query<{ nombre: string; de_whatsapp: boolean; estado_respuesta: string | null; etapas: string[] | null }>(
            `select coalesce(nullif(btrim(p.nombre), ''), p.correo, 'Sin nombre') as nombre,
                    (s.convocatoria_id is not null) as de_whatsapp, s.estado_respuesta, s.etapas
               from public.event_staff s join public.profiles p on p.id = s.profile_id
              where s.event_id = $1 and s.profile_id = $2
              for update of s`,
            [eventoId, perfilId]
        );
        const fila = rows[0];
        if (!fila || !cuentaComoAsignado(fila.estado_respuesta)) {
            throw falla(404, 'NO_ASIGNADO', 'Esa persona no está asignada a este evento.');
        }

        const actuales = ordenarEtapas(fila.etapas) ?? [];
        if (etapa) {
            if (!actuales.includes(etapa)) {
                throw falla(404, 'NO_EN_ETAPA', `${fila.nombre} no está en ${ETIQUETA_ETAPA[etapa]}.`);
            }
            const quedan = ordenarEtapas(actuales.filter((e) => e !== etapa));
            // Le quedan otras etapas, o confirmó por WhatsApp (sigue asignada, sin etapa)
            if (quedan || fila.de_whatsapp) {
                await c.query('update public.event_staff set etapas = $3::text[] where event_id = $1 and profile_id = $2', [eventoId, perfilId, quedan]);
                return `Se quitó a ${fila.nombre} de ${ETIQUETA_ETAPA[etapa]}.`;
            }
        } else if (fila.de_whatsapp) {
            throw falla(409, 'ORIGEN_WHATSAPP', 'Esta persona confirmó por WhatsApp; su respuesta no se quita desde aquí.');
        }
        await c.query('delete from public.event_staff where event_id = $1 and profile_id = $2', [eventoId, perfilId]);
        return `Se quitó a ${fila.nombre} del evento.`;
    });

    return { ...(await consultarPersonal(db, eventoId)), mensaje };
}

// ---------------------------------------------------------------------------------------------
// Horario de cada actividad (PUT)
// ---------------------------------------------------------------------------------------------

export type SolicitudHorarios = HorariosDto;

const MINUTOS_EN_UN_DIA = 24 * 60;

/** Lo que llega: { horarios: { carga: { inicio: "08:00", fin: "14:00" } | null, organizacion: ..., desmonte: ... } }. */
export function validarSolicitudHorarios(cuerpo: unknown): SolicitudHorarios {
    const esObjeto = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
    if (!esObjeto(cuerpo) || !esObjeto(cuerpo.horarios)) {
        throw falla(400, 'SOLICITUD_INVALIDA', 'El cuerpo de la solicitud debe traer "horarios" con Carga, Organización y Desmonte.');
    }
    const horarios = {} as SolicitudHorarios;
    for (const etapa of ETAPAS) {
        const valor = cuerpo.horarios[etapa];
        if (valor === undefined) throw falla(400, 'SOLICITUD_INVALIDA', `Falta el horario de ${ETIQUETA_ETAPA[etapa]} (puede ser null si no se asigna).`);
        if (valor === null) {
            horarios[etapa] = null;
            continue;
        }
        if (!esObjeto(valor) || !esHora(valor.inicio) || !esHora(valor.fin)) {
            throw falla(400, 'HORARIO_INVALIDO', `Las horas de ${ETIQUETA_ETAPA[etapa]} deben tener el formato HH:MM (por ejemplo 08:30).`);
        }
        if (valor.inicio === valor.fin) {
            throw falla(400, 'HORARIO_INVALIDO', `La hora de finalización de ${ETIQUETA_ETAPA[etapa]} debe ser distinta de la de inicio.`);
        }
        horarios[etapa] = { inicio: valor.inicio, fin: valor.fin };
    }
    if (ETAPAS.every((e) => horarios[e] === null)) {
        throw falla(400, 'SIN_HORARIOS', 'Asigna el horario de al menos una actividad.');
    }
    return horarios;
}

const aMinutosDelDia = (hora: string): number => {
    const [h, m] = hora.split(':').map(Number);
    return h * 60 + m;
};

const aHoraTexto = (minutos: number): string => {
    const m = ((minutos % MINUTOS_EN_UN_DIA) + MINUTOS_EN_UN_DIA) % MINUTOS_EN_UN_DIA;
    return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

/** Una actividad en minutos desde las 00:00 del día del evento; el fin pasa de 1440 si termina al día siguiente. */
function enMinutos(h: HorarioActividadDto): { desde: number; hasta: number } {
    const desde = aMinutosDelDia(h.inicio);
    return { desde, hasta: desde + ((aMinutosDelDia(h.fin) - desde + MINUTOS_EN_UN_DIA) % MINUTOS_EN_UN_DIA) };
}

/**
 * Guarda el horario de cada actividad del evento (las seis columnas de events). Todas las actividades
 * empiezan el día del evento y terminan ese día o el siguiente; entre la primera hora de inicio y la
 * última de finalización no pueden pasar 24 horas. Como el horario del evento pasa a ser ese tramo,
 * el personal ya asignado a mano debe seguir sin choques con otros eventos o con días no disponibles:
 * si no, no se guarda nada y se explica el motivo de cada uno. events.hora_fin queda con la hora en
 * que termina la última actividad, para lo que todavía lo lea.
 */
export async function guardarHorarios(
    db: BaseDeDatos,
    eventoId: number,
    cuerpo: unknown
): Promise<ConsultaPersonalDto & { mensaje: string }> {
    const horarios = validarSolicitudHorarios(cuerpo);
    const tramos = ETAPAS.map((e) => horarios[e]).filter((h): h is HorarioActividadDto => h !== null).map(enMinutos);
    const desde = Math.min(...tramos.map((t) => t.desde));
    const hasta = Math.max(...tramos.map((t) => t.hasta));
    if (hasta - desde >= MINUTOS_EN_UN_DIA) {
        throw falla(
            409,
            'HORARIO_MUY_LARGO',
            'Entre la primera hora de inicio y la última de finalización de las actividades no pueden pasar 24 horas o más.'
        );
    }
    const horaInicioNueva = aHoraTexto(desde);
    const horaFinNueva = aHoraTexto(hasta);

    await db.transaccion(async (c) => {
        const fila = await eventoExistente(c, eventoId, true);
        const evento = aEventoDto(fila);
        if (evento.motivo) throw falla(409, evento.motivo.codigo, evento.motivo.mensaje);
        const fecha = fila.fecha as string; // motivoDelEvento ya descartó un evento sin fecha

        // El tramo cambia: el personal asignado a mano también debe seguir sin choques con él.
        const actual = intervaloDe(fila.fecha, fila.hora_inicio, fila.hora_fin);
        const nuevo = intervaloDe(fecha, horaInicioNueva, horaFinNueva);
        const cambia = !actual || !nuevo || actual.desde !== nuevo.desde || actual.hasta !== nuevo.hasta;
        if (cambia && nuevo) {
            const manuales = (await filasDelEvento(c, eventoId)).filter((f) => !f.de_whatsapp && cuentaComoAsignado(f.estado_respuesta));
            if (manuales.length > 0) {
                const ids = manuales.map((f) => f.perfil_id);
                await c.query('select id from public.profiles where id = any($1::uuid[]) order by id for update', [ids]);
                const motivos = await evaluarPerfiles(c, eventoId, fecha, nuevo, ids);
                const problemas: Problema[] = manuales
                    .filter((f) => (motivos.get(f.perfil_id) ?? []).length > 0)
                    .map((f) => ({
                        clave: `p:${f.perfil_id}`,
                        nombre: f.nombre,
                        codigo: 'CAMBIO_HORARIO',
                        mensaje: `Con el nuevo horario tendría un choque: ${(motivos.get(f.perfil_id) ?? []).map((m) => m.mensaje).join(' ')}`
                    }));
                if (problemas.length > 0) throw errorDeProblemas(problemas);
            }
        }

        // Minutos desde las 00:00 del día del evento; la base los suma a la fecha y los pasa a hora de Colombia.
        const tramo = (e: Etapa): [number | null, number | null] => {
            const h = horarios[e];
            if (!h) return [null, null];
            const t = enMinutos(h);
            return [t.desde, t.hasta];
        };
        const [cargaDesde, cargaHasta] = tramo('carga');
        const [organizacionDesde, organizacionHasta] = tramo('organizacion');
        const [desmonteDesde, desmonteHasta] = tramo('desmonte');
        await c.query(
            `update public.events
                set carga_inicio        = ($2::date::timestamp + $3::int * interval '1 minute') at time zone 'America/Bogota',
                    carga_fin           = ($2::date::timestamp + $4::int * interval '1 minute') at time zone 'America/Bogota',
                    organizacion_inicio = ($2::date::timestamp + $5::int * interval '1 minute') at time zone 'America/Bogota',
                    organizacion_fin    = ($2::date::timestamp + $6::int * interval '1 minute') at time zone 'America/Bogota',
                    desmonte_inicio     = ($2::date::timestamp + $7::int * interval '1 minute') at time zone 'America/Bogota',
                    desmonte_fin        = ($2::date::timestamp + $8::int * interval '1 minute') at time zone 'America/Bogota',
                    hora_fin            = $9::time,
                    updated_at          = now()
              where id = $1`,
            [eventoId, fecha, cargaDesde, cargaHasta, organizacionDesde, organizacionHasta, desmonteDesde, desmonteHasta, horaFinNueva]
        );
    });

    return { ...(await consultarPersonal(db, eventoId)), mensaje: 'Se guardaron los horarios del evento.' };
}
