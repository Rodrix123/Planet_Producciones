// Pruebas del formato de correo de las cuentas de acceso (src/formatoCorreo.ts): acepta y rechaza lo mismo
// que la expresión que reemplaza, y un texto larguísimo se revisa tan rápido como uno corto.
//
// Ejecutar:  npm run test --workspace apps/server

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { esCorreoValido } from '../src/formatoCorreo';

describe('formato del correo', () => {
    it('acepta una @ con algo antes, sin espacios, y un punto en el dominio con algo a cada lado', () => {
        for (const c of ['pedro@prueba.co', 'nombre.apellido@empresa.com.co', 'a@b.c', 'ä@ñ.ç']) {
            assert.equal(esCorreoValido(c), true, c);
        }
        // Casos raros que la expresión anterior también aceptaba: se conservan para no cambiar qué correos entran.
        for (const c of ['.@a.b', 'a@.b.c', 'a@b.c.', 'a@b..c']) assert.equal(esCorreoValido(c), true, c);
    });

    it('rechaza lo demás', () => {
        for (const c of ['', 'sin-arroba', '@prueba.co', 'a@', 'a@b', 'a@b.', 'a@.b', 'a@b.c@d.e', 'a@@b.c',
            'a b@c.d', 'a@b .c', 'a@b.c ', ' a@b.c', 'a\t@b.c', 'a@b\n.c', 'a@b.c\u00a0', 'a@b\u2028.c']) {
            assert.equal(esCorreoValido(c), false, JSON.stringify(c));
        }
    });

    it('un texto larguísimo se revisa al instante (con la expresión anterior tardaba segundos)', () => {
        const inicio = performance.now();
        for (const c of ['a@' + '.'.repeat(100_000) + '@', 'a@' + 'b.'.repeat(50_000), 'a'.repeat(100_000) + '@b.c']) esCorreoValido(c);
        assert.ok(performance.now() - inicio < 500, 'debería tardar milisegundos');
    });
});
