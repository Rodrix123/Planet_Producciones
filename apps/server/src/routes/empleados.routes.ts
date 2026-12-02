// Nómina del personal operativo (/api/empleados): nombre, documento, salario, cuenta bancaria y
// tipo de contrato. Solo la administradora la ve.
// La lista entrega el documento y la cuenta bancaria OCULTOS (solo los últimos 4 dígitos): así no
// quedan a la vista de todos los trabajadores a la vez en la pantalla, en una captura o en la memoria
// del navegador. Los datos completos de UNA persona salen de GET /:id, al pulsar "ver" o "editar".
// No confundir con las cuentas de acceso al sistema (ver cuentasAcceso.routes.ts).

import { Router } from 'express';
import { pool } from '../db';
import { requireAuth, requireRole } from '../auth';
import { limitePanel } from '../limitador';
import { asyncHandler } from '../asyncHandler';
import { cifrar, descifrarCampos } from '@my-app/db/cifrado';

// Tipos de contrato que maneja la empresa; la base solo acepta estos tres valores.
type TipoContrato = 'con_contrato' | 'freelance_fijo' | 'freelance_no_fijo';
const TIPOS_CONTRATO_VALIDOS: readonly string[] = ['con_contrato', 'freelance_fijo', 'freelance_no_fijo'];

// Fila de la tabla empleados tal como llega de la base (nombres en snake_case). Documento, teléfono,
// salario, cuenta y banco se guardan cifrados (ver packages/db/src/cifrado.ts): se descifran al leer.
interface EmpleadoRow {
    id: string;
    nombre: string;
    documento: string | null;
    telefono: string | null;
    salario: string | null;
    numero_cuenta: string | null;
    banco: string | null;
    tipo_contrato: TipoContrato;
    activo: boolean;
}

/** Campos de la nómina que se guardan cifrados en la base. */
const CAMPOS_CIFRADOS = ['documento', 'telefono', 'salario', 'numero_cuenta', 'banco'] as const;

// Convierte la fila de la base al formato que usa el frontend (camelCase y salario como número).
function mapEmpleado(fila: EmpleadoRow) {
    const row = descifrarCampos(fila, CAMPOS_CIFRADOS);
    return {
        id: row.id,
        nombre: row.nombre,
        documento: row.documento,
        telefono: row.telefono,
        salario: row.salario !== null ? Number(row.salario) : null,
        numeroCuenta: row.numero_cuenta,
        banco: row.banco,
        tipoContrato: row.tipo_contrato,
        activo: row.activo
    };
}

/** Deja a la vista solo los últimos 4 caracteres: "•••• 4050". Con 4 o menos se oculta todo. */
export function ocultarDato(valor: string | null): string | null {
    if (!valor) return null;
    const limpio = valor.trim();
    return limpio.length > 4 ? `•••• ${limpio.slice(-4)}` : '••••';
}

/** Un empleado para la lista: documento y cuenta ocultos, con otro nombre de campo para que nadie
 *  confunda el dato oculto con el real (p. ej. al llenar el formulario de edición). */
function mapEmpleadoLista(row: EmpleadoRow) {
    const { documento, numeroCuenta, ...resto } = mapEmpleado(row);
    return { ...resto, documentoOculto: ocultarDato(documento), numeroCuentaOculto: ocultarDato(numeroCuenta) };
}

export const empleadosRouter = Router();

// Toda la nómina es solo para la administradora.
empleadosRouter.use(limitePanel, requireAuth, requireRole('administrador'));

// Lista solo los empleados activos (el borrado es lógico), en orden alfabético.
empleadosRouter.get('/', asyncHandler(async (_req, res) => {
    const { rows } = await pool.query<EmpleadoRow>(
        'select * from empleados where activo = true order by nombre asc'
    );
    res.json(rows.map(mapEmpleadoLista));
}));

// Largos máximos de lo que se escribe en el formulario (la base guarda texto sin límite: aquí se pone)
// y tope del salario (un error de dedo como 1500000000 no debe pasar como un valor válido).
const MAX = { nombre: 100, documento: 30, telefono: 30, numeroCuenta: 40, banco: 80 } as const;
const SALARIO_MAX = 1_000_000_000;

// El id de un empleado es un uuid: cualquier otra cosa es un empleado que no existe (antes: error 500 de la base).
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
empleadosRouter.param('id', (_req, res, next, valor) => {
    if (UUID.test(String(valor))) return next();
    res.status(404).json({ status: 'error', message: 'Empleado no encontrado' });
});

// Datos completos de un empleado activo (documento y cuenta sin ocultar): para "ver" y para editar.
empleadosRouter.get('/:id', asyncHandler(async (req, res) => {
    const { rows } = await pool.query<EmpleadoRow>('select * from empleados where id = $1 and activo = true', [req.params.id]);
    if (!rows[0]) return res.status(404).json({ status: 'error', message: 'Empleado no encontrado' });
    res.json(mapEmpleado(rows[0]));
}));

type Campo = 'nombre' | 'documento' | 'telefono' | 'salario' | 'numeroCuenta' | 'banco' | 'tipoContrato';
// Lo que llega ya validado: solo aparecen los campos que vinieron en la petición (null = dejarlo vacío).
type Datos = Partial<Record<Campo, string | number | null>>;

