// Cotizaciones (/api/cotizaciones): desde que el cliente la guarda en la página pública hasta que
// el evento queda definitivo.
//
// Recorrido de una cotización y quién actúa en cada paso:
//   recibida / en_revision -> Maritza (administradora) revisa y edita servicios y datos
//   finalizada             -> Maritza la finaliza: se crea el evento
//   contrato_enviado       -> Mariana (secretaria) genera y envía el contrato (ver contratos.routes.ts)
//   programada             -> Maritza sube el contrato firmado y deja el evento definitivo
//
// El estado no se guarda en una sola columna: se deduce de quote + events (ver derivarEstado).

import { Router } from 'express';
import { esDocumentoValido, esTelefonoValido, MENSAJE_DOCUMENTO, MENSAJE_TELEFONO } from '@my-app/db/contacto';
import { capitalizarNombre } from '@my-app/db/nombres';
import { cifrar, descifrarCampos } from '@my-app/db/cifrado';
import { pool } from '../db';
import { requireAuth, requireRole } from '../auth';
import { asyncHandler } from '../asyncHandler';
import { enviarCorreo } from '../mailer';
import { generarCotizacionPdfBuffer, type ItemCotizacionPdf } from '../pdf/cotizacionPdf';
import { esCorreoValido, limpiarTexto, LIMITES, normalizarCotizacion, normalizarExtras, normalizarItems } from '../cotizacionEntrada';
import { ESTADOS_VALIDOS, derivarEstado, type EstadoCotizacion } from '../estadoCotizacion';
import { JOIN_SEDE_SQL, LUGAR_SQL } from '../lugarEvento';
import { numeroReferencia } from '../referencia';
import { limiteCotizar, limitePanel } from '../limitador';

// La secretaria solo puede ver cotizaciones que ya pasaron por "finalizada" en adelante;
// nunca las que Maritza todavía está revisando.
const ESTADOS_VISIBLES_SECRETARIA: EstadoCotizacion[] = ['finalizada', 'contrato_enviado', 'programada'];

// Traduce cada estado "virtual" (no existe como columna única) a la condición SQL que lo
// identifica a partir de quote + events, usando los alias q/e. Debe decir lo mismo que derivarEstado():
// con evento, "confirmado" gana sobre todo (programada); si no, un contrato enviado la deja en
// contrato_enviado; y si no, finalizada. Así un evento aparece en una sola lista y con su etiqueta real.
const CONDICION_SQL: Record<EstadoCotizacion, string> = {
    recibida: "q.estado = 'recibida' and e.id is null",
    en_revision: "q.estado = 'en_revision' and e.id is null",
    finalizada: 'e.id is not null and e.contrato_enviado_en is null and e.confirmed = false',
    contrato_enviado: 'e.id is not null and e.contrato_enviado_en is not null and e.confirmed = false',
    programada: 'e.confirmed = true',
    cancelada: "q.estado = 'cancelada'"
};

// Consulta base de una cotización con su evento, su sede y su cliente. La logística (tipo, fecha, sede,
// transporte) es siempre la de la cotización, también cuando ya es un evento (ver lugarEvento.ts); del
// evento solo se leen su estado y su contrato. Nombre, teléfono y documento salen de la propia
// cotización y solo si faltan (cotizaciones antiguas) del cliente.
//
// El total es la suma de sus partes, guardadas en la base (Fase 3, migración 20261203160000): el precio
// de cada servicio (quote_items.precio), el del transporte (transporte_precio), los elementos adicionales
// y un ajuste con lo que el total tenga y sus partes no expliquen (las cotizaciones de octubre sin
// servicios guardados). Lo mantienen los triggers de la base; aquí nunca se fija a mano.
const SELECT_BASE = `
    select
        q.id,
        q.total,
        q.transporte_precio,
        q.ajuste_total,
        q.precio_cambiado_en,
        q.created_at,
        q.estado as quote_estado,
        q.event_type,
        q.date as fecha_evento,
        q.venue_id,
        q.transportation_id,
        q.venue_nombre_manual,
        q.venue_direccion_manual,
        q.client_id,
        coalesce(q.cliente_nombre, u.name) as cliente_nombre,
        u.email as cliente_correo,
        coalesce(q.cliente_telefono, u.phone) as cliente_telefono,
        coalesce(q.cliente_documento, u.documento) as cliente_documento,
        ${LUGAR_SQL} as lugar,
        e.id as event_id,
        e.confirmed,
        e.contrato_enviado_en,
        e.contrato_firmado_nombre
    from quote q
    left join users u on u.id = q.client_id
    left join events e on e.quote_id = q.id
    ${JOIN_SEDE_SQL}
`;

