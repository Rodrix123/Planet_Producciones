// Protección contra peticiones falsificadas desde otro sitio (CSRF): que una página ajena no pueda
// hacer que el navegador de alguien con sesión envíe una acción (crear, cambiar o borrar).
//
// Token doble firmado: el servidor deja la cookie `pp_csrf`, que la web sí puede leer, y la web copia
// su valor en la cabecera X-CSRF-Token en cada petición que modifica datos (ver
// apps/web/src/shared/csrf.ts). Otro sitio no puede leer la cookie, así que no puede poner la
// cabecera. El valor sale de la sesión con un secreto del servidor: tampoco sirve inventar la cookie
// (por ejemplo desde un subdominio) ni usar la de otra sesión.
// Es la segunda barrera; la primera es que la cookie de sesión es SameSite=Lax.

import { createHmac } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { COOKIE_NAME, cookieOptions } from './auth';

export const COOKIE_CSRF = 'pp_csrf';

/** Métodos que solo leen: no necesitan el token. */
const METODOS_DE_LECTURA = new Set(['GET', 'HEAD', 'OPTIONS']);

/** El token que le corresponde a una sesión. auth.ts ya exige que JWT_SECRET exista. */
export function tokenCsrf(sesion: string): string {
    return createHmac('sha256', process.env.JWT_SECRET as string).update(`csrf:${sesion}`).digest('base64url');
}

/**
 * Filtro para toda la aplicación (después de cookie-parser). Sin cookie de sesión no hay nada que
 * falsificar, así que las páginas públicas no se ven afectadas.
 */
export function protegerCsrf(req: Request, res: Response, next: NextFunction) {
    const sesion: unknown = req.cookies?.[COOKIE_NAME];
    if (typeof sesion !== 'string' || !sesion) return next();

    const esperado = tokenCsrf(sesion);
    const deLectura = METODOS_DE_LECTURA.has(req.method);

    // Se entrega (o se renueva, si la sesión cambió) en las respuestas de la API.
    if (req.cookies.pp_csrf !== esperado && (!deLectura || req.path.toLowerCase().startsWith('/api/'))) {
        // La misma configuración de la cookie de sesión, pero legible por la página.
        res.cookie('pp_csrf', esperado, { ...cookieOptions(), httpOnly: false });
    }
    if (deLectura) return next();

    const cabecera = req.get('x-csrf-token');
    if (cabecera === esperado && req.cookies.pp_csrf === cabecera) return next();

    // La petición no se procesó: con la cookie recién entregada, la web puede repetirla sin riesgo.
    res.setHeader('X-CSRF-Reintentar', '1');
    res.status(403).json({ status: 'error', message: 'No se pudo verificar la solicitud. Recarga la página e inténtalo de nuevo.' });
}
