// Datos y reglas del directorio de clientes, sin DOM: lo que devuelve /api/consulta, cómo se
// guarda la vista en la URL y cómo se presenta. Las páginas (consulta.ts, consulta-cliente.ts)
// solo pintan el resultado. Filtrar, ordenar y paginar lo hace el servidor.

export type EstadoCotizacion = 'recibida' | 'en_revision' | 'finalizada' | 'contrato_enviado' | 'programada' | 'cancelada';

export interface EventoConsulta {
    id: number;
    confirmado: boolean;
    pagoInicial: boolean;
    totalPagado: number;
    contratoEnviadoEn: string | null;
    contratoFirmadoSubidoEn: string | null;
    tieneContratoFirmado: boolean;
}

/** Una cotización y, si ya se convirtió en evento, su evento. */
export interface RegistroConsulta {
    cotizacionId: number;
    numeroReferencia: string;
    estado: EstadoCotizacion;
    total: number;
    creadaEn: string;
    tipoEvento: string | null;
    fecha: string | null; // YYYY-MM-DD
    hora: string | null; // HH:MM:SS
    lugar: string | null;
    ciudad: string | null;
    direccion: string | null;
    transporte: { ciudad: string; precio: number } | null;
    evento: EventoConsulta | null;
}

/** Datos de contacto de un cliente; `id` es nulo en el grupo de cotizaciones sin cliente. */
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
    proximoEvento: string | null; // YYYY-MM-DD
}

export interface Paginacion {
    pagina: number;
    porPagina: number;
    total: number;
    totalPaginas: number;
}

/** GET /api/consulta/clientes */
export interface RespuestaDirectorio {
    clientes: ResumenCliente[];
    paginacion: Paginacion;
    eventos: number;
    cotizaciones: number;
    registrados: number;
}

/** GET /api/consulta/clientes/:id */
export interface PerfilCliente {
    cliente: ClienteFicha;
    eventos: number;
    cotizaciones: number;
}

/** GET /api/consulta/clientes/:id/registros */
export interface RespuestaRegistros {
    registros: RegistroConsulta[];
    paginacion: Paginacion;
}

export const ESTADO_LABEL: Record<EstadoCotizacion, string> = {
    recibida: 'Recibida',
    en_revision: 'En revisión',
    finalizada: 'Finalizada',
    contrato_enviado: 'Contrato enviado',
    programada: 'Programada',
    cancelada: 'Cancelada'
};

export function plural(n: number, uno: string, varios: string): string {
    return `${n} ${n === 1 ? uno : varios}`;
}

