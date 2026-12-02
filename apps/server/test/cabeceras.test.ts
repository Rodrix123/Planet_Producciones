// Cabeceras de seguridad: la política de contenido (CSP) del servidor y la de nginx deben ser la misma,
// y todas las respuestas la llevan.
//
// Ejecutar:  npm run test --workspace apps/server

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { ctx, detenerServidor, iniciarServidor } from './helpers/servidor';

before(iniciarServidor);
after(detenerServidor);

// cabecerasSeguridad.ts carga auth.ts, que exige JWT_SECRET: se carga cuando el servidor de pruebas ya lo definió.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const politica = () => (require('../src/cabecerasSeguridad') as typeof import('../src/cabecerasSeguridad')).POLITICA_CONTENIDO;

describe('política de seguridad de contenido (CSP)', () => {
    it('la llevan las respuestas del servidor', async () => {
        const res = await fetch(`${ctx.base}/api/catalogo`);
        assert.equal(res.headers.get('content-security-policy'), politica());
    });

    it('no permite scripts en línea ni de cualquier sitio', () => {
        const scripts = politica().split('; ').find((d) => d.startsWith('script-src'))!;
        assert.doesNotMatch(scripts, /'unsafe-inline'|'unsafe-eval'|\*/);
        assert.match(politica(), /object-src 'none'/);
        assert.match(politica(), /frame-ancestors 'self'/);
    });

    it('nginx manda exactamente la misma política en todas las páginas', () => {
        const nginx = fs.readFileSync(path.resolve(__dirname, '..', '..', 'web', 'nginx.conf'), 'utf8');
        const encontradas = [...nginx.matchAll(/add_header Content-Security-Policy "([^"]+)" always;/g)].map((m) => m[1]);
        assert.ok(encontradas.length >= 2, 'nginx.conf debe llevar la CSP en el server y en location /');
        for (const p of encontradas) assert.equal(p, politica());
    });

    it('ninguna página tiene JavaScript en línea (la CSP lo bloquearía)', () => {
        const web = path.resolve(__dirname, '..', '..', 'web');
        for (const archivo of fs.readdirSync(web).filter((f) => f.endsWith('.html'))) {
            const html = fs.readFileSync(path.join(web, archivo), 'utf8');
            assert.doesNotMatch(html, /\son[a-z]+\s*=\s*"/i, `${archivo} tiene un manejador en línea (onclick=, onsubmit=...)`);
            for (const [etiqueta] of html.matchAll(/<script\b[^>]*>/gi)) {
                // Los datos para buscadores (ld+json) no son código: la CSP no los bloquea.
                if (/type="application\/ld\+json"/i.test(etiqueta)) continue;
                assert.match(etiqueta, /\bsrc=/, `${archivo} tiene un <script> en línea: ${etiqueta}`);
            }
        }
    });
});