// Fila que devuelve SELECT_BASE (nombres de la base en snake_case).
interface FilaCotizacion {
    id: number;
    total: string;
    transporte_precio: string;
    /** Lo que el total tiene y sus partes no explican (0 si cuadra). */
    ajuste_total: string;
    /** Desde cuándo hay un cambio de precio del catálogo sin revisar (null si no hay). */
    precio_cambiado_en: string | null;
    created_at: string;
    quote_estado: EstadoCotizacion;
    event_type: string | null;
    fecha_evento: string | null;
    venue_id: number | null;
    transportation_id: number | null;
    venue_nombre_manual: string | null;
    venue_direccion_manual: string | null;
    client_id: number | null;
    cliente_nombre: string | null;
    cliente_correo: string | null;
    cliente_telefono: string | null;
    cliente_documento: string | null;
    /** Sede registrada o lugar escrito a mano (LUGAR_SQL). */
    lugar: string | null;
    event_id: number | null;
    confirmed: boolean | null;
    contrato_enviado_en: string | null;
    contrato_firmado_nombre: string | null;
}

// Un servicio guardado en una cotización, ya con su precio por unidad calculado.
interface ItemGuardado {
    variantId: number;
    cantidad: number;
    tag: string;
    nombre: string;
    descripcion: string;
    precioUnit: number;
    nota: string | null;
}

// Un elemento adicional guardado (quote_extra_items): no sale de la bodega, se alquila o se consigue
// aparte. `proveedor` y `costoProveedor` son internos: solo los ve la administradora.
interface ExtraGuardado {
    id: number;
    tag: string;
    nombre: string;
    descripcion: string;
    cantidad: number;
    precioUnit: number;
    proveedor: string | null;
    costoProveedor: number | null;
    nota: string | null;
}

/**
 * Convierte la fila de la base al formato JSON que usa el frontend.
 */
function mapCotizacion(fila: FilaCotizacion, items: ItemGuardado[] = [], extras: ExtraGuardado[] = [], verCostos = false) {
    return {
        id: fila.id,
        numeroReferencia: numeroReferencia(fila.id, fila.created_at),
        clienteNombre: fila.cliente_nombre || '',
        clienteCorreo: fila.cliente_correo || '',
        clienteTelefono: fila.cliente_telefono || '',
        clienteDocumento: fila.cliente_documento,
        tipoEvento: fila.event_type,
        lugar: fila.lugar,
        venueId: fila.venue_id,
        venueNombreManual: fila.venue_nombre_manual,
        venueDireccionManual: fila.venue_direccion_manual,
        transportationId: fila.transportation_id,
        fechaEvento: fila.fecha_evento,
        total: Number(fila.total),
        transportePrecio: Number(fila.transporte_precio),
        ajusteTotal: Number(fila.ajuste_total),
        precioCambiadoEn: fila.precio_cambiado_en,
        estado: derivarEstado(fila),
        creadaEn: fila.created_at,
        items,
        // Los elementos adicionales viajan aparte de los servicios del catálogo. El proveedor y su costo
        // solo salen para quien puede verlos (la administradora).
        extras: extras.map((e) => ({
            id: e.id,
            tag: e.tag,
            nombre: e.nombre,
            descripcion: e.descripcion,
            cantidad: e.cantidad,
            precioUnit: e.precioUnit,
            nota: e.nota,
            ...(verCostos ? { proveedor: e.proveedor, costoProveedor: e.costoProveedor } : {})
        }))
    };
}

/**
 * Una cotización por id, o null si no existe.
 */
async function obtenerFilaCotizacion(id: string): Promise<FilaCotizacion | null> {
    const { rows } = await pool.query<FilaCotizacion>(`${SELECT_BASE} where q.id = $1`, [id]);
    return rows[0] ? descifrarFila(rows[0]) : null;
}

/** El teléfono y el documento del cliente se guardan cifrados (packages/db/src/cifrado.ts). */
const CAMPOS_CIFRADOS = ['cliente_telefono', 'cliente_documento'] as const;
const descifrarFila = (fila: FilaCotizacion): FilaCotizacion => descifrarCampos(fila, CAMPOS_CIFRADOS);

async function obtenerItems(quoteId: string | number): Promise<ItemGuardado[]> {
    // Cada línea guarda lo que se cobra por ella (quote_items.precio): el tramo exacto de "PriceVariants"
    // para esa cantidad o el precio por unidad por la cantidad. Es el precio con que se cotizó, o el del
    // último cambio del catálogo si la cotización no estaba en firme. Aquí se muestra por unidad.
    const { rows } = await pool.query(
        `select qi.variant_id, qi.quantity, qi.nota, qi.precio, iv.simple_description, iv.detailed_description, i.type
         from quote_items qi
         join inventory_variants iv on iv.id = qi.variant_id
         join inventory i on i.id = iv.inventory_id
         where qi.quote_id = $1
         order by i.type, iv.simple_description`,
        [quoteId]
    );
    return rows.map((r) => ({
        variantId: Number(r.variant_id),
        cantidad: r.quantity,
        tag: r.type,
        nombre: r.simple_description,
        descripcion: r.detailed_description || '',
        precioUnit: Number(r.precio) / r.quantity,
        nota: r.nota
    }));
}

