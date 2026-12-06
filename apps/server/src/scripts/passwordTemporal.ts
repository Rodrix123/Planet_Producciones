// Contraseña temporal de las herramientas de cuentas (seed-usuarios.ts y reset-password.ts): la
// persona la cambia al iniciar sesión.

import crypto from 'crypto';

/**
 * Contraseña al azar de 12 caracteres, sin letras ni números que se confunden (0/O, 1/I/l).
 */
export function generarPasswordTemporal(): string {
    const alfabeto = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    let password = '';
    for (let i = 0; i < 12; i++) {
        password += alfabeto[crypto.randomInt(alfabeto.length)];
    }
    return password;
}
