// Reglas de los datos de contacto que verifica la sección 1 del cotizador (las mismas del servidor).

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { errorDeContacto, primerErrorDeContacto, type DatosContacto } from '../../../packages/db/src/contacto';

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
