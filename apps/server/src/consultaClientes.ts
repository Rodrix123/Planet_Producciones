// Consultas del directorio de clientes (solo lectura): el resumen de cada cliente, su perfil y
// sus eventos y cotizaciones. Filtran, ordenan y paginan en la base para no traer el historial
// completo de todos los clientes en cada petición. No escriben en ninguna tabla.
//
// Las rutas HTTP (validación de parámetros y permisos) viven en routes/consulta.routes.ts.

import { descifrar } from '@my-app/db/cifrado';
import { sqlEstadoDerivado, type EstadoCotizacion } from './estadoCotizacion';
import { numeroReferencia } from './referencia';

/** Lo único que estas consultas necesitan de la base. Permite probarlas sin tocar la real. */
export interface EjecutorConsultas {
    query(sql: string, params?: unknown[]): Promise<{ rows: any[] }>;
}

/** Id de un cliente, o `null` para el grupo de cotizaciones que no tienen cliente asociado. */
export type ClienteRef = number | null;

export const NOMBRE_SIN_CLIENTE = 'Sin cliente asociado';

export interface ClienteFicha {
    id: number | null;
    nombre: string;
    correo: string | null;
    telefono: string | null;
    documento: string | null;
}

/** Una fila del directorio: el cliente y las cifras de lo que coincide con los filtros. */
export interface ResumenCliente {
    id: number | null;
    nombre: string;
    correo: string | null;
    telefono: string | null;
    eventos: number;
    cotizaciones: number;
    /** Fecha (YYYY-MM-DD) del primer evento de hoy en adelante, si tiene alguno. */
    proximoEvento: string | null;
}

export interface EventoConsulta {
    id: number;
    confirmado: boolean;
    pagoInicial: boolean;
    totalPagado: number;
    contratoEnviadoEn: string | null;
    contratoFirmadoSubidoEn: string | null;
    tieneContratoFirmado: boolean;
}

/** Una cotización y, si ya se convirtió en evento, su evento (events.quote_id es único). */
export interface RegistroConsulta {
    cotizacionId: number;
    numeroReferencia: string;
    estado: EstadoCotizacion;
    total: number;
    creadaEn: string;
    tipoEvento: string | null;
    fecha: string | null;
    hora: string | null;
    lugar: string | null;
    ciudad: string | null;
    direccion: string | null;
    transporte: { ciudad: string; precio: number } | null;
    evento: EventoConsulta | null;
}

export interface Paginacion {
    pagina: number;
    porPagina: number;
    total: number;
    totalPaginas: number;
}

export interface FiltrosDeRegistro {
    estado: EstadoCotizacion | null;
    desde: string | null; // YYYY-MM-DD
    hasta: string | null;
}

export interface FiltrosDirectorio extends FiltrosDeRegistro {
    nombre: string;
}

export const TIPOS_REGISTRO = ['eventos', 'cotizaciones'] as const;
export type TipoRegistro = (typeof TIPOS_REGISTRO)[number];

export const ORDENES_REGISTRO = ['fecha_desc', 'fecha_asc', 'valor_desc', 'valor_asc'] as const;
export type OrdenRegistros = (typeof ORDENES_REGISTRO)[number];

export interface FiltrosRegistros extends FiltrosDeRegistro {
    tipo: TipoRegistro;
    buscar: string;
    orden: OrdenRegistros;
}

export interface PaginaPedida {
    pagina: number;
    porPagina: number;
}

// ---------- Piezas de SQL ----------

// `quote` y `events` guardan las mismas columnas de logística y cualquiera puede estar vacía:
// cada dato sale del evento y, si falta ahí, de su cotización (ver AGENTS.md). Lo mismo vale
// para el cliente: la mayoría de eventos tienen events.client_id nulo y solo se pueden
// asociar a su cliente a través de la cotización.
const SQL_CLIENTE_DEL_REGISTRO = 'coalesce(e.client_id, q.client_id)';

