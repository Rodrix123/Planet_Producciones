// Cabeceras de seguridad de todas las respuestas. Las usa index.ts y también el servidor de pruebas,
// para probar exactamente lo mismo que corre en producción.

import type { NextFunction, Request, Response } from 'express';
import { COOKIE_NAME } from './auth';

/**
 * Política de seguridad de contenido (CSP): de dónde puede la página cargar código, estilos, letras,
 * imágenes y a dónde puede conectarse. Si alguien lograra meter un <script> en un nombre o un PQRS,
 * el navegador no lo ejecuta: solo corre el JavaScript del propio sitio y el de las dos CDN que se
 * usan (con huella de integridad, ver apps/web/test/recursosExternos.test.ts). La misma política
 * está en apps/web/nginx.conf: si se cambia aquí, hay que cambiarla allá.
 *  - style-src 'unsafe-inline': los paneles usan style="..." y SweetAlert inyecta sus estilos.
 *  - img-src data: blob: y worker-src blob:: el PDF (html2pdf) y el Excel se arman en el navegador.
 *  - frame-ancestors 'self': nadie puede meter el sitio en un marco ajeno (clickjacking); los
 *    paneles sí lo usan dentro de sí mismos.
 */
export const POLITICA_CONTENIDO = [
    "default-src 'self'",
    "script-src 'self' https://cdn.jsdelivr.net https://cdnjs.cloudflare.com",
    "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://cdnjs.cloudflare.com",
    "font-src 'self' data: https://cdnjs.cloudflare.com",
    "img-src 'self' data: blob:",
    "connect-src 'self'",
    "worker-src 'self' blob:",
    "frame-src 'self' blob:",
    "frame-ancestors 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'"
].join('; ');

/**
 * Para todas las respuestas: que el navegador no adivine tipos de archivo, que nadie incruste el sitio
 * en otra página (clickjacking), que no se envíe la dirección completa a otros sitios y que no se pida
 * cámara, micrófono ni ubicación. En producción (HTTPS), además, el navegador recuerda por un año que el
 * sitio solo se abre cifrado (HSTS): en una red wifi nadie puede hacerlo pasar por una versión sin
 * cifrar para leer la sesión.
 */
export function cabecerasDeSeguridad(_req: Request, res: Response, next: NextFunction) {
    res.setHeader('Content-Security-Policy', POLITICA_CONTENIDO);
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
