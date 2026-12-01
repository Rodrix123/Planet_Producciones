// Envío del token contra peticiones falsificadas desde la web (src/shared/csrf.ts).

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { fetchConCsrf } from '../src/shared/csrf';

const global_ = globalThis as unknown as { document?: { cookie: string }; fetch: typeof fetch };
const fetchOriginal = global_.fetch;
let enviados: Headers[] = [];

/** Sustituye fetch: cada llamada responde con el siguiente elemento de la lista. */
function responder(...respuestas: (() => Response)[]): void {
    global_.fetch = (async (_url: string, opciones: RequestInit = {}) => {
        enviados.push(new Headers(opciones.headers));
        return respuestas[Math.min(enviados.length, respuestas.length) - 1]!();
    }) as typeof fetch;
}

const ok = () => new Response('{}', { status: 200 });
const rechazoCsrf = () => new Response('{}', { status: 403, headers: { 'X-CSRF-Reintentar': '1' } });

beforeEach(() => { enviados = []; global_.document = { cookie: '' }; });
afterEach(() => { global_.fetch = fetchOriginal; delete global_.document; });

describe('fetchConCsrf', () => {
    it('copia la cookie pp_csrf en la cabecera y conserva las demás', async () => {
        global_.document!.cookie = 'otra=1; pp_csrf=abc_-123; mas=2';
        responder(ok);
        await fetchConCsrf('/api/x', { method: 'POST', headers: { 'Content-Type': 'application/json' } });
        assert.equal(enviados[0]!.get('x-csrf-token'), 'abc_-123');
        assert.equal(enviados[0]!.get('content-type'), 'application/json');
    });

    it('sin cookie (página pública) no añade nada', async () => {
        responder(ok);
        await fetchConCsrf('/api/x', { method: 'POST' });
        assert.equal(enviados[0]!.get('x-csrf-token'), null);
        assert.equal(enviados.length, 1);
    });

    it('si el servidor rechaza el token, repite una vez con la cookie nueva', async () => {
        responder(() => { global_.document!.cookie = 'pp_csrf=nuevo'; return rechazoCsrf(); }, ok);
        const r = await fetchConCsrf('/api/x', { method: 'POST' });
        assert.equal(r.status, 200);
        assert.deepEqual(enviados.map((h) => h.get('x-csrf-token')), [null, 'nuevo']);
    });

    it('no repite más de una vez', async () => {
        responder(rechazoCsrf);
        assert.equal((await fetchConCsrf('/api/x', { method: 'POST' })).status, 403);
        assert.equal(enviados.length, 2);
    });

    it('un 403 por permisos no se repite', async () => {
        responder(() => new Response('{}', { status: 403 }));
        await fetchConCsrf('/api/x', { method: 'DELETE' });
        assert.equal(enviados.length, 1);
    });
});
