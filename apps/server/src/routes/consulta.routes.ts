import { Router, type Request, type Response } from 'express';
import { requireAuth, requireRole } from '../auth';
import { limitePanel } from '../limitador';
import { asyncHandler } from '../asyncHandler';
import { ESTADOS_VALIDOS, type EstadoCotizacion } from '../estadoCotizacion';
import {
    ORDENES_REGISTRO,
    TIPOS_REGISTRO,
    listarDirectorio,
    listarRegistros,
    obtenerPerfil,
    obtenerRegistro,
    type ClienteRef,
    type EjecutorConsultas,
    type FiltrosDeRegistro,
    type OrdenRegistros,
    type PaginaPedida,
    type TipoRegistro
} from '../consultaClientes';

export type {
    ClienteFicha,
    EjecutorConsultas,
    Paginacion,
    RegistroConsulta,
    ResumenCliente
} from '../consultaClientes';

/** Registros por página que se pueden pedir; el directorio y el perfil usan los mismos. */
export const TAMANOS_DE_PAGINA = [10, 25, 50] as const;
const POR_PAGINA_DIRECTORIO = 25;
const POR_PAGINA_REGISTROS = 10;

/** En la URL, el grupo de cotizaciones sin cliente se identifica así en vez de con un número. */
export const ID_SIN_CLIENTE = 'sin-cliente';

/** Un parámetro mal formado: se responde 400 con este mensaje. */
class ParametroInvalido extends Error {}

function texto(req: Request, nombre: string): string {
    const valor = req.query[nombre];
    if (valor === undefined) return '';
    if (typeof valor !== 'string') throw new ParametroInvalido(`El parámetro "${nombre}" no es válido.`);
    return valor.trim();
}

function entre<T extends string>(req: Request, nombre: string, opciones: readonly T[], porDefecto: T | null): T | null {
    const valor = texto(req, nombre);
    if (valor === '') return porDefecto;
    if (!opciones.includes(valor as T)) throw new ParametroInvalido(`El parámetro "${nombre}" no es válido.`);
    return valor as T;
}

function fecha(req: Request, nombre: string): string | null {
    const valor = texto(req, nombre);
    if (valor === '') return null;
    const valida = /^\d{4}-\d{2}-\d{2}$/.test(valor) && new Date(`${valor}T00:00:00Z`).toISOString().startsWith(valor);
    if (!valida) throw new ParametroInvalido(`La fecha "${nombre}" debe tener el formato AAAA-MM-DD.`);
    return valor;
}

function paginaPedida(req: Request, porPaginaPorDefecto: number): PaginaPedida {
    const pagina = texto(req, 'pagina');
    const porPagina = texto(req, 'porPagina');
    const numeroPagina = pagina === '' ? 1 : Number(pagina);
    const tamano = porPagina === '' ? porPaginaPorDefecto : Number(porPagina);
    if (!Number.isSafeInteger(numeroPagina) || numeroPagina < 1) throw new ParametroInvalido('La página pedida no es válida.');
    if (!(TAMANOS_DE_PAGINA as readonly number[]).includes(tamano)) {
        throw new ParametroInvalido(`Solo se pueden pedir ${TAMANOS_DE_PAGINA.join(', ')} registros por página.`);
    }
    return { pagina: numeroPagina, porPagina: tamano };
}

function filtrosDeRegistro(req: Request): FiltrosDeRegistro {
    return {
        estado: entre<EstadoCotizacion>(req, 'estado', ESTADOS_VALIDOS, null),
        desde: fecha(req, 'desde'),
        hasta: fecha(req, 'hasta')
    };
}

const idNumerico = (valor: string | undefined): number | undefined =>
    valor && /^[1-9]\d{0,15}$/.test(valor) && Number.isSafeInteger(Number(valor)) ? Number(valor) : undefined;

/** El id de la ruta: un número de cliente o "sin-cliente". undefined si no es ninguno de los dos. */
function clienteDeLaRuta(valor: string | undefined): ClienteRef | undefined {
    return valor === ID_SIN_CLIENTE ? null : idNumerico(valor);
}

const NO_ENCONTRADO = { status: 'error', message: 'Cliente no encontrado' };

/** Responde 400 a un parámetro mal formado; cualquier otro error sigue al manejador general. */
function conParametros(fn: (req: Request, res: Response) => Promise<unknown>) {
    return asyncHandler(async (req, res) => {
        try {
            await fn(req, res);
        } catch (err) {
            if (err instanceof ParametroInvalido) return res.status(400).json({ status: 'error', message: err.message });
            throw err;
        }
    });
}

/** Directorio de clientes de la administradora: solo lectura, no escribe en ninguna tabla. */
export function crearConsultaRouter(db: EjecutorConsultas): Router {
    const router = Router();
    router.use(limitePanel, requireAuth, requireRole('administrador'));

    // Una página de clientes con sus cifras; ?nombre, ?estado, ?desde, ?hasta, ?pagina, ?porPagina.
    router.get('/clientes', conParametros(async (req, res) => {
        const filtros = { ...filtrosDeRegistro(req), nombre: texto(req, 'nombre') };
        const directorio = await listarDirectorio(db, filtros, paginaPedida(req, POR_PAGINA_DIRECTORIO));
        res.json({ status: 'ok', ...directorio });
    }));

    // Perfil de un cliente: sus datos y cuántos eventos y cotizaciones sin evento tiene.
    router.get('/clientes/:id', conParametros(async (req, res) => {
        const cliente = clienteDeLaRuta(req.params.id);
        const perfil = cliente === undefined ? null : await obtenerPerfil(db, cliente);
        if (!perfil) return res.status(404).json(NO_ENCONTRADO);
        res.json({ status: 'ok', ...perfil });
    }));

    // Eventos o cotizaciones sin evento del cliente (?tipo), filtrados, ordenados y por páginas.
    router.get('/clientes/:id/registros', conParametros(async (req, res) => {
        const cliente = clienteDeLaRuta(req.params.id);
        if (cliente === undefined) return res.status(404).json(NO_ENCONTRADO);
        const filtros = {
            ...filtrosDeRegistro(req),
            tipo: entre<TipoRegistro>(req, 'tipo', TIPOS_REGISTRO, 'eventos')!,
            buscar: texto(req, 'buscar'),
            orden: entre<OrdenRegistros>(req, 'orden', ORDENES_REGISTRO, 'fecha_desc')!
        };
        const resultado = await listarRegistros(db, cliente, filtros, paginaPedida(req, POR_PAGINA_REGISTROS));
        res.json({ status: 'ok', ...resultado });
    }));

    // Un registro del cliente, para abrir su detalle directamente (p. ej. al recargar la página).
    router.get('/clientes/:id/registros/:cotizacionId', conParametros(async (req, res) => {
        const cliente = clienteDeLaRuta(req.params.id);
        const cotizacionId = idNumerico(req.params.cotizacionId);
        const registro = cliente === undefined || cotizacionId === undefined
            ? null
            : await obtenerRegistro(db, cliente, cotizacionId);
        if (!registro) return res.status(404).json({ status: 'error', message: 'Cotización no encontrada' });
        res.json({ status: 'ok', registro });
    }));

    return router;
}
