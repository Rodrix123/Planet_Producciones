// Eventos de la administradora: listado, validación de fecha y hora, y creación de un evento junto
// con su cotización y sus servicios.
//
// Un evento siempre nace con su propia cotización (events.quote_id es obligatorio y único). Los
// datos de logística (fecha, hora, lugar, cliente) existen tanto en el evento como en su cotización;
// al mostrarlos se usa primero el del evento y, si falta, el de la cotización.

import type { SupabaseClient, User } from "@supabase/supabase-js";
import { esDocumentoValido, esTelefonoValido, MENSAJE_DOCUMENTO, MENSAJE_TELEFONO } from "./contacto.js";
import { capitalizarNombre } from "./nombres.js";
import { cifrar, descifrar } from "./cifrado.js";

/**
 * Nombre de un usuario de auth.users: lo que guardan sus metadatos (full_name, nombre, name o
 * display_name). public.profiles no guarda nombre ni correo.
 */
function nombreDeUsuario(u: User): string | null {
  const meta = (u.user_metadata ?? {}) as Record<string, unknown>;
  for (const valor of [meta.full_name, meta.nombre, meta.name, meta.display_name]) {
    if (typeof valor === "string" && valor.trim() !== "") return valor.trim();
  }
  return null;
}

// Cliente del evento: el nombre y el teléfono salen de la cotización (lo que dio esa persona).
export interface ClienteEvento {
  nombre: string;
  email: string | null;
  telefono: string | null;
}

// Un evento tal como lo ve la web (ya con los datos de evento y cotización unificados).
export interface Evento {
  id: number;
  /** YYYY-MM-DD. Nulo si ni el evento ni su cotización tienen fecha. */
  fecha: string | null;
  /** HH:MM:SS. Nulo si ni el evento ni su cotización tienen hora. */
  hora: string | null;
  tipo: string | null;
  lugar: string | null;
  ciudad: string | null;
  direccion: string | null;
  cliente: ClienteEvento | null;
  /** Total de la cotización asociada. */
  total: number | null;
  totalPagado: number;
  confirmado: boolean;
  pagoInicial: boolean;
  /** Hay un contrato firmado subido (events.contrato_firmado_subido_en). */
  firmado: boolean;
  contratoEnviadoEn: string | null;
  /** Última modificación del evento (events.updated_at, ISO 8601). */
  actualizadoEn: string | null;
  personal: string[];
  transporte: string | null;
}

/**
 * Cuándo, dónde y para quién es el evento. public.events y public.quote guardan
 * las mismas columnas; todas son opcionales en la base (un evento o una cotización
 * puede no tener fecha u hora todavía).
 */
interface Logistica {
  date: string | null;
  hour: string | null;
  event_type: string | null;
  address: string | null;
  /** Lugar escrito a mano cuando la sede no está registrada (venue_id nulo). */
  venue_nombre_manual: string | null;
  venue_direccion_manual: string | null;
  venue: { name: string; city: string | null } | null;
  client: { name: string; email: string | null; phone: string | null } | null;
  transportation: { city: string } | null;
}

/** public.quote: además de la logística, lo que se cotizó y los datos que dio quien la pidió. */
interface FilaCotizacion extends Logistica {
  total: number | string;
  /** Datos del cliente propios de esta cotización (el cliente de public.users se comparte por correo). */
  cliente_nombre?: string | null;
  cliente_telefono?: string | null;
  cliente_documento?: string | null;
}

/** public.events: estado del evento (confirmación, pagos, contrato) y su cotización. */
interface FilaEvento extends Logistica {
  id: number;
  confirmed: boolean;
  initial_payment: boolean;
  total_paid: number | string;
  contrato_enviado_en: string | null;
  contrato_firmado_subido_en: string | null;
  updated_at: string | null;
  quote: FilaCotizacion | null;
  /** estado_respuesta: null = asignado a mano; PENDIENTE/CONFIRMADO/RECHAZADO = convocatoria por WhatsApp. */
  event_staff: { profile_id: string; estado_respuesta: string | null }[] | null;
}

// Columnas de logística que comparten events y quote (se piden juntas a la base).
const LOGISTICA = [
  "date, hour, event_type, address, venue_nombre_manual, venue_direccion_manual",
  "venue(name, city)",
  "client:users!client_id(name, email, phone)",
  "transportation(city)",
].join(", ");

