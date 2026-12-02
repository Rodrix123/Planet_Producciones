// La cuenta tal como está AHORA en la base. La cookie de sesión dura 8 horas, así que no basta con
// su firma: si la cuenta se elimina o cambia de rol, hay que notarlo antes de que venza.
//
// Para no pagar un viaje a la base en cada petición (los paneles hacen varias a la vez), la respuesta
// se recuerda unos segundos. Los cambios hechos desde la app la olvidan al instante (olvidarCuenta);
// los hechos por fuera (panel de Supabase, otro servidor) se notan cuando vence.

export interface CuentaActual {
    rol: string;
    nombre: string;
    correo: string;
    debeCambiarPassword: boolean;
    /** Las sesiones abiertas antes de este momento (ms) ya no valen: cerró sesión o cambió la contraseña. */
    sesionesDesde: number | null;
}

/** null si la cuenta ya no existe o no tiene rol. */
export type BuscarCuenta = (id: string) => Promise<CuentaActual | null>;

/** Lo único que se necesita de la base. Permite probarlo sin tocar la real. */
interface Consultas {
    query(sql: string, params?: unknown[]): Promise<{ rows: any[] }>;
}

export const VIGENCIA_CUENTA_MS = 15_000;

let buscar: BuscarCuenta | undefined;
let ahora: () => number = Date.now;
// Se guarda la consulta (no su resultado): así las peticiones simultáneas comparten un solo viaje.
const recordadas = new Map<string, { consulta: Promise<CuentaActual | null>; vence: number }>();

/** Define de dónde salen las cuentas. El reloj solo se cambia en las pruebas. */
export function configurarCuentas(nuevaBusqueda: BuscarCuenta, reloj: () => number = Date.now): void {
    buscar = nuevaBusqueda;
    ahora = reloj;
    recordadas.clear();
}

export function cuentasDeLaBase(db: Consultas): BuscarCuenta {
    return async (id) => {
        const { rows } = await db.query(
            `select r.name as rol, p.nombre, p.correo, p.debe_cambiar_password,
                    (u.raw_app_meta_data->>'sesiones_desde')::bigint as sesiones_desde
             from profiles p
             join role r on r.id = p.role_id
             left join auth.users u on u.id = p.id
             where p.id = $1`,
            [id]
        );
        const fila = rows[0];
        return fila
            ? {
                rol: fila.rol,
                nombre: fila.nombre,
                correo: fila.correo,
                debeCambiarPassword: fila.debe_cambiar_password,
                sesionesDesde: fila.sesiones_desde === null || fila.sesiones_desde === undefined ? null : Number(fila.sesiones_desde)
            }
            : null;
    };
}

export function consultarCuenta(id: string): Promise<CuentaActual | null> {
    // Sin saber de dónde salen las cuentas no se deja pasar a nadie.
    if (!buscar) return Promise.reject(new Error('Falta configurar la búsqueda de cuentas (configurarCuentas)'));

    const recordada = recordadas.get(id);
    if (recordada && recordada.vence > ahora()) return recordada.consulta;

    const consulta = buscar(id);
    recordadas.set(id, { consulta, vence: ahora() + VIGENCIA_CUENTA_MS });
    // Un fallo de la base no se recuerda: la siguiente petición vuelve a preguntar.
    consulta.catch(() => {
        if (recordadas.get(id)?.consulta === consulta) recordadas.delete(id);
    });
    return consulta;
}

/** Hay que llamarla cuando una cuenta cambia o se elimina. */
export function olvidarCuenta(id: string): void {
    recordadas.delete(id);
}