/** Elementos adicionales (externos) de una cotización, en el orden en que se agregaron. */
async function obtenerExtras(quoteId: string | number): Promise<ExtraGuardado[]> {
    const { rows } = await pool.query(
        `select id, tag, name, description, quantity, unit_price, supplier, supplier_cost, nota
         from quote_extra_items
         where quote_id = $1
         order by id`,
        [quoteId]
    );
    return rows.map((r) => ({
        id: Number(r.id),
        tag: r.tag,
        nombre: r.name,
        descripcion: r.description || '',
        cantidad: r.quantity,
        precioUnit: Number(r.unit_price),
        proveedor: r.supplier,
        costoProveedor: r.supplier_cost === null ? null : Number(r.supplier_cost),
        nota: r.nota
    }));
}

/**
 * Cotización + servicios + elementos adicionales en paralelo: consultas independientes no tienen por qué
 * esperarse una a otra. Solo se usa en rutas de la administradora, por eso incluye proveedor y costo.
 */
async function cargarCotizacion(id: string | number) {
    const [fila, items, extras] = await Promise.all([obtenerFilaCotizacion(String(id)), obtenerItems(id), obtenerExtras(id)]);
    return fila ? mapCotizacion(fila, items, extras, true) : null;
}

/** Los elementos adicionales en el historial: sin proveedor ni costo, que son solo para la administradora. */
function resumenExtras(extras: ExtraGuardado[]) {
    return extras.map((e) => ({ externo: true, tag: e.tag, nombre: e.nombre, cantidad: e.cantidad, precioUnit: e.precioUnit }));
}

/**
 * Precio del transporte elegido (0 si no hay transporte).
 */
async function precioTransporte(transportationId: number | null): Promise<number> {
    if (!transportationId) return 0;
    const { rows } = await pool.query('select price from transportation where id = $1', [transportationId]);
    return rows[0] ? Number(rows[0].price) : 0;
}

export const cotizacionesRouter = Router();

// Público: lo usa el cotizador para guardar la cotización real.
// Cliente + cotización + servicios se guardan con UNA sola consulta: quien cotiza espera esta
// respuesta antes de bajar su PDF y cada viaje a la base cuesta ~0,25 s (antes eran 7 viajes,
// ~2 s). Al ser una sola sentencia SQL es atómica: si algo falla (p. ej. un servicio que ya no
// existe) no queda nada a medias.
cotizacionesRouter.post('/', limiteCotizar, asyncHandler(async (req, res) => {
    const entrada = normalizarCotizacion(req.body);
    if (!entrada.ok) return res.status(400).json({ status: 'error', message: entrada.message });
    const { cliente, items } = entrada.datos;

    // Sin servicios, la cotización solo es válida si el transporte elegido tiene precio.
    if (items.length === 0 && (await precioTransporte(entrada.datos.transportationId)) === 0) {
        return res.status(400).json({ status: 'error', message: 'La cotización no tiene servicios seleccionados' });
    }

    let quoteId: number;
    let creadaEn: string;
    try {
        // El cliente se identifica por su correo, pero esta ruta es pública y nadie comprueba que
        // quien lo escribe sea su dueño: si el correo ya existía, el cliente NO se modifica (ni
        // siquiera los datos vacíos, para que un tercero no pueda ponerle un teléfono o una cédula).
        // Lo que escribió esta persona queda guardado en la propia cotización.
        // El `do update` que no cambia nada solo sirve para que `returning id` devuelva el cliente.
        //
        // `total` arranca en solo el transporte (la base guarda su precio en transporte_precio): el
        // trigger update_total_quote de quote_items suma el precio de cada servicio al insertarlo, así
        // que el total de los servicios NUNCA se fija a mano — eso es lo que provocaba que total
        // quedara desincronizado (y hasta negativo) frente al constraint de la BD.
        const { rows } = await pool.query<{ id: string; created_at: string }>(
            `with cliente as (
                 insert into users (email, name, phone, documento) values ($1, $2, $3, $4)
                 on conflict (email) do update set email = users.email
                 returning id
             ), cotizacion as (
                 insert into quote (total, client_id, cliente_nombre, cliente_telefono, cliente_documento,
                                    event_type, venue_id, transportation_id, date, venue_nombre_manual, venue_direccion_manual)
                 select coalesce((select price from transportation where id = $9::bigint), 0), cliente.id, $2, $3, $4,
                        $5, $6::bigint, $9::bigint, $7::date, $8, $10
                 from cliente
                 returning id, created_at
             ), servicios as (
                 insert into quote_items (quote_id, variant_id, quantity, nota)
                 select cotizacion.id, s.variante, s.cantidad, s.nota
                 from cotizacion, unnest($11::bigint[], $12::int[], $13::text[]) as s(variante, cantidad, nota)
                 returning 1
             )
             select id, created_at from cotizacion`,
            [
                cliente.correo, cliente.nombre, cifrar(cliente.telefono), cifrar(cliente.documento),
                entrada.datos.tipoEvento, entrada.datos.venueId, entrada.datos.fechaEvento,
                entrada.datos.venueNombreManual, entrada.datos.transportationId, entrada.datos.venueDireccionManual,
                items.map((i) => i.variantId), items.map((i) => i.cantidad), items.map((i) => i.nota ?? null)
            ]
        );
        quoteId = Number(rows[0].id);
        creadaEn = rows[0].created_at;
    } catch (error) {
        // 23503: un servicio, sede o transporte que ya no existe en la base.
        if ((error as { code?: string }).code === '23503') {
            return res.status(400).json({ status: 'error', message: 'Alguno de los servicios elegidos ya no está disponible. Recarga la página e inténtalo de nuevo.' });
        }
        // 22003: el valor de un servicio (precio x cantidad) supera lo que el cálculo de totales de la base admite.
        if ((error as { code?: string }).code === '22003') {
            return res.status(400).json({ status: 'error', message: 'El valor de la cotización es demasiado alto. Reduce las cantidades e inténtalo de nuevo.' });
        }
        throw error;
    }

    // `nombreCliente` es el nombre tal como quedó guardado: el cotizador lo usa en su PDF y su Excel.
    res.status(201).json({ status: 'ok', id: quoteId, numeroReferencia: numeroReferencia(quoteId, creadaEn), nombreCliente: cliente.nombre });

    // El aviso a la jefa sale después de responder: quien cotiza no espera ni a la consulta del
    // total ni al correo.
    if (process.env.EMAIL_JEFE) {
        void avisarNuevaCotizacion(quoteId, creadaEn, cliente.nombre);
    }
}));