// Columnas que se piden de un evento: su estado, su logística y los datos de su cotización.
const COLUMNAS = [
  "id, confirmed, initial_payment, total_paid",
  "contrato_enviado_en, contrato_firmado_subido_en, updated_at",
  LOGISTICA,
  `quote(total, cliente_nombre, cliente_telefono, cliente_documento, ${LOGISTICA})`,
  "event_staff(profile_id, estado_respuesta)",
].join(", ");

// Filas por página al leer de la base.
const POR_PAGINA = 200;

/**
 * Orden alfabético en español para todas las listas del menú de eventos: no
 * distingue mayúsculas ni tildes ("Ñ" va después de "N") y compara los números
 * por su valor (2 antes que 10). Se ordena aquí y no solo en la consulta porque
 * el orden del motor de la base depende de su collation.
 */
const ALFABETICO = new Intl.Collator("es", { sensitivity: "base", numeric: true });

/**
 * Nombres de los usuarios indicados, leídos de auth.users (Admin API): public.profiles
 * ya no guarda el nombre. Sin nombre en los metadatos se usa la parte local del correo.
 * Solo recorre las páginas necesarias y no llama a la API si no hay personal asignado.
 */
async function nombresPorPerfil(supabase: SupabaseClient, ids: string[]): Promise<Map<string, string>> {
  const buscados = new Set(ids);
  const nombres = new Map<string, string>();
  if (buscados.size === 0) return nombres;

  for (let page = 1; ; page++) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: POR_PAGINA });
    if (error) throw error;
    for (const u of data.users) {
      if (buscados.has(u.id)) nombres.set(u.id, nombreDeUsuario(u) ?? u.email?.split("@")[0] ?? "Sin nombre");
    }
    if (nombres.size === buscados.size || data.users.length < POR_PAGINA) break;
  }
  return nombres;
}

/**
 * Personal asignado al evento: las filas de event_staff hechas a mano (sin respuesta) y las
 * convocatorias de WhatsApp confirmadas. Una convocatoria pendiente o rechazada no es asignación.
 */
const personalAsignado = (f: FilaEvento): { profile_id: string }[] =>
  (f.event_staff ?? []).filter((s) => s.estado_respuesta === null || s.estado_respuesta === "CONFIRMADO");

// Ids de todo el personal asignado a una lista de eventos (para buscar sus nombres de una vez).
const idsDelPersonal = (filas: FilaEvento[]): string[] =>
  filas.flatMap((f) => personalAsignado(f).map((s) => s.profile_id));

// Los datos de logística de un evento ya unificados.
type DatosEvento = Pick<
  Evento,
  "fecha" | "hora" | "tipo" | "lugar" | "ciudad" | "direccion" | "cliente" | "transporte"
>;

/**
 * Cuándo, dónde y para quién es el evento. Cada dato sale del propio evento y, si
 * falta ahí, de su cotización: el evento tiene su logística desde que se confirma y
 * antes (o en eventos anteriores) solo la tiene la cotización.
 */
function datosDelEvento(f: Logistica & { quote: Logistica | null }): DatosEvento {
  const fuentes = f.quote ? [f, f.quote] : [f];
  const primero = <T>(leer: (l: Logistica) => T | null | undefined): T | null => {
    for (const l of fuentes) {
      const valor = leer(l);
      if (valor !== null && valor !== undefined && valor !== "") return valor;
    }
    return null;
  };
  const cliente = primero((l) => l.client);
  // Nombre y teléfono: los de la cotización (lo que dio esta persona); el cliente compartido
  // por correo solo sirve de respaldo para cotizaciones antiguas.
  const propios = f.quote as FilaCotizacion | null;
  return {
    fecha: primero((l) => l.date),
    hora: primero((l) => l.hour),
    tipo: primero((l) => l.event_type),
    lugar: primero((l) => l.venue?.name ?? l.venue_nombre_manual),
    ciudad: primero((l) => l.venue?.city),
    direccion: primero((l) => l.address ?? l.venue_direccion_manual),
    cliente: cliente
      ? {
          nombre: propios?.cliente_nombre || cliente.name,
          email: cliente.email,
          // El teléfono se guarda cifrado (ver cifrado.ts).
          telefono: descifrar(propios?.cliente_telefono || cliente.phone),
        }
      : null,
    transporte: primero((l) => l.transportation?.city),
  };
}

/**
 * Convierte la fila de la base en el Evento que usa la web.
 */