/**
 * Valida lo que manda el panel. Con `creando` el nombre y el tipo de contrato son obligatorios; al editar,
 * solo se validan (y se cambian) los campos que vienen. Un texto vacío o un salario vacío dejan el campo sin valor.
 */
function normalizarEmpleado(cuerpo: unknown, creando: boolean): { ok: true; datos: Datos } | { ok: false; message: string } {
    const b = (cuerpo && typeof cuerpo === 'object' && !Array.isArray(cuerpo) ? cuerpo : {}) as Record<string, unknown>;
    const datos: Datos = {};
    const error = (message: string) => ({ ok: false as const, message });

    if (b.nombre !== undefined || creando) {
        if (typeof b.nombre !== 'string' || !b.nombre.trim()) return error('El nombre es obligatorio');
        if (b.nombre.trim().length > MAX.nombre) return error(`El nombre es demasiado largo (máximo ${MAX.nombre} caracteres)`);
        datos.nombre = b.nombre.trim();
    }

    if (b.tipoContrato !== undefined || creando) {
        if (typeof b.tipoContrato !== 'string' || !TIPOS_CONTRATO_VALIDOS.includes(b.tipoContrato)) {
            return error(creando ? 'Indica el tipo de contrato del empleado' : 'Tipo de contrato inválido');
        }
        datos.tipoContrato = b.tipoContrato;
    }

    const textos: [Exclude<Campo, 'nombre' | 'salario' | 'tipoContrato'>, string, number][] = [
        ['documento', 'El documento', MAX.documento], ['telefono', 'El teléfono', MAX.telefono],
        ['numeroCuenta', 'El número de cuenta', MAX.numeroCuenta], ['banco', 'El banco', MAX.banco]
    ];
    for (const [campo, etiqueta, max] of textos) {
        const valor = b[campo];
        if (valor === undefined) continue;
        if (valor !== null && typeof valor !== 'string') return error(`${etiqueta} no es válido`);
        const limpio = (valor ?? '').trim();
        if (limpio.length > max) return error(`${etiqueta} es demasiado largo (máximo ${max} caracteres)`);
        // Un dato oculto de la lista ("•••• 4050") nunca debe guardarse encima del real.
        if (limpio.includes('•')) return error(`${etiqueta} no es válido`);
        datos[campo] = limpio || null;
    }

    if (b.salario !== undefined) {
        if (b.salario === null || b.salario === '') {
            datos.salario = null;
        } else {
            const n = typeof b.salario === 'string' && /^\d{1,12}(\.\d{1,2})?$/.test(b.salario.trim()) ? Number(b.salario.trim()) : b.salario;
            if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > SALARIO_MAX) return error('El salario no es válido');
            datos.salario = n;
        }
    }

    return { ok: true, datos };
}

// Crea un empleado. El nombre y el tipo de contrato son obligatorios.
empleadosRouter.post('/', asyncHandler(async (req, res) => {
    const r = normalizarEmpleado(req.body, true);
    if (!r.ok) return res.status(400).json({ status: 'error', message: r.message });
    const d = r.datos;

    const { rows } = await pool.query<EmpleadoRow>(
        `insert into empleados (nombre, documento, telefono, salario, numero_cuenta, banco, tipo_contrato)
         values ($1, $2, $3, $4, $5, $6, $7)
         returning *`,
        [d.nombre, cifrar(d.documento), cifrar(d.telefono), cifrar(d.salario), cifrar(d.numeroCuenta), cifrar(d.banco), d.tipoContrato]
    );

    res.status(201).json(mapEmpleado(rows[0]));
}));

// Edita campos sueltos: lo que no se envía queda como estaba; lo que se envía vacío se deja sin valor.
empleadosRouter.put('/:id', asyncHandler(async (req, res) => {
    const r = normalizarEmpleado(req.body, false);
    if (!r.ok) return res.status(400).json({ status: 'error', message: r.message });
    const d = r.datos;
    const viene = (c: Campo) => d[c] !== undefined;

    const { rows } = await pool.query<EmpleadoRow>(
        `update empleados set
            nombre = case when $1 then $2 else nombre end,
            documento = case when $3 then $4 else documento end,
            telefono = case when $5 then $6 else telefono end,
            salario = case when $7 then $8 else salario end,
            numero_cuenta = case when $9 then $10 else numero_cuenta end,
            banco = case when $11 then $12 else banco end,
            tipo_contrato = case when $13 then $14 else tipo_contrato end,
            actualizado_en = now()
         where id = $15
         returning *`,
        [
            viene('nombre'), d.nombre ?? null, viene('documento'), cifrar(d.documento), viene('telefono'), cifrar(d.telefono),
            viene('salario'), cifrar(d.salario), viene('numeroCuenta'), cifrar(d.numeroCuenta), viene('banco'), cifrar(d.banco),
            viene('tipoContrato'), d.tipoContrato ?? null, req.params.id
        ]
    );

    if (!rows[0]) return res.status(404).json({ status: 'error', message: 'Empleado no encontrado' });
    res.json(mapEmpleado(rows[0]));
}));

// Borrado lógico: el empleado queda inactivo y deja de aparecer en la lista, pero no se pierde
// su información.
empleadosRouter.delete('/:id', asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
        'update empleados set activo = false, actualizado_en = now() where id = $1 and activo = true returning id',
        [req.params.id]
    );
    if (!rows[0]) return res.status(404).json({ status: 'error', message: 'Empleado no encontrado' });
    res.json({ status: 'ok' });
}));
