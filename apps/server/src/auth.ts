// Sesión de los usuarios internos: cookie httpOnly con un token firmado (JWT) y los filtros
// (middlewares) que exigen sesión y rol en cada ruta.

import jwt from 'jsonwebtoken';
import type { NextFunction, Request, Response } from 'express';
import { consultarCuenta, olvidarCuenta } from './cuentaSesion';

// Debe coincidir con los valores reales en la tabla `role`. 'administrador' es
// obligatorio tal cual porque la función is_admin() de la base lo compara literal;
// 'secretaria'/'jefe_logistica' son libres (no hay función RLS que los distinga,
// el control de acceso por rol lo hace esta app, igual que antes).
export type UsuarioRol = 'administrador' | 'secretaria' | 'jefe_logistica';

/** Roles que entran al panel (los de UsuarioRol). */
export const ROLES_DEL_PANEL: readonly string[] = ['administrador', 'secretaria', 'jefe_logistica'] satisfies UsuarioRol[];

// Lo que se guarda dentro del token de sesión.
export interface UsuarioSesion {
    id: string;
    rol: UsuarioRol;
    nombre: string;
    correo: string;
    debeCambiarPassword: boolean;
}

// Agrega `usuario` al objeto Request de Express para que las rutas lean la sesión con tipos.
declare global {
    namespace Express {
        interface Request {
            usuario?: UsuarioSesion;
        }
    }
}

// Secreto con el que se firma el token. Sin él el servidor no arranca (mejor fallar al iniciar que
// firmar sesiones con un valor vacío).
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
    throw new Error('Falta configurar JWT_SECRET en apps/server/.env');
}

// Nombre de la cookie de sesión y duración (8 horas: una jornada de trabajo).
export const COOKIE_NAME = 'pp_session';
const SESSION_DURATION = '8h';

/** Lo que trae un token ya verificado: los datos de la sesión y cuándo se emitió. */
type TokenSesion = UsuarioSesion & { emitidaEn?: number; iat?: number };

/**
 * Crea el token firmado que se guarda en la cookie. `emitidaEn` (milisegundos) permite invalidarlo
 * después: al cerrar sesión o cambiar la contraseña (ver cerrarSesionesAnteriores).
 */
export function signSessionToken(usuario: UsuarioSesion): string {
    const { id, rol, nombre, correo, debeCambiarPassword } = usuario;
    return jwt.sign({ id, rol, nombre, correo, debeCambiarPassword, emitidaEn: Date.now() }, JWT_SECRET as string, { expiresIn: SESSION_DURATION });
}

/** Verifica la firma y la fecha del token; null si no es válido. */
export function leerToken(token: unknown): TokenSesion | null {
    if (typeof token !== 'string' || !token) return null;
    try {
        return jwt.verify(token, JWT_SECRET as string) as TokenSesion;
    } catch {
        return null;
    }
}

/**
 * Invalida en el servidor todas las sesiones de la cuenta abiertas hasta ahora (en cualquier
 * dispositivo): sin esto, al cerrar sesión solo se borraba la cookie y una copia del token seguía
 * sirviendo hasta 8 horas. El momento se guarda en app_metadata de Supabase Auth (no lo puede
 * cambiar el usuario) y requireAuth lo compara con `emitidaEn` de cada token.
 */
export async function cerrarSesionesAnteriores(id: string): Promise<void> {
    // Se carga al usarse: así este archivo no exige la configuración de Supabase para validar sesiones.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { supabaseAdmin } = require('./supabaseAdmin') as typeof import('./supabaseAdmin');
    const { error } = await supabaseAdmin.auth.admin.updateUserById(id, { app_metadata: { sesiones_desde: Date.now() } });
    olvidarCuenta(id);
    if (error) throw error;
}

/**
 * Opciones de la cookie: httpOnly (el JavaScript de la página no puede leerla), sameSite lax (no
 * viaja en peticiones de otros sitios) y secure solo en producción (exige HTTPS).
 */
export function cookieOptions() {
    return {
        httpOnly: true as const,
        sameSite: 'lax' as const,
        secure: process.env.NODE_ENV === 'production',
        maxAge: 8 * 60 * 60 * 1000
    };
}

/**
 * Filtro: exige una sesión válida de una cuenta que siga existiendo y con acceso al panel. Deja en
 * req.usuario sus datos y rol ACTUALES (no los de cuando inició sesión) o responde 401.
 */
export async function requireAuth(req: Request, res: Response, next: NextFunction) {
    const token = req.cookies?.[COOKIE_NAME];
    if (!token) {
        return res.status(401).json({ status: 'error', message: 'No autenticado' });
    }
    const sesionInvalida = () => res.status(401).json({ status: 'error', message: 'Sesión inválida o expirada' });

    const payload = leerToken(token);
    if (!payload) return sesionInvalida();

    try {
        const cuenta = await consultarCuenta(payload.id);
        // Tokens de antes de cerrar sesión o de cambiar la contraseña (los viejos sin emitidaEn usan iat).
        const emitida = payload.emitidaEn ?? (payload.iat ?? 0) * 1000;
        const cerrada = cuenta?.sesionesDesde != null && emitida < cuenta.sesionesDesde;
        if (!cuenta || !ROLES_DEL_PANEL.includes(cuenta.rol) || cerrada) {
            // Sin maxAge: con él la cookie quedaría vacía pero con fecha de vencimiento futura.
            res.clearCookie(COOKIE_NAME, { ...cookieOptions(), maxAge: undefined });
            return sesionInvalida();
        }
        req.usuario = {
            id: payload.id,
            rol: cuenta.rol as UsuarioRol,
            nombre: cuenta.nombre,
            correo: cuenta.correo,
            debeCambiarPassword: cuenta.debeCambiarPassword
        };
        next();
    } catch (error) {
        // La base no respondió: no se sabe si la cuenta sigue vigente, así que no se deja pasar.
        next(error);
    }
}

/**
 * Filtro: exige que el usuario tenga uno de los roles indicados (403 si no). Va después de requireAuth.
 */
export function requireRole(...roles: UsuarioRol[]) {
    return (req: Request, res: Response, next: NextFunction) => {
        if (!req.usuario) {
            return res.status(401).json({ status: 'error', message: 'No autenticado' });
        }
        if (!roles.includes(req.usuario.rol)) {
            return res.status(403).json({ status: 'error', message: 'No tienes permiso para esta acción' });
        }
        next();
    };
}