// Hora: al finalizar una cotización, POST /:id/finalizar escribe '00:00:00' en events.hour
// como relleno, así que esa hora no se toma por cierta. Un evento creado de verdad a
// medianoche la conserva porque crearEvento la guarda también en quote.hour.
const SQL_REGISTROS = `
    select
        q.id as cotizacion_id,
        q.total,
        q.created_at,
        ${sqlEstadoDerivado()} as estado,
        ${SQL_CLIENTE_DEL_REGISTRO} as cliente_id,
        coalesce(nullif(e.event_type, ''), nullif(q.event_type, '')) as tipo_evento,
        coalesce(e.date, q.date) as fecha,
        coalesce(nullif(e.hour, time '00:00'), q.hour) as hora,
        coalesce(ve.name, nullif(e.venue_nombre_manual, ''), vq.name, nullif(q.venue_nombre_manual, '')) as lugar,
        coalesce(ve.city, vq.city) as ciudad,
        coalesce(
            nullif(e.address, ''), nullif(e.venue_direccion_manual, ''),
            nullif(q.address, ''), nullif(q.venue_direccion_manual, '')
        ) as direccion,
        t.city as transporte_ciudad,
        t.price as transporte_precio,
        e.id as event_id,
        e.confirmed,
        e.initial_payment,
        e.total_paid,
        e.contrato_enviado_en,
        e.contrato_firmado_subido_en,
        e.contrato_firmado_nombre
    from quote q
    left join events e on e.quote_id = q.id
    left join venue ve on ve.id = e.venue_id
    left join venue vq on vq.id = q.venue_id
    left join transportation t on t.id = coalesce(e.transportation_id, q.transportation_id)
`;

// Columnas que devuelve una consulta de registros. Los ::text dejan fecha y hora como texto sin
// importar el driver (node-postgres convertiría la fecha en un Date con zona horaria).
const SQL_COLUMNAS_REGISTRO = `
    r.cotizacion_id, r.total, r.created_at, r.estado, r.tipo_evento,
    r.fecha::text as fecha, r.hora::text as hora, r.lugar, r.ciudad, r.direccion,
    r.transporte_ciudad, r.transporte_precio, r.event_id, r.confirmed, r.initial_payment,
    r.total_paid, r.contrato_enviado_en, r.contrato_firmado_subido_en, r.contrato_firmado_nombre
`;

// Referencia que ve la administradora (PL-<año>-<id con al menos 4 cifras>), la misma de
// numeroReferencia() en referencia.ts, para poder buscarla en la base. lpad recorta los textos
// más largos que el ancho pedido, por eso un id de 5 cifras o más se deja como está. El año sale
// de la zona horaria de la sesión de la base y el de numeroReferencia de la del servidor: solo
// difieren si no coinciden y la cotización se creó en las últimas horas de un 31 de diciembre.
const SQL_REFERENCIA = `'PL-' || extract(year from r.created_at)::int || '-' ||
    case when length(r.cotizacion_id::text) >= 4 then r.cotizacion_id::text else lpad(r.cotizacion_id::text, 4, '0') end`;

// Búsqueda sin tildes ni mayúsculas (igual que normalizarTexto). Se quitan las tildes antes de
// pasar a minúsculas porque, con la configuración regional C, lower() no cambia las letras
// acentuadas. No usa la extensión unaccent para no depender de cambios en la base.
const CON_TILDE = 'ÁÀÂÄÃÉÈÊËÍÌÎÏÓÒÔÖÕÚÙÛÜÑÇ';
const SIN_TILDE = [...CON_TILDE].map((letra) => letra.normalize('NFD').charAt(0)).join('');
const sqlSinTildes = (expresion: string): string =>
    `trim(regexp_replace(lower(translate(${expresion}, '${CON_TILDE}${CON_TILDE.toLowerCase()}', '${SIN_TILDE}${SIN_TILDE.toLowerCase()}')), '\\s+', ' ', 'g'))`;