function aEvento(f: FilaEvento, nombrePorPerfil: Map<string, string>): Evento {
  return {
    id: f.id,
    ...datosDelEvento(f),
    total: f.quote ? Number(f.quote.total) : null,
    totalPagado: Number(f.total_paid),
    confirmado: f.confirmed,
    pagoInicial: f.initial_payment,
    firmado: f.contrato_firmado_subido_en !== null,
    contratoEnviadoEn: f.contrato_enviado_en,
    actualizadoEn: f.updated_at ?? null,
    personal: personalAsignado(f)
      .map((s) => nombrePorPerfil.get(s.profile_id) ?? "Sin nombre")
      .sort((a, b) => ALFABETICO.compare(a, b)),
  };
}

/** Orden cronológico; los eventos sin fecha van al final y, en un mismo día, los sin hora. */
const claveDeOrden = (e: Evento): string => `${e.fecha ?? "9999-99-99"} ${e.hora ?? "99:99:99"}`;

/**
 * Solo lectura. Devuelve todos los eventos, también los pasados y los que todavía no
 * tienen fecha: el menú de eventos decide qué mostrar con su filtro de fechas, que
 * arranca en el día de hoy.
 *
 * - public.events + public.quote (+ venue, users, transportation) -> datos del evento
 * - public.event_staff + auth.users (Admin API)                   -> personal asignado y su nombre
 *
 * Fecha y hora salen del evento o, si faltan, de su cotización; el orden cronológico
 * se aplica aquí. Ningún evento se descarta por falta de datos: el navegador decide
 * cómo mostrar los que no tienen fecha u hora.
 * - public.events (+ venue, users, transportation, quote) -> datos del evento
 * - public.event_staff + auth.users (Admin API)           -> personal asignado y su nombre
 *
 * Los eventos salen en orden alfabético por tipo; a igual tipo conservan el orden
 * por fecha y hora de la consulta (Array.sort es estable).
 */
export async function listarEventos(supabase: SupabaseClient): Promise<{ eventos: Evento[] }> {
  const eventosRes = await supabase.from("events").select(COLUMNAS);
  if (eventosRes.error) throw eventosRes.error;

  const filas = eventosRes.data as unknown as FilaEvento[];
  const nombrePorPerfil = await nombresPorPerfil(supabase, idsDelPersonal(filas));
  const eventos = filas.map((f) => aEvento(f, nombrePorPerfil));
  eventos.sort((a, b) => claveDeOrden(a).localeCompare(claveDeOrden(b)));
  return { eventos };
}

/**
 * Solo lectura. Todos los eventos confirmados (events.confirmed = true), sin importar
 * su fecha: un evento ya realizado puede seguir debiendo dinero. Lo usa el menú de Pagos.
 */
export async function listarEventosConfirmados(supabase: SupabaseClient): Promise<Evento[]> {
  const eventosRes = await supabase.from("events").select(COLUMNAS).eq("confirmed", true);
  if (eventosRes.error) throw eventosRes.error;

  const filas = eventosRes.data as unknown as FilaEvento[];
  const nombrePorPerfil = await nombresPorPerfil(supabase, idsDelPersonal(filas));
  const eventos = filas.map((f) => aEvento(f, nombrePorPerfil));
  eventos.sort((a, b) => claveDeOrden(a).localeCompare(claveDeOrden(b)));
  return eventos;
}

export async function cargarEvento(supabase: SupabaseClient, id: number): Promise<Evento> {
  const eventoRes = await supabase.from("events").select(COLUMNAS).eq("id", id).single();
  if (eventoRes.error) throw eventoRes.error;

  const fila = eventoRes.data as unknown as FilaEvento;
  const nombrePorPerfil = await nombresPorPerfil(supabase, idsDelPersonal([fila]));
  return aEvento(fila, nombrePorPerfil);
}

// ---------------------------------------------------------------------------
// Elementos del evento
// ---------------------------------------------------------------------------

/** Un elemento cotizado para el evento (public.quote_items), sin precios. */
export interface ElementoEvento {
  /** Categoría del elemento (inventory.type). */
  tipo: string;
  nombre: string;
  descripcion: string;
  cantidad: number;
  nota: string | null;
}

interface FilaElemento {
  quantity: number;
  nota: string | null;
  inventory_variants: {
    simple_description: string | null;
    detailed_description: string | null;
    inventory: { type: string } | null;
  } | null;
}