/**
 * Correo a la jefa avisando de una cotización nueva. Se llama sin esperar y no afecta al cliente si falla.
 */
async function avisarNuevaCotizacion(quoteId: number, creadaEn: string, nombreCliente: string): Promise<void> {
    try {
        const { rows } = await pool.query<{ total: string }>('select total from quote where id = $1', [quoteId]);
        const total = Number(rows[0]?.total || 0);
        await enviarCorreo({
            from: `"Planet Producciones" <${process.env.EMAIL_USER}>`,
            to: process.env.EMAIL_JEFE,
            subject: `Nueva cotización recibida: ${nombreCliente} (${numeroReferencia(quoteId, creadaEn)})`,
            text: `Se recibió una nueva cotización para revisar en el panel.\n\nCliente: ${nombreCliente}\nReferencia: ${numeroReferencia(quoteId, creadaEn)}\nTotal estimado: $ ${total.toLocaleString('es-CO')} COP\n\nIngresa a tu panel para revisarla.`
        });
    } catch (err) {
        console.error('Error enviando aviso de nueva cotización:', (err as Error).message);
    }
}

// Un id que no es un número (p. ej. /api/cotizaciones/abc) es simplemente una cotización que no existe:
// sin esto la consulta fallaba al convertirlo y el usuario veía un error 500.
cotizacionesRouter.param('id', (_req, res, next, valor) => {
    if (/^[0-9]{1,15}$/.test(String(valor))) return next();
    res.status(404).json({ status: 'error', message: 'Cotización no encontrada' });
});

cotizacionesRouter.use(limitePanel, requireAuth);

// Listado filtrable por estado (?estado=a,b). La secretaria solo recibe los estados que le corresponden.
cotizacionesRouter.get('/', requireRole('administrador', 'secretaria'), asyncHandler(async (req, res) => {
    const estadoParam = req.query.estado as string | undefined;
    let estados = estadoParam
        ? (estadoParam.split(',').map((e) => e.trim()).filter((e): e is EstadoCotizacion => (ESTADOS_VALIDOS as readonly string[]).includes(e)))
        : [...ESTADOS_VALIDOS];

    if (req.usuario!.rol === 'secretaria') {
        estados = estados.filter((e) => ESTADOS_VISIBLES_SECRETARIA.includes(e));
    }
    if (estados.length === 0) return res.json([]);

    const condicion = estados.map((e) => CONDICION_SQL[e]).join(' or ');
    const { rows } = await pool.query<FilaCotizacion>(`${SELECT_BASE} where ${condicion} order by q.created_at desc`);

    res.json(rows.map((f) => mapCotizacion(descifrarFila(f))));
}));

// Detalle de una cotización con sus servicios. La secretaria no puede abrir las que aún se revisan.
cotizacionesRouter.get('/:id', requireRole('administrador', 'secretaria'), asyncHandler(async (req, res) => {
    const [fila, items, extras] = await Promise.all([obtenerFilaCotizacion(req.params.id), obtenerItems(req.params.id), obtenerExtras(req.params.id)]);
    if (!fila) return res.status(404).json({ status: 'error', message: 'Cotización no encontrada' });

    const estado = derivarEstado(fila);
    if (req.usuario!.rol === 'secretaria' && !ESTADOS_VISIBLES_SECRETARIA.includes(estado)) {
        return res.status(403).json({ status: 'error', message: 'No tienes permiso para ver esta cotización' });
    }

    res.json(mapCotizacion(fila, items, extras, req.usuario!.rol === 'administrador'));
}));

