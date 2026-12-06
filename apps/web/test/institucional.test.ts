// Recorridos de texto de la web institucional: la auditoría (contraseñas escritas y url() de los CSS) y el
// plugin de contenido (marcadores sin procesar). Reemplazan expresiones que retrocedían y detectan lo mismo.
//
// Ejecutar:  npm run test --workspace apps/web

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { pareceContrasena, urlsDeCss } from '../institucional/auditoria';
import { marcadorSobrante } from '../institucional/plugin-contenido';

/** Con la expresión anterior, estos textos tardaban segundos; ahora, milisegundos. */
function esRapido(revisar: () => unknown): boolean {
    const inicio = performance.now();
    revisar();
    return performance.now() - inicio < 500;
}

describe('auditoría: contraseñas escritas', () => {
    it('detecta la palabra, «:» o «=» y un valor entre comillas de al menos tres caracteres', () => {
        for (const texto of ['clave: "abc"', "password = 'x1y2'", '"password": "secreto"', 'CONTRASEÑA="abcd"', "passwd:'abc'",
            'const config = { clave : "a b" }', 'clave: "abc\'']) {
            assert.equal(pareceContrasena(texto), true, texto);
        }
    });

    it('no la ve si falta «:» o «=», faltan las comillas o el valor es corto o no se cierra', () => {
        for (const texto of ['clave: "ab"', 'clave: "abc', 'clave "abc"', 'password: abc', "clave: ''",
            'la clave del éxito es "constancia"', 'clave: "a\'b"', 'passwordx: "abcd"']) {
            assert.equal(pareceContrasena(texto), false, texto);
        }
    });

    it('un texto larguísimo se revisa al instante', () => {
        assert.ok(esRapido(() => pareceContrasena('clave' + ' '.repeat(200_000))));
        assert.ok(esRapido(() => pareceContrasena('clave="' + 'a'.repeat(200_000))));
    });
});

describe('auditoría: url() de los CSS', () => {
    it('lee cada url() en orden, sin las comillas ni los espacios del principio', () => {
        assert.deepEqual(urlsDeCss('a{background:url(fondo.png)}'), ['fondo.png']);
        assert.deepEqual(urlsDeCss(`.a{background:url('img/a.webp')} .b{mask:url("b.svg")}`), ['img/a.webp', 'b.svg']);
        assert.deepEqual(urlsDeCss('url( "c.png" )'), ['c.png']);
        assert.deepEqual(urlsDeCss('url(data:image/png;base64,AAA)'), ['data:image/png;base64,AAA']);
        assert.deepEqual(urlsDeCss('url(/assets/fuente.woff2?v=2#x)'), ['/assets/fuente.woff2?v=2#x']);
    });

    it('conserva los casos límite de antes', () => {
        // Sin comillas, los espacios del final quedan en el valor (y la auditoría avisa que ese archivo no existe).
        assert.deepEqual(urlsDeCss('url( d.png )'), ['d.png ']);
        // Una comilla que solo abre o solo cierra no impide leerlo; una comilla por dentro, sí.
        assert.deepEqual(urlsDeCss("url('a)"), ['a']);
        assert.deepEqual(urlsDeCss("url(a')"), ['a']);
        assert.deepEqual(urlsDeCss("url(a'b)"), []);
        assert.deepEqual(urlsDeCss(`url('a"b')`), []);
        // Vacío o sin cerrar: no hay valor.
        assert.deepEqual(urlsDeCss('url()'), []);
        assert.deepEqual(urlsDeCss("url('')"), []);
        assert.deepEqual(urlsDeCss('url(sin-cerrar.png'), []);
    });

    it('un url( sin cerrar o con muchos espacios se revisa al instante', () => {
        assert.ok(esRapido(() => urlsDeCss('url(' + ' '.repeat(200_000))));
        assert.ok(esRapido(() => urlsDeCss('url(' + ' '.repeat(200_000) + 'x')));
        assert.ok(esRapido(() => urlsDeCss("url('''".repeat(30_000) + ')')));
    });
});

describe('plugin de contenido: marcadores sin procesar', () => {
    it('no encuentra nada en un HTML ya procesado', () => {
        assert.equal(marcadorSobrante('<p>Hola</p><!-- comentario normal --><p>{ llaves sueltas }</p>'), null);
    });

    it('devuelve el primer marcador que quedó, tal como aparece en el HTML', () => {
        assert.equal(marcadorSobrante('<p>{{dato:telefono}}</p>'), '{{dato:telefono}}');
        assert.equal(marcadorSobrante('<!-- pendiente:telefono -->texto<!-- /pendiente -->'), '<!-- pendiente:telefono -->');
        assert.equal(marcadorSobrante('<!--/si-hay-fotos-->'), '<!--/si-hay-fotos-->');
        assert.equal(marcadorSobrante('<!-- pendiente --> y luego {{x}}'), '<!-- pendiente -->');
        assert.equal(marcadorSobrante('{{x}} y luego <!-- pendiente -->'), '{{x}}');
    });

    it('conserva lo que no detectaba: llaves cerradas con una sola «}» o comentarios sin «-->»', () => {
        assert.equal(marcadorSobrante('texto {{dato:x} y }}'), null);
        assert.equal(marcadorSobrante('<!-- pendiente sin cerrar'), null);
        assert.equal(marcadorSobrante('<!-- pendiente > -->'), null);
    });

    it('muchos «{{» o comentarios sin cerrar se revisan al instante', () => {
        assert.ok(esRapido(() => marcadorSobrante('{{'.repeat(100_000))));
        assert.ok(esRapido(() => marcadorSobrante('<!--pendiente'.repeat(15_000))));
    });
});
