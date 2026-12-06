// Reglas de los datos de contacto que verifica la sección 1 del cotizador (las mismas del servidor).

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { errorDeContacto, primerErrorDeContacto, tieneFormaDeCorreo, type DatosContacto } from '../../../packages/db/src/contacto';

const validos: DatosContacto = { nombre: 'Ana Pérez', correo: 'ana@correo.com', telefono: '3001234567', documento: '1012345678' };

describe('datos de contacto', () => {
    it('con los cuatro datos bien escritos no hay error', () => {
        assert.equal(primerErrorDeContacto(validos), '');
    });

    it('los cuatro son obligatorios, también si solo tienen espacios', () => {
        for (const campo of ['nombre', 'correo', 'telefono', 'documento'] as const) {
            for (const vacio of ['', '   ']) {
                assert.match(primerErrorDeContacto({ ...validos, [campo]: vacio }), /^Escribe/, campo);
            }
        }
    });

    it('avisa del primer campo que falla, en el orden del formulario', () => {
        assert.match(primerErrorDeContacto({ nombre: '', correo: 'mal', telefono: '', documento: '' }), /nombre/);
        assert.match(primerErrorDeContacto({ ...validos, correo: 'mal', documento: '' }), /correo/);
    });

    it('rechaza correos, teléfonos y documentos mal escritos y nombres demasiado largos', () => {
        for (const correo of ['ana', 'ana@correo', 'ana @correo.com', `${'a'.repeat(150)}@x.co`]) {
            assert.notEqual(errorDeContacto('correo', correo), '', correo);
        }
        assert.notEqual(errorDeContacto('telefono', '123'), '');
        assert.notEqual(errorDeContacto('documento', 'ninguno'), '');
        assert.notEqual(errorDeContacto('nombre', 'a'.repeat(101)), '');
    });
});

describe('forma del correo (la comparten el cotizador, las cotizaciones y los eventos)', () => {
    it('acepta una @ con algo antes, sin espacios, y un punto en el dominio con algo a cada lado', () => {
        for (const c of ['ana@correo.com', 'nombre.apellido@empresa.com.co', 'a@b.c', 'ä@ñ.ç']) assert.equal(tieneFormaDeCorreo(c), true, c);
        // Casos raros que la expresión anterior también aceptaba: se conservan para no cambiar qué correos entran.
        for (const c of ['.@a.b', 'a@.b.c', 'a@b.c.', 'a@b..c']) assert.equal(tieneFormaDeCorreo(c), true, c);
    });

    it('rechaza lo demás, incluidos los espacios de cualquier tipo', () => {
        for (const c of ['', 'ana', 'ana@', '@correo.com', 'ana@correo', 'a@b.', 'a@.b', 'a@@b.co', 'a@b.c@d.e',
            'ana @correo.com', 'ana@correo .com', 'a\t@b.c', 'a@b\n.c', 'a@b.c\u00a0', 'a@b\u2028.c']) {
            assert.equal(tieneFormaDeCorreo(c), false, JSON.stringify(c));
        }
    });

    it('un texto larguísimo se revisa al instante, y el cotizador sigue cortando en 150 caracteres', () => {
        const inicio = performance.now();
        for (const c of ['a@' + '.'.repeat(100_000) + '@', 'a@' + 'b.'.repeat(50_000), 'a'.repeat(100_000) + '@b.c']) tieneFormaDeCorreo(c);
        assert.ok(performance.now() - inicio < 500, 'debería tardar milisegundos');
        assert.equal(errorDeContacto('correo', `${'a'.repeat(145)}@b.co`), '');
        assert.equal(errorDeContacto('correo', `${'a'.repeat(146)}@b.co`), 'El correo no es válido.');
    });
});