cotizacionesRouter.put('/:id/items', requireRole('administrador'), asyncHandler(async (req, res) => {
    const items = normalizarItems((req.body as { items?: unknown }).items);
    if (items === null) {
        return res.status(400).json({ status: 'error', message: 'La lista de servicios no es válida' });
    }
    // Si no vienen `extras`, los elementos adicionales guardados no se tocan; si vienen, la lista reemplaza a la guardada.
    const extras = normalizarExtras((req.body as { extras?: unknown }).extras);
    if (extras === null) {
        return res.status(400).json({ status: 'error', message: 'La lista de elementos adicionales no es válida. Revisa el nombre, la cantidad y el precio de cada uno.' });
    }

    // Una cotización cuyo total no cuadra con sus partes (ajuste distinto de 0, como las de octubre sin
    // servicios guardados) no se edita sin que la administradora elija qué total queda: el guardado, que
    // ya incluía lo que se cobró, o el recalculado con los servicios elegidos (decisión del 3-dic).
    const totalElegido = (req.body as { total?: unknown }).total;
    if (totalElegido !== undefined && totalElegido !== 'guardado' && totalElegido !== 'recalculado') {
        return res.status(400).json({ status: 'error', message: 'El total elegido no es válido' });
    }

    const [fila, itemsAntes, extrasAntes] = await Promise.all([obtenerFilaCotizacion(req.params.id), obtenerItems(req.params.id), obtenerExtras(req.params.id)]);
    if (!fila) return res.status(404).json({ status: 'error', message: 'Cotización no encontrada' });
    if (Number(fila.ajuste_total) !== 0 && totalElegido === undefined) {
        return res.status(400).json({
            status: 'error',
            message: 'El total guardado de esta cotización no coincide con sus servicios. Elige si conservas el total guardado o usas el recalculado.'
        });
    }

    const nuevoEstado = fila.quote_estado === 'recibida' ? 'en_revision' : fila.quote_estado;

    // Todo o nada: antes los servicios se borraban y se insertaban por separado, y si la
    // inserción fallaba (p. ej. un servicio que ya no existe) la cotización se quedaba SIN servicios.
    // `quote.total` lo mantienen los triggers de la base con el precio guardado de cada línea: no se
    // recalcula ni se fija a mano aquí (ver nota en POST / más arriba).
    const db = await pool.connect();
    try {
        await db.query('begin');
        const { rows: [actual] } = await db.query<{ total: string; en_firme: boolean }>(
            'select total, public.cotizacion_congelada(id) as en_firme from quote where id = $1 for update',
            [fila.id]
        );
        // En firme (contrato enviado, evento definitivo, algún pago): los servicios que siguen con la misma
        // cantidad conservan el precio con que se cotizaron; los nuevos entran con el precio de hoy. Si no
        // está en firme, todos llevan el precio de hoy, que es el que ya tienen guardado.
        const preciosAntes = new Map<string, string>();
        if (actual.en_firme) {
            const { rows } = await db.query<{ variant_id: string; quantity: number; precio: string }>(
                'select variant_id, quantity, precio from quote_items where quote_id = $1',
                [fila.id]
            );
            for (const r of rows) preciosAntes.set(`${r.variant_id}:${r.quantity}`, r.precio);
        }
        await db.query('delete from quote_items where quote_id = $1', [fila.id]);
        if (extras !== undefined) {
            // El trigger update_total_quote_extra resta cada elemento al borrarlo y suma los nuevos al insertarlos.
            await db.query('delete from quote_extra_items where quote_id = $1', [fila.id]);
            if (extras.length > 0) {
                await db.query(
                    `insert into quote_extra_items (quote_id, tag, name, description, quantity, unit_price, supplier, supplier_cost, nota)
                     select $1, s.tag, s.nombre, s.descripcion, s.cantidad, s.precio, s.proveedor, s.costo, s.nota
                     from unnest($2::text[], $3::text[], $4::text[], $5::int[], $6::numeric[], $7::text[], $8::numeric[], $9::text[])
                          as s(tag, nombre, descripcion, cantidad, precio, proveedor, costo, nota)`,
                    [
                        fila.id,
                        extras.map((e) => e.tag), extras.map((e) => e.nombre), extras.map((e) => e.descripcion ?? null),
                        extras.map((e) => e.cantidad), extras.map((e) => e.precioUnit), extras.map((e) => e.proveedor ?? null),
                        extras.map((e) => e.costoProveedor ?? null), extras.map((e) => e.nota ?? null)
                    ]
                );
            }
        }
        if (items.length > 0) {
            // Sin precio (null), la base pone el del catálogo (trigger precio_linea).
            await db.query(
                `insert into quote_items (quote_id, variant_id, quantity, nota, precio)
                 select $1, s.variante, s.cantidad, s.nota, s.precio
                 from unnest($2::bigint[], $3::int[], $4::text[], $5::numeric[]) as s(variante, cantidad, nota, precio)`,
                [
                    fila.id, items.map((i) => i.variantId), items.map((i) => i.cantidad), items.map((i) => i.nota ?? null),
                    items.map((i) => preciosAntes.get(`${i.variantId}:${i.cantidad}`) ?? null)
                ]
            );
        }
        // El total guardado se conserva moviendo la diferencia al ajuste; el recalculado deja el ajuste en 0.
        if (totalElegido === 'guardado') {
            await db.query('update quote set ajuste_total = ajuste_total + ($2::numeric - total) where id = $1', [fila.id, actual.total]);
        } else if (totalElegido === 'recalculado') {
            await db.query('update quote set ajuste_total = 0 where id = $1', [fila.id]);
        }
        await db.query(
            `with estado as (update quote set estado = $1, updated_at = now() where id = $2 returning id)
             insert into quote_historial (quote_id, profile_id, profile_nombre, tipo, comentario, items_antes, items_despues, estado_antes, estado_despues)
             values ($2, $3, $4, 'edicion', $8, $5, $6, $7, $1)`,
            [
                nuevoEstado, fila.id, req.usuario!.id, req.usuario!.nombre,
                JSON.stringify([...itemsAntes, ...resumenExtras(extrasAntes)]),
                JSON.stringify([...items, ...(extras === undefined ? resumenExtras(extrasAntes) : extras.map((e) => ({ externo: true, tag: e.tag, nombre: e.nombre, cantidad: e.cantidad, precioUnit: e.precioUnit })))]),
                fila.quote_estado,
                totalElegido === 'guardado' ? 'Se conservó el total guardado.'
                    : totalElegido === 'recalculado' ? 'El total se recalculó con los servicios elegidos.' : null
            ]
        );
        await db.query('commit');
    } catch (error) {
        await db.query('rollback').catch(() => undefined);
        const code = (error as { code?: string }).code;
        if (code === '23503') {
            return res.status(400).json({ status: 'error', message: 'Alguno de los servicios elegidos ya no está disponible. Recarga la página e inténtalo de nuevo.' });
        }
        if (code === '22003') {
            return res.status(400).json({ status: 'error', message: 'El valor de la cotización es demasiado alto. Reduce las cantidades e inténtalo de nuevo.' });
        }
        throw error;
    } finally {
        db.release();
    }

    res.json(await cargarCotizacion(req.params.id));
}));