/**
 * Solo lectura. Lo que lleva el evento según su cotización, por categoría y nombre.
 * Son los elementos cotizados, no unidades físicas: ningún flujo asigna todavía stock a un evento.
 */
export async function listarElementosEvento(
  supabase: SupabaseClient,
  id: unknown,
): Promise<{ elementos: ElementoEvento[] }> {
  const eventoId = idOpcional(id, "El evento");
  if (eventoId === null) throw new ErrorEvento("El evento no es válido.");

  const eventoRes = await supabase.from("events").select("quote_id").eq("id", eventoId).maybeSingle();
  if (eventoRes.error) throw eventoRes.error;
  if (!eventoRes.data) throw new ErrorEvento("El evento no existe.", 404);

  const { data, error } = await supabase
    .from("quote_items")
    .select("quantity, nota, inventory_variants(simple_description, detailed_description, inventory(type))")
    .eq("quote_id", eventoRes.data.quote_id);
  if (error) throw error;

  const elementos = (data as unknown as FilaElemento[]).map((f) => ({
    tipo: f.inventory_variants?.inventory?.type ?? "Sin categoría",
    nombre: f.inventory_variants?.simple_description ?? "Sin nombre",
    descripcion: f.inventory_variants?.detailed_description ?? "",
    cantidad: f.quantity,
    nota: f.nota,
  }));
  elementos.sort((a, b) => ALFABETICO.compare(a.tipo, b.tipo) || ALFABETICO.compare(a.nombre, b.nombre));
  return { elementos };
}

// ---------------------------------------------------------------------------
// Creación de eventos
// ---------------------------------------------------------------------------

// Una sede que se puede elegir al crear un evento.
export interface SedeEvento {
  id: number;
  nombre: string;
  ciudad: string | null;
}

// Un transporte (ciudad y precio) que se puede elegir al crear un evento.
export interface TransporteEvento {
  id: number;
  ciudad: string;
  precio: number;
}

// Opciones del formulario de nuevo evento.
export interface OpcionesEvento {
  sedes: SedeEvento[];
  transportes: TransporteEvento[];
}

/**
 * Un servicio elegido del catálogo de la cotización. Se identifica por la
 * categoría (inventory.type = data-tag del cotizador) y el nombre del ítem
 * (inventory_variants.simple_description), que es lo que ve el cotizador.
 */
export interface ItemCotizacionEvento {
  /** Id de inventory_variants; si viene, tiene prioridad sobre tag + nombre. */
  variantId?: number;
  tag: string;
  nombre: string;
  cantidad: number;
  /** quote_items.nota (opcional). */
  nota?: string;
}

// Datos que manda el formulario de nuevo evento.
export interface NuevoEvento {
  tipo: string;
  /** YYYY-MM-DD */
  fecha: string;
  /** HH:MM */
  hora: string;
  /** Sede registrada (public.venue). Si falta, `lugarManual` es obligatorio. */
  venueId?: number | null;
  lugarManual?: string;
  direccionLugarManual?: string;
  /** address (events y quote) */
  direccion?: string;
  transporteId?: number | null;
  cliente: {
    nombre: string;
    email: string;
    telefono?: string;
    documento?: string;
  };
  /** Servicios de la cotización que se crea junto con el evento (mínimo uno). */
  items: ItemCotizacionEvento[];
  confirmado?: boolean;
}

/** Error con código HTTP sugerido, para que la API responda con el estado correcto. */
export class ErrorEvento extends Error {
  constructor(
    message: string,
    readonly status: number = 400,
  ) {
    super(message);
  }
}

// Límites y formatos que se validan antes de tocar la base.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const HORA_RE = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;
const MAX_ITEMS = 200;
const MAX_CANTIDAD = 999;
// Códigos de error de Postgres que se reconocen: P0001 es una regla de negocio de la base (p. ej.
// fecha demasiado lejana) y 23505 es un valor repetido.
const CODIGO_EXCEPCION_TRIGGER = "P0001"; // RAISE EXCEPTION en la base de datos
const CODIGO_DUPLICADO = "23505";

/**
 * Texto recortado (vacío si no es texto); lanza ErrorEvento si supera `max` caracteres.
 */
function texto(valor: unknown, max: number, campo: string): string {
  const limpio = typeof valor === "string" ? valor.trim() : "";
  if (limpio.length > max) throw new ErrorEvento(`${campo} no puede superar los ${max} caracteres.`);
  return limpio;
}

/**
 * Fecha real en formato AAAA-MM-DD.
 */
