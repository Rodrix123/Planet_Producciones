// Tipos y ayudas compartidas por el bloque "Personal" del detalle del evento (personal-evento.ts)
// y el panel "Asignar personal" (asignacion-personal.ts). Reflejan lo que responde
// GET /api/eventos/:id/personal (apps/server/src/asignaciones/servicio.ts).

/** Etapas fijas del evento, en su orden. Una persona puede estar en varias. */
export const ETAPAS = ['carga', 'organizacion', 'desmonte'] as const;
export type Etapa = (typeof ETAPAS)[number];

export const ETAPA_INFO: Record<Etapa, { nombre: string; icono: string }> = {
    carga: { nombre: 'Carga', icono: 'fa-dolly' },
    organizacion: { nombre: 'Organización', icono: 'fa-people-group' },
    desmonte: { nombre: 'Desmonte', icono: 'fa-screwdriver-wrench' }
};

export type EstadoPersona =
    | 'DISPONIBLE'
    | 'ASIGNADO'
    | 'CONVOCADO'
    | 'RECHAZO_WHATSAPP'
    | 'NO_DISPONIBLE'
    | 'SIN_CELULAR'
    | 'SIN_COMPROBAR';

export interface Motivo {
    codigo: string;
    mensaje: string;
}

/** Horario de una actividad en horas HH:MM; si el fin es menor que el inicio, termina al día siguiente. */
export interface HorarioActividadDto {
    inicio: string;
    fin: string;
}

/** Horario de cada actividad (events.carga_inicio...); null = sin asignar. */
export type HorariosDto = Record<Etapa, HorarioActividadDto | null>;

export interface EventoDto {
    id: number;
    nombre: string;
    fecha: string | null;
    /** Primera hora de inicio de las actividades (o la hora del evento, si ninguna tiene horario propio). */
    horaInicio: string | null;
    /** Última hora de finalización de las actividades (o la hora de fin guardada del evento). */
    horaFin: string | null;
    horarios: HorariosDto;
    lugar: string | null;
    confirmado: boolean;
    asignable: boolean;
    motivo: Motivo | null;
    /**
     * Milisegundos que faltan, según el reloj del servidor, para que se cierre la asignación de
     * personal (cuando termina el evento). 0 si ya se cerró; null si no tiene fecha.
     */
    asignacionCierraEnMs: number | null;
}

export interface AsignadoDto {
    perfilId: string;
    nombre: string;
    origen: 'manual' | 'whatsapp';
    horaInicio: string | null;
    horaFin: string | null;
    puedeQuitarse: boolean;
    /** null = asignado sin etapa (antes de existir las etapas, o confirmado por WhatsApp). */
    etapas: Etapa[] | null;
    /** Tipo de contrato de su ficha de la nómina; null si su cuenta no está en la nómina. */
    tipoContrato: TipoContrato | null;
    motivos: Motivo[];
}

/** Tipos de contrato reales de la nómina (empleados.tipo_contrato), en el orden del filtro. */
export const TIPOS_CONTRATO = [
    { valor: 'con_contrato', nombre: 'Con contrato' },
    { valor: 'freelance_fijo', nombre: 'Freelance fijo' },
    { valor: 'freelance_no_fijo', nombre: 'Freelance no fijo' }
] as const;
export type TipoContrato = (typeof TIPOS_CONTRATO)[number]['valor'];

/** Cómo se muestra cada modalidad: verde con contrato, azul freelance fijo, morado freelance no fijo. */
export const CONTRATO_INFO: Record<TipoContrato | 'sin', { nombre: string; icono: string; clase: string }> = {
    con_contrato: { nombre: 'Con contrato', icono: 'fa-file-contract', clase: 'contrato-con' },
    freelance_fijo: { nombre: 'Freelance fijo', icono: 'fa-user', clase: 'contrato-fijo' },
    freelance_no_fijo: { nombre: 'Freelance no fijo', icono: 'fa-users', clase: 'contrato-no-fijo' },
    sin: { nombre: 'Sin contrato registrado', icono: 'fa-circle-question', clase: 'contrato-sin' }
};