// Corrige datos de la cotización: cliente, tipo de evento, sede, transporte y fecha. Se guardan siempre
// en quote, también cuando ya es un evento: el evento lee su logística de la cotización.
cotizacionesRouter.put('/:id/datos', requireRole('administrador'), asyncHandler(async (req, res) => {
    const body = req.body as {
        clienteNombre?: string;
        clienteCorreo?: string;
        clienteTelefono?: string;
        clienteDocumento?: string;
        tipoEvento?: string;
        venueId?: number;
        venueNombreManual?: string;
        venueDireccionManual?: string;
        transportationId?: number | null;
        fechaEvento?: string;
    };

    const fila = await obtenerFilaCotizacion(req.params.id);
    if (!fila) return res.status(404).json({ status: 'error', message: 'Cotización no encontrada' });

    // El transporte se resuelve en el frontend a partir de la ciudad elegida (ya no es un
    // select aparte), así que cuando el editor de Maritza manda este campo puede venir en
    // null (ciudad sin transporte registrado o sin ciudad elegida) y eso debe LIMPIAR el
    // transporte, a diferencia de otras pantallas (eventos-proceso) que ni siquiera mandan
    // este campo y cuyo valor anterior debe quedar intacto.
    const transportationIdProvisto = Object.prototype.hasOwnProperty.call(body, 'transportationId');
    const nuevoTransportationId = body.transportationId ?? null;

    // El nombre se guarda siempre con mayúscula inicial en cada nombre y apellido.
    const nombreNuevo = capitalizarNombre(limpiarTexto(body.clienteNombre)).slice(0, LIMITES.nombre) || null;

    // El formato se comprueba antes de guardar nada, y solo en lo que cambia: un dato antiguo que no
    // cumpla la regla no impide editar el resto de la cotización.
    const telefonoNuevo = limpiarTexto(body.clienteTelefono);
    const documentoNuevo = limpiarTexto(body.clienteDocumento);
    if (telefonoNuevo && telefonoNuevo !== fila.cliente_telefono && !esTelefonoValido(telefonoNuevo)) {
        return res.status(400).json({ status: 'error', message: MENSAJE_TELEFONO });
    }
    if (documentoNuevo && documentoNuevo !== fila.cliente_documento && !esDocumentoValido(documentoNuevo)) {
        return res.status(400).json({ status: 'error', message: MENSAJE_DOCUMENTO });
    }

    // Nombre, teléfono y documento se corrigen SOLO en esta cotización: antes se cambiaban en el
    // cliente compartido y arrastraban a todas las demás cotizaciones con el mismo correo.
    await pool.query(
        `update quote set
            cliente_nombre = coalesce($1, cliente_nombre),
            cliente_telefono = coalesce($2, cliente_telefono),
            cliente_documento = coalesce($3, cliente_documento)
         where id = $4`,
        [
            nombreNuevo,
            cifrar(telefonoNuevo.slice(0, LIMITES.telefono) || null),
            cifrar(documentoNuevo.slice(0, LIMITES.documento) || null),
            fila.id
        ]
    );

    // El correo identifica al cliente: si cambia, esta cotización pasa al cliente con ese correo
    // (se crea si no existe) sin tocar a las demás cotizaciones del correo anterior.
    const nuevoCorreo = limpiarTexto(body.clienteCorreo).toLowerCase();
    if (nuevoCorreo && nuevoCorreo !== (fila.cliente_correo || '').toLowerCase()) {
        if (!esCorreoValido(nuevoCorreo)) {
            return res.status(400).json({ status: 'error', message: 'El correo no es válido' });
        }
        const { rows: cliente } = await pool.query<{ id: number }>(
            `insert into users (email, name, phone, documento) values ($1, $2, $3, $4)
             on conflict (email) do update set email = users.email
             returning id`,
            // `fila` se leyó antes de guardar: si en este mismo cambio vino un nombre, manda el nuevo.
            [nuevoCorreo, nombreNuevo || capitalizarNombre(fila.cliente_nombre || nuevoCorreo.split('@')[0]), cifrar(fila.cliente_telefono), cifrar(fila.cliente_documento)]
        );
        await pool.query('update quote set client_id = $1 where id = $2', [cliente[0].id, fila.id]);
    }

    // venueId (sede del catálogo) y venueNombreManual (sede "Otro") son mutuamente
    // excluyentes: al fijar uno se limpia el otro para no dejar datos de una sede
    // anterior contradiciendo a la nueva.
    const eligiendoVenueCatalogo = !!body.venueId;
    const eligiendoVenueManual = !body.venueId && !!body.venueNombreManual?.trim();

    await pool.query(
        `update quote set
            event_type = coalesce($1, event_type),
            venue_id = case when $6 then $2 when $7 then null else venue_id end,
            transportation_id = case when $10 then $3 else transportation_id end,
            date = coalesce($4, date),
            venue_nombre_manual = case when $7 then $8 when $6 then null else venue_nombre_manual end,
            venue_direccion_manual = case when $7 then $9 when $6 then null else venue_direccion_manual end,
            updated_at = now()
         where id = $5`,
        [
            body.tipoEvento?.trim() || null,
            body.venueId || null,
            nuevoTransportationId,
            body.fechaEvento || null,
            fila.id,
            eligiendoVenueCatalogo,
            eligiendoVenueManual,
            body.venueNombreManual?.trim() || null,
            body.venueDireccionManual?.trim() || null,
            transportationIdProvisto
        ]
    );

    // Al cambiar el transporte, la base cambia su precio guardado y el total por la diferencia (trigger
    // cuadrar_total, Fase 3), también al quitarlo del todo. Antes se ajustaba aquí a mano, y con el
    // evento se leía de una copia que volvía a aparecer y se descontaba dos veces (H2).
    res.json(await cargarCotizacion(req.params.id));
}));