function fechaValida(valor: unknown): string {
  const fecha = typeof valor === "string" ? valor : "";
  const d = new Date(`${fecha}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== fecha) {
    throw new ErrorEvento("La fecha del evento no es válida.");
  }
  return fecha;
}

/**
 * Hora válida en formato HH:MM (o HH:MM:SS); lanza ErrorEvento si no lo es.
 */
function horaValida(valor: unknown): string {
  const hora = typeof valor === "string" ? valor : "";
  if (!HORA_RE.test(hora)) throw new ErrorEvento("La hora del evento no es válida.");
  return hora;
}

// Resultado de validarFechaEvento: si la fecha se puede usar y, si no, por qué.
export interface ValidacionFecha {
  valida: boolean;
  /** Última fecha aceptada (YYYY-MM-DD); null si la base no define un límite. */
  fechaMaxima: string | null;
  /** Por qué no se acepta: fecha demasiado lejana o solape con otro evento; null si es válida. */
  motivo: "fecha" | "solape" | null;
  /** Qué hacer cuando no se acepta; null si es válida. */
  mensaje: string | null;
}

// Hora en formato legible en español (7:30 p. m.).
const formatearHora = (hora: string): string => {
  const [h = "0", m = "0"] = hora.split(":");
  return new Date(2000, 0, 1, Number(h), Number(m)).toLocaleTimeString("es-CO", { hour: "numeric", minute: "2-digit" });
};

/**
 * Mensaje de solape si ya hay un evento a esa fecha y hora, o null si está libre.
 * Los eventos no guardan duración, así que dos eventos se solapan cuando empiezan
 * a la misma hora del mismo día. La cotización no entra en esta regla: solo el evento.
 */
async function mensajeDeSolape(supabase: SupabaseClient, fecha: string, hora: string): Promise<string | null> {
  // La fecha puede estar en el evento o solo en su cotización, así que se comparan en código.
  const { data, error } = await supabase.from("events").select(`id, ${LOGISTICA}, quote(${LOGISTICA})`);
  if (error) throw error;

  const existente = (data as unknown as (Logistica & { quote: Logistica | null })[])
    .map(datosDelEvento)
    .find((d) => d.fecha === fecha && d.hora?.slice(0, 5) === hora.slice(0, 5));
  if (!existente) return null;

  const detalle = [existente.tipo, existente.lugar].filter(Boolean).join(" · ");
  return (
    `Ya hay un evento a las ${formatearHora(hora)}${detalle ? ` (${detalle})` : ""}. ` +
    "Los eventos no pueden solaparse: elige otra hora u otra fecha."
  );
}

/**
 * Comprueba si se puede crear un evento en esa fecha (y hora, si se indica).
 *
 * - Fecha: regla de la base (trigger max_date_validation): un evento no puede
 *   quedar a más de config.fecha_maxima_separacion_evento días desde hoy. "Hoy" es
 *   la fecha UTC, igual que CURRENT_DATE en Supabase. La base sigue siendo la
 *   autoridad: esta comprobación solo avisa antes de tiempo.
 * - Solape: un evento no puede empezar a la misma fecha y hora que otro.
 */
export async function validarFechaEvento(
  supabase: SupabaseClient,
  fecha: unknown,
  hora?: unknown,
): Promise<ValidacionFecha> {
  const fechaEvento = fechaValida(fecha);
  const horaEvento = hora === undefined || hora === "" ? null : horaValida(hora);
  const { data, error } = await supabase
    .from("config")
    .select("value")
    .eq("key", "fecha_maxima_separacion_evento")
    .maybeSingle();
  if (error) throw error;

  let fechaMaxima: string | null = null;
  const dias = Number.parseInt(String(data?.value ?? ""), 10);
  if (Number.isFinite(dias)) {
    const hoy = new Date();
    const limite = new Date(Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth(), hoy.getUTCDate() + dias));
    fechaMaxima = limite.toISOString().slice(0, 10);
    if (fechaEvento > fechaMaxima) {
      const legible = limite.toLocaleDateString("es-CO", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
      return {
        valida: false,
        fechaMaxima,
        motivo: "fecha",
        mensaje:
          `La fecha del evento no puede ser mayor a ${dias} días a partir de hoy. ` +
          `La fecha máxima aceptada es el ${legible}. Elige una fecha igual o anterior.`,
      };
    }
  }

  if (horaEvento !== null) {
    const solape = await mensajeDeSolape(supabase, fechaEvento, horaEvento);
    if (solape) return { valida: false, fechaMaxima, motivo: "solape", mensaje: solape };
  }
  return { valida: true, fechaMaxima, motivo: null, mensaje: null };
}

/**
 * Identificador entero positivo, o null si viene vacío.
 */
function idOpcional(valor: unknown, campo: string): number | null {
  if (valor === undefined || valor === null || valor === "") return null;
  const n = Number(valor);
  if (!Number.isInteger(n) || n <= 0) throw new ErrorEvento(`${campo} no es válido.`);
  return n;
}

/**
 * Lanza ErrorEvento si la sede o el transporte indicado no existe.
 */
async function existeFila(supabase: SupabaseClient, tabla: "venue" | "transportation", id: number, nombre: string) {
  const { data, error } = await supabase.from(tabla).select("id").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!data) throw new ErrorEvento(`${nombre} no existe.`);
}

/**
 * Sedes y transportes que se pueden elegir al crear un evento, en orden
 * alfabético: las sedes por el nombre que se muestra (y la ciudad si se repite)
 * y los transportes por ciudad.
 */
export async function listarOpcionesEvento(supabase: SupabaseClient): Promise<OpcionesEvento> {
  const [sedesRes, transportesRes] = await Promise.all([
    supabase.from("venue").select("id, name, city").order("name").order("city"),
    supabase.from("transportation").select("id, city, price").order("city"),
  ]);
  if (sedesRes.error) throw sedesRes.error;
  if (transportesRes.error) throw transportesRes.error;
  return {
    sedes: sedesRes.data
      .map((s) => ({
        id: s.id as number,
        nombre: s.name as string,
        ciudad: (s.city as string | null) ?? null,
      }))
      .sort((a, b) => ALFABETICO.compare(a.nombre, b.nombre) || ALFABETICO.compare(a.ciudad ?? "", b.ciudad ?? "")),
    transportes: transportesRes.data
      .map((t) => ({
        id: t.id as number,
        ciudad: t.city as string,
        precio: Number(t.price),
      }))
      .sort((a, b) => ALFABETICO.compare(a.ciudad, b.ciudad)),
  };
}

// Un servicio ya identificado en el catálogo, con su precio vigente.
interface ItemResuelto {
  varianteId: number;
  cantidad: number;
  /** Precio unitario vigente en "PriceVariants". */
  precio: number;
  nota: string | null;
}

// Largo máximo de la nota de un servicio.
const MAX_NOTA = 500;

// Filas de catálogo y de precios que se leen para resolver los servicios.
interface FilaVariante {
  id: number;
  simple_description: string;
  inventory: { type: string } | null;
}

interface FilaTramo {
  id_variant: number;
  quantity: number;
  price: number | string;
}

/**
 * Convierte los servicios elegidos (categoría + nombre) en variantes del
 * catálogo de la base, con su precio actual. Los precios que importan son los
 * de la base, no los que mostró el navegador.
 */
async function resolverItems(supabase: SupabaseClient, items: unknown): Promise<ItemResuelto[]> {
  if (!Array.isArray(items) || items.length === 0) {
    throw new ErrorEvento("Selecciona al menos un servicio para la cotización.");
  }
  if (items.length > MAX_ITEMS) throw new ErrorEvento("La cotización tiene demasiados servicios.");

  const { data, error } = await supabase
    .from("inventory_variants")
    .select("id, simple_description, inventory(type)");
  if (error) throw error;

  // El precio vive en "PriceVariants": un tramo exacto para (variante, cantidad) ya es el
  // precio TOTAL de ese tramo; sin tramo exacto se usa el tramo base (quantity=1) por unidad.
  const tramos = await supabase.from("PriceVariants").select("id_variant, quantity, price");
  if (tramos.error) throw tramos.error;
  const tramosPorVariante = new Map<number, FilaTramo[]>();
  for (const t of tramos.data as FilaTramo[]) {
    const lista = tramosPorVariante.get(t.id_variant) ?? [];
    lista.push(t);
    tramosPorVariante.set(t.id_variant, lista);
  }
  const precioUnitario = (varianteId: number, cantidad: number): number => {
    const lista = tramosPorVariante.get(varianteId) ?? [];
    const exacto = lista.find((t) => Number(t.quantity) === cantidad);
    if (exacto) return Number(exacto.price) / cantidad;
    return Number(lista.find((t) => Number(t.quantity) === 1)?.price ?? 0);
  };

  const variantes = new Map<string, { id: number }>();
  const variantesPorId = new Map<number, { id: number }>();
  for (const v of data as unknown as FilaVariante[]) {
    variantes.set(`${v.inventory?.type}||${v.simple_description}`, { id: v.id });
    variantesPorId.set(v.id, { id: v.id });
  }

  // Si un mismo servicio llega dos veces, se suman las cantidades.
  const porVariante = new Map<number, ItemResuelto>();
  for (const item of items as Partial<ItemCotizacionEvento>[]) {
    const tag = typeof item?.tag === "string" ? item.tag : "";
    const nombre = typeof item?.nombre === "string" ? item.nombre : "";
    const cantidad = Number(item?.cantidad);
    if (!Number.isInteger(cantidad) || cantidad < 1 || cantidad > MAX_CANTIDAD) {
      throw new ErrorEvento(`La cantidad de "${nombre}" no es válida.`);
    }
    // El cotizador manda variantId; se mantiene (categoría + nombre) como alternativa.
    const variante = typeof item?.variantId === "number"
      ? variantesPorId.get(item.variantId)
      : variantes.get(`${tag}||${nombre}`);
    if (!variante) {
      throw new ErrorEvento(`"${nombre}" ya no está en el catálogo. Recarga la página e intenta de nuevo.`);
    }
    const nota = texto(item?.nota, MAX_NOTA, `La nota de "${nombre}"`);
    const previo = porVariante.get(variante.id);
    const total = (previo?.cantidad ?? 0) + cantidad;
    if (total > MAX_CANTIDAD) throw new ErrorEvento(`La cantidad de "${nombre}" no es válida.`);
    porVariante.set(variante.id, {
      varianteId: variante.id,
      cantidad: total,
      precio: precioUnitario(variante.id, total),
      nota: previo?.nota || nota || null,
    });
  }
  return [...porVariante.values()];
}

/** Devuelve el cliente con ese correo (public.users) o lo crea si no existe. */
async function obtenerCliente(
  supabase: SupabaseClient,
  cliente: { nombre: string; email: string; telefono: string; documento: string },
): Promise<{ id: number; creado: boolean }> {
  const buscar = async () => {
    const { data, error } = await supabase.from("users").select("id").eq("email", cliente.email).maybeSingle();
    if (error) throw error;
    return data ? (data.id as number) : null;
  };

  const existente = await buscar();
  if (existente !== null) return { id: existente, creado: false };

  const { data, error } = await supabase
    .from("users")
    .insert({
      email: cliente.email,
      name: cliente.nombre,
      phone: cifrar(cliente.telefono || null),
      documento: cifrar(cliente.documento || null),
    })
    .select("id")
    .single();
  if (error) {
    // Otro proceso lo creó entre la búsqueda y el insert.
    if (error.code === CODIGO_DUPLICADO) {
      const id = await buscar();
      if (id !== null) return { id, creado: false };
    }
    throw error;
  }
  return { id: data.id as number, creado: true };
}

/**
 * Crea un evento nuevo. events.quote_id es obligatorio y único, así que cada
 * evento lleva su propia cotización (public.quote) con sus servicios
 * (public.quote_items); el total sale de esos servicios. Los datos del evento
 * (fecha, hora, tipo, lugar, dirección, cliente y transporte) se guardan en las dos
 * tablas: la cotización los conserva y el evento los hereda al crearse. Así la
 * regla de fecha máxima de la base (trigger sobre events.date) también se aplica.
 * Al crearlo no se asigna ningún pago: events.total_paid empieza en 0 y sube con
 * las transacciones.
 *
 * La cotización no depende de nada del inventario: ni del stock en bodega ni de la
 * disponibilidad de los elementos. La única restricción es del evento: no puede
 * solaparse con otro (misma fecha y hora).
 *
 * Supabase no ofrece transacciones desde el cliente: si un paso falla, se
 * borran la cotización (el evento y los servicios caen en cascada) y el cliente
 * creado, para no dejar filas huérfanas.
 */
export async function crearEvento(supabase: SupabaseClient, datos: NuevoEvento): Promise<Evento> {
  const tipo = texto(datos?.tipo, 100, "El tipo de evento");
  if (!tipo) throw new ErrorEvento("El tipo de evento es obligatorio.");
  const fecha = fechaValida(datos.fecha);
  const hora = horaValida(datos.hora);
  const validacion = await validarFechaEvento(supabase, fecha, hora);
  if (!validacion.valida) {
    throw new ErrorEvento(
      validacion.mensaje ?? "La fecha del evento no es aceptada.",
      validacion.motivo === "solape" ? 409 : 400,
    );
  }

  const venueId = idOpcional(datos.venueId, "La sede");
  const lugarManual = texto(datos.lugarManual, 255, "El nombre del lugar");
  const direccionLugarManual = texto(datos.direccionLugarManual, 255, "La dirección del lugar");
  if (venueId === null && !lugarManual) throw new ErrorEvento("Indica la sede o escribe el nombre del lugar.");
  const direccion = texto(datos.direccion, 255, "La dirección");
  const transporteId = idOpcional(datos.transporteId, "El transporte");

  const nombre = capitalizarNombre(texto(datos.cliente?.nombre, 100, "El nombre del cliente"));
  if (!nombre) throw new ErrorEvento("El nombre del cliente es obligatorio.");
  const email = texto(datos.cliente?.email, 150, "El correo del cliente").toLowerCase();
  if (!EMAIL_RE.test(email)) throw new ErrorEvento("El correo del cliente no es válido.");
  const telefono = texto(datos.cliente?.telefono, 30, "El teléfono del cliente");
  const documento = texto(datos.cliente?.documento, 50, "El documento del cliente");
  if (telefono && !esTelefonoValido(telefono)) throw new ErrorEvento(MENSAJE_TELEFONO);
  if (documento && !esDocumentoValido(documento)) throw new ErrorEvento(MENSAJE_DOCUMENTO);

  const items = await resolverItems(supabase, datos.items);
  const totalEsperado = Math.round(items.reduce((suma, i) => suma + i.precio * i.cantidad, 0) * 100) / 100;

  if (venueId !== null) await existeFila(supabase, "venue", venueId, "La sede");
  if (transporteId !== null) await existeFila(supabase, "transportation", transporteId, "El transporte");

  const cliente = await obtenerCliente(supabase, { nombre, email, telefono, documento });
  let quoteId: number | null = null;
  const deshacer = async () => {
    // Si la cotización existe, borrarla elimina también el evento y sus servicios.
    if (quoteId !== null) await supabase.from("quote").delete().eq("id", quoteId);
    if (cliente.creado) await supabase.from("users").delete().eq("id", cliente.id);
  };

  try {
    // events y quote usan los mismos nombres de columna para esta información.
    const logistica = {
      client_id: cliente.id,
      event_type: tipo,
      transportation_id: transporteId,
      date: fecha,
      hour: hora,
      address: direccion || null,
      venue_id: venueId,
      venue_nombre_manual: venueId === null ? lugarManual : null,
      venue_direccion_manual: venueId === null ? direccionLugarManual || null : null,
    };

    const quote = await supabase
      .from("quote")
      .insert({
        ...logistica,
        cliente_nombre: nombre,
        cliente_telefono: cifrar(telefono || null),
        cliente_documento: cifrar(documento || null),
      })
      .select("id")
      .single();
    if (quote.error) throw quote.error;
    quoteId = quote.data.id as number;

    const evento = await supabase
      .from("events")
      .insert({ quote_id: quoteId, confirmed: datos.confirmado === true, ...logistica })
      .select("id")
      .single();
    if (evento.error) throw evento.error;

    const servicios = await supabase
      .from("quote_items")
      .insert(
        items.map((i) => ({ quote_id: quoteId, variant_id: i.varianteId, quantity: i.cantidad, nota: i.nota })),
      );
    if (servicios.error) throw servicios.error;

    // Un trigger de la base suma cada servicio al total de la cotización. Si el
    // total no coincide con la suma de los precios vigentes, se corrige.
    const total = await supabase.from("quote").select("total").eq("id", quoteId).single();
    if (total.error) throw total.error;
    if (Number(total.data.total) !== totalEsperado) {
      const ajuste = await supabase.from("quote").update({ total: totalEsperado }).eq("id", quoteId);
      if (ajuste.error) throw ajuste.error;
    }

    return await cargarEvento(supabase, evento.data.id as number);
  } catch (error) {
    await deshacer();
    // Las reglas de la base de datos (p. ej. fecha máxima) traen un mensaje legible.
    if ((error as { code?: string }).code === CODIGO_EXCEPCION_TRIGGER) {
      throw new ErrorEvento((error as Error).message);
    }
    throw error;
  }
}