/** Clave de CONTRATO_INFO para un tipo (lo que no sea un tipo conocido cuenta como "sin"). */
export function claveContrato(tipo: string | null | undefined): TipoContrato | 'sin' {
    return TIPOS_CONTRATO.some((t) => t.valor === tipo) ? (tipo as TipoContrato) : 'sin';
}

export interface PersonaDto {
    clave: string;
    nombre: string;
    detalle: string;
    /** Código de empleados.tipo_contrato; null para cuentas "trabajador" fuera de la nómina. */
    tipoContrato: TipoContrato | null;
    estado: EstadoPersona;
    seleccionable: boolean;
    /** Etapas en las que ya está en este evento (si está ASIGNADO). */
    etapas: Etapa[] | null;
    motivos: Motivo[];
}

export interface ConsultaPersonal {
    evento: EventoDto;
    horaFinEvaluada: string | null;
    terminaAlDiaSiguiente: boolean;
    asignados: AsignadoDto[];
    personal: PersonaDto[];
}

export interface ResultadoCambio extends ConsultaPersonal {
    mensaje: string;
}

/** "6:00 p. m." (con espacios que no se parten: la hora nunca queda cortada entre "p." y "m.") */
export function formatearHora(hora: string): string {
    const [h = '0', m = '0'] = hora.split(':');
    return new Date(2000, 0, 1, Number(h), Number(m))
        .toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' })
        .replace(/\s/g, ' ');
}

/** "Martes, 17 de noviembre de 2026" */
export function formatearFecha(iso: string): string {
    const texto = new Date(`${iso}T00:00:00`).toLocaleDateString('es-CO', {
        weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
    });
    return texto.charAt(0).toUpperCase() + texto.slice(1);
}

export function horario(inicio: string | null, fin: string | null): string {
    if (!inicio) return 'Hora por definir';
    return fin ? `${formatearHora(inicio)} – ${formatearHora(fin)}` : `Desde ${formatearHora(inicio)}`;
}

/** Personal asignado agrupado por etapa (quien está en varias aparece en cada una) y los sin etapa. */
export function agruparPorEtapa(asignados: AsignadoDto[]): { porEtapa: Record<Etapa, AsignadoDto[]>; sinEtapa: AsignadoDto[] } {
    const porEtapa: Record<Etapa, AsignadoDto[]> = { carga: [], organizacion: [], desmonte: [] };
    const sinEtapa: AsignadoDto[] = [];
    for (const a of asignados) {
        if (!a.etapas || a.etapas.length === 0) sinEtapa.push(a);
        else for (const etapa of a.etapas) porEtapa[etapa]?.push(a);
    }
    return { porEtapa, sinEtapa };
}

/** Personas del evento por tipo de contrato; `sin` = quien no está en la nómina. */
export type ConteoContrato = Record<TipoContrato | 'sin', number>;

/**
 * Cuántas personas hay de cada tipo de contrato. Cada persona cuenta una sola vez aunque esté en
 * varias etapas (por eso se cuenta por perfil y no por etapa), y el total es la suma de los tipos.
 */
export function contarPorContrato(asignados: AsignadoDto[]): ConteoContrato {
    const conteo: ConteoContrato = { con_contrato: 0, freelance_fijo: 0, freelance_no_fijo: 0, sin: 0 };
    const vistos = new Set<string>();
    for (const a of asignados) {
        if (vistos.has(a.perfilId)) continue;
        vistos.add(a.perfilId);
        conteo[claveContrato(a.tipoContrato)] += 1;
    }
    return conteo;
}

/** Cuántas personas distintas hay: quien está en varias actividades (o llega repetido) cuenta una sola vez. */
export const contarPersonas = (asignados: readonly AsignadoDto[]): number => new Set(asignados.map((a) => a.perfilId)).size;

/** Para buscar sin importar mayúsculas ni tildes. */
export function normalizar(texto: string): string {
    return texto.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}
