// Cabeceras de seguridad de todas las respuestas. Las usa index.ts y también el servidor de pruebas,
// para probar exactamente lo mismo que corre en producción.

import type { NextFunction, Request, Response } from 'express';
import { COOKIE_NAME } from './auth';

/**
 * Para todas las respuestas: que el navegador no adivine tipos de archivo, que nadie incruste el sitio
 * en otra página (clickjacking), que no se envíe la dirección completa a otros sitios y que no se pida
 * cámara, micrófono ni ubicación. En producción (HTTPS), además, el navegador recuerda por un año que el
 * sitio solo se abre cifrado (HSTS): en una red wifi nadie puede hacerlo pasar por una versión sin
 * cifrar para leer la sesión.
 */
export function cabecerasDeSeguridad(_req: Request, res: Response, next: NextFunction) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (process.env.NODE_ENV === 'production') {
        res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
}

/**
 * Para la API, después de cookie-parser: con sesión las respuestas traen datos privados (salarios,
 * cuentas bancarias, documentos) y el navegador no debe guardarlas en disco, donde otra persona del
 * mismo computador podría encontrarlas. Sin sesión (catálogo público) no se toca la caché.
 */
export function sinCacheConSesion(req: Request, res: Response, next: NextFunction) {
    if (req.cookies?.[COOKIE_NAME]) res.setHeader('Cache-Control', 'no-store');
    next();
}