/** Sin tildes, mayúsculas ni espacios de más: "  MARÍA  josé" y "maria jose" son lo mismo. */
export function normalizarTexto(texto: string): string {
    return texto.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

// ---------- Directorio y perfil: estado de la vista en la URL ----------

export const TAMANOS_DE_PAGINA = [10, 25, 50] as const;

/** En la URL, el grupo de cotizaciones sin cliente se identifica así en vez de con un número. */
export const ID_SIN_CLIENTE = 'sin-cliente';

export const idDeCliente = (id: number | null): string => (id === null ? ID_SIN_CLIENTE : String(id));

export const rutaPerfil = (id: number | null): string => `consulta-cliente.html?id=${encodeURIComponent(idDeCliente(id))}`;

export interface VistaDirectorio {
    nombre: string;
    estado: string;
    desde: string;
    hasta: string;
    pagina: number;
    porPagina: number;
}

export const DIRECTORIO_INICIAL: VistaDirectorio = { nombre: '', estado: '', desde: '', hasta: '', pagina: 1, porPagina: 25 };

export type TipoRegistro = 'eventos' | 'cotizaciones';
export type OrdenRegistros = 'fecha_desc' | 'fecha_asc' | 'valor_desc' | 'valor_asc';

export const ORDEN_LABEL: Record<OrdenRegistros, string> = {
    fecha_desc: 'Fecha (más reciente primero)',
    fecha_asc: 'Fecha (más antigua primero)',
    valor_desc: 'Valor (mayor primero)',
    valor_asc: 'Valor (menor primero)'
};

/**
 * Estados que puede tener cada pestaña según derivarEstado (servidor): un evento está
 * finalizado, con contrato enviado o programado; una cotización sin evento conserva el estado
 * guardado en `quote` (recibida, en revisión, finalizada o cancelada).
 */
export const ESTADOS_POR_TIPO: Record<TipoRegistro, EstadoCotizacion[]> = {
    eventos: ['finalizada', 'contrato_enviado', 'programada'],
    cotizaciones: ['recibida', 'en_revision', 'finalizada', 'cancelada']
};

export interface VistaRegistros {
    tipo: TipoRegistro;
    buscar: string;
    estado: string;
    desde: string;
    hasta: string;
    orden: OrdenRegistros;
    pagina: number;
    porPagina: number;
}

export const REGISTROS_INICIAL: VistaRegistros = {
    tipo: 'eventos', buscar: '', estado: '', desde: '', hasta: '', orden: 'fecha_desc', pagina: 1, porPagina: 10
};

/** Una vista hecha solo de textos y números, que cabe en la URL. */
type Plano<T> = { [K in keyof T]: string | number };

/** Valores admitidos para cada campo de una vista; lo demás se reemplaza por el valor inicial. */
const VALIDOS: Record<string, readonly (string | number)[]> = {
    estado: Object.keys(ESTADO_LABEL),
    porPagina: TAMANOS_DE_PAGINA,
    tipo: ['eventos', 'cotizaciones'],
    orden: Object.keys(ORDEN_LABEL)
};

/**
 * Parámetros de búsqueda de una vista. Con `inicial`, omite lo que no cambió (URL corta y
 * legible); sin él, incluye todo lo que tiene valor (petición a la API).
 */
export function aParametros<T extends Plano<T>>(vista: T, inicial?: T): URLSearchParams {
    const parametros = new URLSearchParams();
    for (const [clave, valor] of Object.entries(vista) as [string, string | number][]) {
        const texto = String(valor).trim();
        if (texto === '' || (inicial && valor === inicial[clave as keyof T])) continue;
        parametros.set(clave, texto);
    }
    return parametros;
}

/**
 * Lee una vista de la URL. Cada campo toma el tipo de su valor inicial; lo que falta o no es
 * válido (una página que no es un número, un estado inventado) se queda con el valor inicial.
 */
export function deParametros<T extends Plano<T>>(parametros: URLSearchParams, inicial: T): T {
    const vista: Record<string, string | number> = { ...inicial };
    for (const [clave, porDefecto] of Object.entries(inicial) as [string, string | number][]) {
        const texto = parametros.get(clave)?.trim();
        if (!texto) continue;
        const valor = typeof porDefecto === 'number' ? Number(texto) : texto;
        if (typeof valor === 'number' && (!Number.isSafeInteger(valor) || valor < 1)) continue;
        if (VALIDOS[clave] && !VALIDOS[clave]!.includes(valor)) continue;
        if ((clave === 'desde' || clave === 'hasta') && !/^\d{4}-\d{2}-\d{2}$/.test(texto)) continue;
        vista[clave] = valor;
    }
    return vista as T;
}

/** Nombre, búsqueda, estado y fechas filtran; el orden y la página no cuentan como filtros. */
export function hayFiltros(vista: { nombre?: string; buscar?: string; estado: string; desde: string; hasta: string }): boolean {
    return [vista.nombre ?? '', vista.buscar ?? '', vista.estado, vista.desde, vista.hasta].some((v) => v.trim() !== '');
}

/** "Mostrando 11–20 de 260 cotizaciones" para una página de resultados. */
export function textoIntervalo(p: Paginacion, uno: string, varios: string): string {
    if (p.total === 0) return `0 ${varios}`;
    const desde = (p.pagina - 1) * p.porPagina + 1;
    const hasta = Math.min(p.pagina * p.porPagina, p.total);
    return `Mostrando ${desde}–${hasta} de ${plural(p.total, uno, varios)}`;
}

export type CuadreTotal = 'cuadra' | 'sin_servicios' | 'no_cuadra';

/**
 * Compara el total guardado en la cotización con lo que suman sus servicios más el transporte.
 * quote_items no guarda precio: cada servicio se valora con el catálogo vigente, y hay
 * cotizaciones con total registrado que se quedaron sin servicios guardados.
 */
export function revisarTotal(items: { precioUnit: number; cantidad: number }[], precioTransporte: number, total: number): CuadreTotal {
    if (items.length === 0) return total > 0 && precioTransporte < total ? 'sin_servicios' : 'cuadra';
    const suma = items.reduce((acc, i) => acc + i.precioUnit * i.cantidad, 0) + precioTransporte;
    return Math.abs(suma - total) < 1 ? 'cuadra' : 'no_cuadra';
}

// ---------- Servicios de una cotización (tabla del detalle) ----------

export interface ServicioCotizado {
    variantId: number;
    cantidad: number;
    tag: string;
    nombre: string;
    descripcion: string;
    precioUnit: number;
    nota?: string | null;
}

export interface FiltroServicios {
    texto: string;
    categoria: string;
}

export const SERVICIOS_POR_PAGINA = 10;

const ALFABETICO = new Intl.Collator('es', { sensitivity: 'base', numeric: true });

/** Categorías presentes en la cotización, en orden alfabético y con cuántos servicios tiene cada una. */
export function categoriasDeServicios(items: ServicioCotizado[]): { categoria: string; cantidad: number }[] {
    const cuenta = new Map<string, number>();
    for (const item of items) cuenta.set(item.tag, (cuenta.get(item.tag) ?? 0) + 1);
    return [...cuenta]
        .map(([categoria, cantidad]) => ({ categoria, cantidad }))
        .sort((a, b) => ALFABETICO.compare(a.categoria, b.categoria));
}

/**
 * Búsqueda sin tildes ni mayúsculas en nombre, descripción, categoría y nota. Con varias
 * palabras, cada una debe aparecer (en cualquier orden): "led par" encuentra "Par LED".
 */
export function filtrarServicios(items: ServicioCotizado[], f: FiltroServicios): ServicioCotizado[] {
    const palabras = normalizarTexto(f.texto).split(' ').filter(Boolean);
    return items.filter((item) => {
        if (f.categoria && item.tag !== f.categoria) return false;
        if (palabras.length === 0) return true;
        const texto = normalizarTexto(`${item.nombre} ${item.descripcion} ${item.tag} ${item.nota ?? ''}`);
        return palabras.every((p) => texto.includes(p));
    });
}

export interface Pagina<T> {
    elementos: T[];
    /** Página mostrada, ya ajustada a las que existen. */
    pagina: number;
    totalPaginas: number;
    total: number;
    /** Posición (desde 1) del primer y el último elemento mostrados; 0 si no hay ninguno. */
    desde: number;
    hasta: number;
}

/** Corta la página pedida; una página fuera de rango se ajusta a la primera o a la última. */
export function paginar<T>(items: T[], pagina: number, porPagina = SERVICIOS_POR_PAGINA): Pagina<T> {
    const total = items.length;
    const totalPaginas = Math.max(1, Math.ceil(total / porPagina));
    const actual = Math.min(Math.max(1, Math.floor(pagina) || 1), totalPaginas);
    const inicio = (actual - 1) * porPagina;
    const elementos = items.slice(inicio, inicio + porPagina);
    return { elementos, pagina: actual, totalPaginas, total, desde: total ? inicio + 1 : 0, hasta: inicio + elementos.length };
}

/**
 * Botones de página a mostrar: la primera, la última y las vecinas de la actual; `null` marca
 * un salto ("…"). Con pocas páginas se muestran todas.
 */
export function paginasVisibles(actual: number, total: number): (number | null)[] {
    if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
    const elegidas = new Set([1, total, actual - 1, actual, actual + 1]);
    if (actual <= 3) [2, 3, 4].forEach((p) => elegidas.add(p));
    if (actual >= total - 2) [total - 3, total - 2, total - 1].forEach((p) => elegidas.add(p));
    const orden = [...elegidas].filter((p) => p >= 1 && p <= total).sort((a, b) => a - b);

    const resultado: (number | null)[] = [];
    orden.forEach((p, i) => {
        const anterior = orden[i - 1];
        if (anterior !== undefined && p - anterior === 2) resultado.push(anterior + 1); // un hueco de una sola página se muestra
        else if (anterior !== undefined && p - anterior > 2) resultado.push(null);
        resultado.push(p);
    });
    return resultado;
}

/** Más recientes primero, sin cambiar el arreglo original. */
export function historialReciente<T extends { creadoEn: string }>(historial: T[]): T[] {
    return [...historial].sort((a, b) => new Date(b.creadoEn).getTime() - new Date(a.creadoEn).getTime());
}

// ---------- Presentación ----------

const formatterCOP = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', minimumFractionDigits: 0 });

export function formatearCOP(valor: number): string {
    return formatterCOP.format(valor);
}

export function obtenerFormatterCOP(): Intl.NumberFormat {
    return formatterCOP;
}

const deISO = (iso: string): Date => new Date(`${iso}T00:00:00`);

export function formatearHora(hora: string | null): string {
    if (!hora) return 'Hora por definir';
    const [h = '0', m = '0'] = hora.split(':');
    return new Date(2000, 0, 1, Number(h), Number(m)).toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' });
}

export function formatearFechaLarga(iso: string | null): string {
    if (!iso) return 'Fecha por definir';
    const texto = deISO(iso).toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    return texto.charAt(0).toUpperCase() + texto.slice(1);
}

/** Fecha de un campo de la base (YYYY-MM-DD) en forma breve: "12 dic 2026". */
export function formatearFechaCorta(iso: string): string {
    return deISO(iso).toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric' }).replace(/\./g, '').replace(/ de /g, ' ');
}

/** Marca de tiempo (created_at, contrato_enviado_en...) en forma breve. */
export function formatearMomento(iso: string): string {
    return new Date(iso).toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric' }).replace(/\./g, '').replace(/ de /g, ' ');
}

export function iniciales(nombre: string): string {
    const palabras = nombre.trim().split(/\s+/).filter(Boolean);
    return palabras.slice(0, 2).map((p) => p.charAt(0).toUpperCase()).join('') || '?';
}

export function lugarTexto(r: RegistroConsulta): string {
    return [r.lugar, r.ciudad].filter(Boolean).join(' · ') || 'Lugar por definir';
}

export function nombreEvento(r: RegistroConsulta): string {
    return r.tipoEvento?.trim() || 'Tipo de evento sin definir';
}

/** Fecha de hoy en Colombia (YYYY-MM-DD): un evento de hoy no cuenta como pasado en toda la noche. */
export function hoyEnColombia(): string {
    return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
}
