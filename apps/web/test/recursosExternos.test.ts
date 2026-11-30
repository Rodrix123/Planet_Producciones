// Las páginas cargan algunas librerías desde servidores ajenos (CDN). Esas librerías pueden leer
// todo lo que se escribe en la página (nombre, teléfono, cédula), así que cada una debe pedir una
// versión exacta y llevar su huella (integrity): si el archivo cambia, el navegador no lo ejecuta.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const paginas = fs.readdirSync(RAIZ).filter((f) => f.endsWith('.html'));

/** Etiquetas <script src> y <link rel="stylesheet"> que apuntan a otro servidor. */
function recursosExternos(html: string): { etiqueta: string; url: string }[] {
    return [...html.matchAll(/<(script|link)\b[^>]*>/gi)]
        .map(([etiqueta]) => etiqueta)
        .filter((etiqueta) => /^<script/i.test(etiqueta) || /rel="stylesheet"/i.test(etiqueta))
        .map((etiqueta) => ({ etiqueta, url: /\b(?:src|href)="((?:https?:)?\/\/[^"]+)"/i.exec(etiqueta)?.[1] ?? '' }))
        .filter((r) => r.url);
}

const todos = paginas.flatMap((pagina) =>
    recursosExternos(fs.readFileSync(path.join(RAIZ, pagina), 'utf8')).map((r) => ({ pagina, ...r })));

describe('librerías externas', () => {
    it('la prueba encuentra las que cargan las páginas', () => {
        assert.ok(todos.some((r) => r.pagina === 'cotizador.html' && /sweetalert2/.test(r.url)));
        assert.ok(todos.some((r) => r.pagina === 'cotizador.html' && /html2pdf/.test(r.url)));
    });

    it('todas llevan huella de integridad y se piden sin credenciales', () => {
        for (const { pagina, etiqueta, url } of todos) {
            assert.match(etiqueta, /\bintegrity="sha(256|384|512)-[A-Za-z0-9+/]+=*"/, `${pagina}: ${url}`);
            assert.match(etiqueta, /\bcrossorigin="anonymous"/, `${pagina}: ${url}`);
        }
    });

    it('todas piden una versión exacta y un archivo concreto', () => {
        for (const { pagina, url } of todos) {
            assert.match(url, /(@|\/)\d+\.\d+\.\d+\/.+\.(js|css)$/, `${pagina}: ${url}`);
        }
    });

    it('una misma librería usa la misma versión y huella en todas las páginas', () => {
        const huellas = new Map<string, string>();
        for (const { pagina, etiqueta, url } of todos) {
            const libreria = url.replace(/(@|\/)\d+\.\d+\.\d+\//, '$1*/');
            const actual = `${url} ${/integrity="([^"]+)"/.exec(etiqueta)?.[1]}`;
            assert.equal(huellas.get(libreria) ?? actual, actual, pagina);
            huellas.set(libreria, actual);
        }
    });
});