/** Sin tildes, mayúsculas ni espacios de más: "  MARÍA  josé" y "maria jose" son lo mismo. */
export function normalizarTexto(texto: string): string {
    return texto.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Un texto escrito por la persona se busca tal cual: % y _ no actúan como comodines. */
const escaparLike = (texto: string): string => texto.replace(/[\\%_]/g, (c) => `\\${c}`);

const ORDEN_SQL: Record<OrdenRegistros, string> = {
    // Lo que no tiene fecha va al final en los dos sentidos: no se puede ubicar en el tiempo.
    fecha_desc: 'fecha desc nulls last, hora desc nulls last, cotizacion_id desc',
    fecha_asc: 'fecha asc nulls last, hora asc nulls last, cotizacion_id asc',
    valor_desc: 'total desc, cotizacion_id desc',
    valor_asc: 'total asc, cotizacion_id asc'
};

/** Acumula los parámetros de una consulta y devuelve su marcador ($1, $2...). */
class Parametros {
    readonly valores: unknown[] = [];

    agregar(valor: unknown): string {
        this.valores.push(valor);
        return `$${this.valores.length}`;
    }
}

const donde = (condiciones: string[]): string => (condiciones.length > 0 ? `where ${condiciones.join(' and ')}` : '');

function condicionCliente(cliente: ClienteRef, p: Parametros, columna = 'r.cliente_id'): string {
    return cliente === null ? `${columna} is null` : `${columna} = ${p.agregar(cliente)}`;
}

/**
 * Estado y fechas filtran registros. Sin fecha no se puede saber si un registro cae dentro de
 * un rango: con un rango activo queda fuera (la comparación con null no se cumple).
 */
function condicionesDeRegistro(f: FiltrosDeRegistro, p: Parametros): string[] {
    const condiciones: string[] = [];
    if (f.estado) condiciones.push(`r.estado = ${p.agregar(f.estado)}`);
    if (f.desde) condiciones.push(`r.fecha >= ${p.agregar(f.desde)}::date`);
    if (f.hasta) condiciones.push(`r.fecha <= ${p.agregar(f.hasta)}::date`);
    return condiciones;
}

/**
 * Cuenta y corta una página de `sql`. Las dos consultas van en paralelo; si la página pedida ya
 * no existe (p. ej. se borraron registros), se devuelve la última.
 */
async function paginarConsulta(
    db: EjecutorConsultas,
    sql: string,
    params: unknown[],
    orden: string,
    pedida: PaginaPedida,
    totales = 'count(*)::int as total'
): Promise<{ filas: any[]; totales: Record<string, unknown>; paginacion: Paginacion }> {
    const { porPagina } = pedida;
    const pagina = (n: number) => db.query(
        `select * from (${sql}) t order by ${orden} limit ${porPagina} offset ${(n - 1) * porPagina}`, params);

    const [conteo, primera] = await Promise.all([db.query(`select ${totales} from (${sql}) t`, params), pagina(pedida.pagina)]);
    const filaTotales = conteo.rows[0] as Record<string, unknown>;
    const total = Number(filaTotales.total);
    const totalPaginas = Math.max(1, Math.ceil(total / porPagina));
    const actual = Math.min(pedida.pagina, totalPaginas);
    const filas = actual === pedida.pagina ? primera.rows : (await pagina(actual)).rows;

    return { filas, totales: filaTotales, paginacion: { pagina: actual, porPagina, total, totalPaginas } };
}

// ---------- Registros ----------

interface FilaRegistro {
    cotizacion_id: number;
    total: string;
    created_at: string;
    estado: EstadoCotizacion;
    tipo_evento: string | null;
    fecha: string | null;
    hora: string | null;
    lugar: string | null;
    ciudad: string | null;
    direccion: string | null;
    transporte_ciudad: string | null;
    transporte_precio: string | null;
    event_id: number | null;
    confirmed: boolean | null;
    initial_payment: boolean | null;
    total_paid: string | null;
    contrato_enviado_en: string | null;
    contrato_firmado_subido_en: string | null;
    contrato_firmado_nombre: string | null;
}

function aRegistro(f: FilaRegistro): RegistroConsulta {
    const id = Number(f.cotizacion_id);
    return {
        cotizacionId: id,
        numeroReferencia: numeroReferencia(id, f.created_at),
        estado: f.estado,
        total: Number(f.total),
        creadaEn: f.created_at,
        tipoEvento: f.tipo_evento,
        fecha: f.fecha,
        hora: f.hora,
        lugar: f.lugar,
        ciudad: f.ciudad,
        direccion: f.direccion,
        transporte: f.transporte_ciudad
            ? { ciudad: f.transporte_ciudad, precio: Number(f.transporte_precio) }
            : null,
        evento: f.event_id === null ? null : {
            id: Number(f.event_id),
            confirmado: f.confirmed === true,
            pagoInicial: f.initial_payment === true,
            totalPagado: Number(f.total_paid),
            contratoEnviadoEn: f.contrato_enviado_en,
            contratoFirmadoSubidoEn: f.contrato_firmado_subido_en,
            // El nombre del archivo firmado no sale de la base: solo si existe.
            tieneContratoFirmado: !!f.contrato_firmado_nombre
        }
    };
}

/**
 * Eventos (cotizaciones ya convertidas en evento) o cotizaciones sin evento de un cliente, con
 * búsqueda por referencia o tipo de evento, estado, rango de fechas y orden, una página a la vez.
 */
export async function listarRegistros(
    db: EjecutorConsultas,
    cliente: ClienteRef,
    f: FiltrosRegistros,
    pedida: PaginaPedida
): Promise<{ registros: RegistroConsulta[]; paginacion: Paginacion }> {
    const p = new Parametros();
    const condiciones = [
        condicionCliente(cliente, p),
        f.tipo === 'eventos' ? 'r.event_id is not null' : 'r.event_id is null',
        ...condicionesDeRegistro(f, p)
    ];
    // Con varias palabras, cada una debe aparecer (en cualquier orden): "15 fiesta" encuentra
    // "Fiesta de 15 Años"; "0047" o "PL-2026-0047" encuentran esa referencia.
    const texto = sqlSinTildes(`${SQL_REFERENCIA} || ' ' || coalesce(r.tipo_evento, '')`);
    for (const palabra of normalizarTexto(f.buscar).split(' ').filter(Boolean)) {
        condiciones.push(`${texto} like ${p.agregar(`%${escaparLike(palabra)}%`)} escape '\\'`);
    }

    const sql = `select ${SQL_COLUMNAS_REGISTRO} from (${SQL_REGISTROS}) r ${donde(condiciones)}`;
    const { filas, paginacion } = await paginarConsulta(db, sql, p.valores, ORDEN_SQL[f.orden], pedida);
    return { registros: filas.map(aRegistro), paginacion };
}

/** Un registro del cliente, o null si no existe o es de otro cliente. */
export async function obtenerRegistro(db: EjecutorConsultas, cliente: ClienteRef, cotizacionId: number): Promise<RegistroConsulta | null> {
    const p = new Parametros();
    const condiciones = [condicionCliente(cliente, p), `r.cotizacion_id = ${p.agregar(cotizacionId)}`];
    const { rows } = await db.query(
        `select ${SQL_COLUMNAS_REGISTRO} from (${SQL_REGISTROS}) r ${donde(condiciones)}`, p.valores);
    return rows[0] ? aRegistro(rows[0]) : null;
}

// ---------- Perfil ----------

export interface PerfilCliente {
    cliente: ClienteFicha;
    eventos: number;
    cotizaciones: number;
}

/** Datos del cliente y cuántos eventos y cotizaciones sin evento tiene; null si no existe. */
export async function obtenerPerfil(db: EjecutorConsultas, cliente: ClienteRef): Promise<PerfilCliente | null> {
    const p = new Parametros();
    const sqlCifras = `
        select count(e.id)::int as eventos, (count(*) - count(e.id))::int as cotizaciones
        from quote q left join events e on e.quote_id = q.id
        where ${condicionCliente(cliente, p, SQL_CLIENTE_DEL_REGISTRO)}`;

    const [cifras, usuario] = await Promise.all([
        db.query(sqlCifras, p.valores),
        cliente === null
            ? Promise.resolve({ rows: [] })
            : db.query('select id, name, email, phone, documento from users where id = $1', [cliente])
    ]);
    const { eventos, cotizaciones } = cifras.rows[0] as { eventos: number; cotizaciones: number };

    if (cliente === null) {
        // El grupo "sin cliente" solo existe mientras haya cotizaciones sin cliente.
        if (eventos + cotizaciones === 0) return null;
        return {
            cliente: { id: null, nombre: NOMBRE_SIN_CLIENTE, correo: null, telefono: null, documento: null },
            eventos,
            cotizaciones
        };
    }

    const u = usuario.rows[0];
    if (!u) return null;
    return {
        cliente: { id: Number(u.id), nombre: u.name, correo: u.email, telefono: descifrar(u.phone), documento: descifrar(u.documento) },
        eventos: Number(eventos),
        cotizaciones: Number(cotizaciones)
    };
}

// ---------- Directorio ----------

export interface Directorio {
    clientes: ResumenCliente[];
    paginacion: Paginacion;
    /** Eventos y cotizaciones sin evento de todos los clientes que coinciden (no solo de esta página). */
    eventos: number;
    cotizaciones: number;
    /** Clientes que hay sin ningún filtro (contando el grupo "sin cliente", si existe). */
    registrados: number;
}

/**
 * Una página de clientes con sus cifras. El nombre filtra clientes; estado y fechas filtran
 * registros y se exigen sobre un MISMO registro: un cliente con un evento programado en marzo
 * no aparece buscando "programada" en abril por tener otro evento en abril. Con esos filtros
 * activos, las cifras cuentan solo lo que coincide y el cliente sin coincidencias no aparece.
 * Todos los clientes registrados aparecen sin filtros, tengan o no cotizaciones; las
 * cotizaciones sin cliente se agrupan al final.
 */
export async function listarDirectorio(db: EjecutorConsultas, f: FiltrosDirectorio, pedida: PaginaPedida): Promise<Directorio> {
    const p = new Parametros();
    const condicionesRegistro = condicionesDeRegistro(f, p);
    const condicionesCliente: string[] = [];
    const nombre = normalizarTexto(f.nombre);
    if (nombre) condicionesCliente.push(`${sqlSinTildes('c.nombre')} like ${p.agregar(`%${escaparLike(nombre)}%`)} escape '\\'`);
    if (condicionesRegistro.length > 0) condicionesCliente.push('c.eventos + c.cotizaciones > 0');

    const cifras = `
        count(f.cotizacion_id) filter (where f.event_id is not null)::int as eventos,
        count(f.cotizacion_id) filter (where f.event_id is null)::int as cotizaciones,
        (min(f.fecha) filter (where f.event_id is not null
            and f.fecha >= (now() at time zone 'America/Bogota')::date))::text as proximo_evento`;

    const sql = `
        with filtrados as (select r.* from (${SQL_REGISTROS}) r ${donde(condicionesRegistro)}),
        resumen as (
            select u.id, u.name as nombre, u.email as correo, u.phone as telefono, 0 as grupo, ${cifras}
            from users u left join filtrados f on f.cliente_id = u.id
            group by u.id
            union all
            select null, '${NOMBRE_SIN_CLIENTE}', null, null, 1, ${cifras}
            from filtrados f where f.cliente_id is null
            having count(*) > 0
        )
        select c.* from resumen c ${donde(condicionesCliente)}`;

    // Orden alfabético sin distinguir tildes ni mayúsculas; el grupo "sin cliente" va al final.
    const orden = `grupo, ${sqlSinTildes('nombre')}, nombre, id`;
    const sqlRegistrados = `
        select (select count(*) from users)::int
             + (exists(select 1 from quote q left join events e on e.quote_id = q.id
                       where ${SQL_CLIENTE_DEL_REGISTRO} is null))::int as registrados`;

    const [pagina, registrados] = await Promise.all([
        paginarConsulta(db, sql, p.valores, orden, pedida,
            'count(*)::int as total, coalesce(sum(eventos), 0)::int as eventos, coalesce(sum(cotizaciones), 0)::int as cotizaciones'),
        db.query(sqlRegistrados)
    ]);

    return {
        clientes: pagina.filas.map((c) => ({
            id: c.id === null ? null : Number(c.id),
            nombre: c.nombre,
            correo: c.correo,
            telefono: descifrar(c.telefono),
            eventos: Number(c.eventos),
            cotizaciones: Number(c.cotizaciones),
            proximoEvento: c.proximo_evento
        })),
        paginacion: pagina.paginacion,
        eventos: Number(pagina.totales.eventos),
        cotizaciones: Number(pagina.totales.cotizaciones),
        registrados: Number(registrados.rows[0].registrados)
    };
}