// La administradora da por visto el cambio de precio del catálogo: se quitan el aviso del detalle y la
// marca de la lista. El cambio sigue en el historial.
cotizacionesRouter.post('/:id/precio-revisado', requireRole('administrador'), asyncHandler(async (req, res) => {
    const { rowCount } = await pool.query('update quote set precio_cambiado_en = null where id = $1', [req.params.id]);
    if (!rowCount) return res.status(404).json({ status: 'error', message: 'Cotización no encontrada' });
    res.json(await cargarCotizacion(req.params.id));
}));

// Agrega un comentario interno al historial de la cotización.
cotizacionesRouter.post('/:id/comentarios', requireRole('administrador'), asyncHandler(async (req, res) => {
    const { comentario } = req.body as { comentario?: string };
    if (!comentario?.trim()) {
        return res.status(400).json({ status: 'error', message: 'El comentario no puede estar vacío' });
    }

    await pool.query(
        `insert into quote_historial (quote_id, profile_id, profile_nombre, tipo, comentario)
         values ($1, $2, $3, 'comentario', $4)`,
        [req.params.id, req.usuario!.id, req.usuario!.nombre, comentario.trim()]
    );

    res.status(201).json({ status: 'ok' });
}));

// Historial de la cotización: comentarios, ediciones y cambios de estado, del más antiguo al más nuevo.
cotizacionesRouter.get('/:id/historial', requireRole('administrador'), asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
        `select * from quote_historial where quote_id = $1 order by creado_en asc`,
        [req.params.id]
    );

    res.json(rows.map((r) => ({
        id: r.id,
        tipo: r.tipo,
        comentario: r.comentario,
        estadoAntes: r.estado_antes,
        estadoDespues: r.estado_despues,
        itemsAntes: r.items_antes,
        itemsDespues: r.items_despues,
        usuarioNombre: r.profile_nombre,
        creadoEn: r.creado_en
    })));
}));

// Finaliza la cotización: exige fecha del evento y crea el evento correspondiente. El evento no copia
// la logística: la lee de la cotización. La regla de fecha máxima de la base (trigger
// max_date_validation) revisa la fecha de la cotización al crear el evento.
cotizacionesRouter.post('/:id/finalizar', requireRole('administrador'), asyncHandler(async (req, res) => {
    const fila = await obtenerFilaCotizacion(req.params.id);
    if (!fila) return res.status(404).json({ status: 'error', message: 'Cotización no encontrada' });
    if (!fila.fecha_evento) {
        return res.status(400).json({ status: 'error', message: 'Define la fecha del evento antes de exportar la cotización final' });
    }
    if (fila.event_id) {
        return res.status(400).json({ status: 'error', message: 'Esta cotización ya fue finalizada' });
    }

    // Evento + estado + historial en UNA sola sentencia: es atómica (no puede quedar un evento
    // sin historial) y ahorra dos viajes a la base. Un doble clic ya no da un error 500: el
    // segundo intento choca con events.quote_id (único) y se responde que ya fue finalizada.
    try {
        await pool.query(
            `with evento as (
                 insert into events (quote_id, confirmed, initial_payment, total_paid)
                 values ($1, false, false, 0)
                 returning id
             ), estado as (
                 update quote set estado = 'finalizada', updated_at = now() where id = $1 returning id
             )
             insert into quote_historial (quote_id, profile_id, profile_nombre, tipo, estado_antes, estado_despues)
             values ($1, $2, $3, 'cambio_estado', $4, 'finalizada')`,
            [fila.id, req.usuario!.id, req.usuario!.nombre, fila.quote_estado]
        );
    } catch (error) {
        if ((error as { code?: string }).code === '23505') {
            return res.status(400).json({ status: 'error', message: 'Esta cotización ya fue finalizada' });
        }
        throw error;
    }

    res.json(await cargarCotizacion(req.params.id));
}));

// PDF de la cotización para descargar desde el panel.
cotizacionesRouter.get('/:id/pdf', requireRole('administrador', 'secretaria'), asyncHandler(async (req, res) => {
    const [fila, itemsGuardados, extrasGuardados] = await Promise.all([obtenerFilaCotizacion(req.params.id), obtenerItems(req.params.id), obtenerExtras(req.params.id)]);
    if (!fila) return res.status(404).json({ status: 'error', message: 'Cotización no encontrada' });

    const estado = derivarEstado(fila);
    if (req.usuario!.rol === 'secretaria' && !ESTADOS_VISIBLES_SECRETARIA.includes(estado)) {
        return res.status(403).json({ status: 'error', message: 'No tienes permiso para ver esta cotización' });
    }

    // Para el cliente un elemento adicional es un servicio más: nada indica que se consigue aparte.
    const items: ItemCotizacionPdf[] = [...itemsGuardados, ...extrasGuardados].map((i) => ({
        tag: i.tag,
        nombre: i.cantidad > 1 ? `${i.cantidad} x ${i.nombre}` : i.nombre,
        descripcion: i.descripcion,
        precio: i.precioUnit * i.cantidad
    }));

    const buffer = await generarCotizacionPdfBuffer({
        numeroReferencia: numeroReferencia(fila.id, fila.created_at),
        clienteNombre: fila.cliente_nombre || '',
        clienteCorreo: fila.cliente_correo || '',
        clienteTelefono: fila.cliente_telefono || '',
        tipoEvento: fila.event_type,
        ciudad: null,
        lugar: fila.lugar,
        fechaEvento: fila.fecha_evento,
        items,
        total: Number(fila.total)
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename=Cotizacion_${numeroReferencia(fila.id, fila.created_at)}.pdf`);
    res.send(buffer);
}));

// Deja el evento como definitivo (programado). Exige contrato enviado y contrato firmado subido.
cotizacionesRouter.post('/:id/marcar-definitivo', requireRole('administrador'), asyncHandler(async (req, res) => {
    const fila = await obtenerFilaCotizacion(req.params.id);
    if (!fila) return res.status(404).json({ status: 'error', message: 'Cotización no encontrada' });
    if (!fila.event_id || !fila.contrato_enviado_en) {
        return res.status(400).json({ status: 'error', message: 'Esta cotización todavía no tiene un contrato enviado al cliente' });
    }
    if (!fila.contrato_firmado_nombre) {
        return res.status(400).json({ status: 'error', message: 'Sube el contrato firmado antes de marcar el evento como definitivo' });
    }

    // Estado del evento + historial en una sola sentencia (atómica, un viaje a la base en vez de dos).
    // El historial solo se escribe si ESTA llamada fue la que lo dejó definitivo: con un doble clic
    // (o dos personas a la vez) no se duplica, y la segunda llamada simplemente devuelve el estado actual.
    await pool.query(
        `with confirmado as (
             update events set confirmed = true, updated_at = now() where id = $1 and confirmed = false returning id
         )
         insert into quote_historial (quote_id, profile_id, profile_nombre, tipo, estado_antes, estado_despues)
         select $2::bigint, $3::uuid, $4::text, 'cambio_estado', 'contrato_enviado', 'programada' from confirmado`,
        [fila.event_id, fila.id, req.usuario!.id, req.usuario!.nombre]
    );

    res.json(await cargarCotizacion(req.params.id));
}));
