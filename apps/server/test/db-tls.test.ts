// Pruebas de la seguridad de la conexión con la base de datos (src/dbTls.ts).
//
// Las últimas levantan un servidor local que habla el saludo TLS de Postgres con certificados creados
// en el momento (necesitan `openssl`; sin él se omiten). Nunca tocan la base real.
//
// Ejecutar:  npm run test --workspace apps/server

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net, { type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import { after, before, describe, it } from 'node:test';
import { Client } from 'pg';
import { opcionesConexion } from '../src/dbTls';

const URL_BASE = 'postgresql://usuario:clave@db.example.com:5432/postgres';

/** Ejecuta algo sin que su aviso por consola ensucie la salida, y devuelve los avisos. */
function conAvisos<T>(accion: () => T): { valor: T; avisos: string[] } {
    const avisos: string[] = [];
    const original = console.warn;
    console.warn = (m: unknown) => { avisos.push(String(m)); };
    try { return { valor: accion(), avisos }; } finally { console.warn = original; }
}

const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-db-tls-'));
const en = (nombre: string) => path.join(carpeta, nombre);
after(() => fs.rmSync(carpeta, { recursive: true, force: true }));

describe('opcionesConexion', () => {
    it('sin DATABASE_CA_FILE conecta como antes (sin verificar) y lo avisa', () => {
        const { valor, avisos } = conAvisos(() => opcionesConexion({ DATABASE_URL: URL_BASE }));
        assert.deepEqual(valor, { connectionString: URL_BASE, ssl: { rejectUnauthorized: false } });
        assert.equal(avisos.length, 1);
        assert.match(avisos[0]!, /NO se verifica/);
    });

    it('con DATABASE_CA_FILE exige un certificado firmado por esa autoridad', () => {
        fs.writeFileSync(en('ca.crt'), 'CONTENIDO DE LA AUTORIDAD');
        const { valor, avisos } = conAvisos(() => opcionesConexion({ DATABASE_URL: URL_BASE, DATABASE_CA_FILE: en('ca.crt') }));
        assert.deepEqual(valor.ssl, { ca: 'CONTENIDO DE LA AUTORIDAD', rejectUnauthorized: true });
        assert.equal(valor.connectionString, URL_BASE);
        assert.deepEqual(avisos, []);
    });

    it('con DATABASE_CA_FILE quita de la URL lo que anularía la verificación y conserva lo demás', () => {
        fs.writeFileSync(en('ca.crt'), 'X');
        const url = (consulta: string) => opcionesConexion({ DATABASE_URL: URL_BASE + consulta, DATABASE_CA_FILE: en('ca.crt') }).connectionString;
        assert.equal(url('?sslmode=require'), URL_BASE);
        assert.equal(url('?sslmode=no-verify&application_name=panel&SSL=0'), `${URL_BASE}?application_name=panel`);
    });

    it('si DATABASE_CA_FILE apunta a un archivo que no existe, falla en vez de conectar sin verificar', () => {
        assert.throws(() => opcionesConexion({ DATABASE_URL: URL_BASE, DATABASE_CA_FILE: en('no-existe.crt') }));
    });
});

const hayOpenssl = (() => {
    try { execFileSync('openssl', ['version'], { stdio: 'ignore' }); return true; } catch { return false; }
})();

describe('conexión real contra un servidor local', { skip: !hayOpenssl && 'no está openssl' }, () => {
    const openssl = (...args: string[]) => execFileSync('openssl', args, { cwd: carpeta, stdio: 'ignore' });

    const crearAutoridad = (nombre: string) => openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
        '-subj', `/CN=${nombre}`, '-keyout', `${nombre}.key`, '-out', `${nombre}.crt`);

    function crearCertificado(nombre: string, dominio: string): void {
        openssl('req', '-newkey', 'rsa:2048', '-nodes', '-subj', `/CN=${dominio}`, '-keyout', `${nombre}.key`, '-out', `${nombre}.csr`);
        fs.writeFileSync(en(`${nombre}.ext`), `subjectAltName=DNS:${dominio}\n`);
        openssl('x509', '-req', '-days', '1', '-in', `${nombre}.csr`, '-CA', 'autoridad.crt', '-CAkey', 'autoridad.key',
            '-set_serial', '1', '-extfile', `${nombre}.ext`, '-out', `${nombre}.crt`);
    }

    const servidores: net.Server[] = [];

    /** Responde "S" al pedido de TLS y negocia con ese certificado; cuenta lo que el cliente envía ya cifrado. */
    async function levantar(certificado: string): Promise<{ puerto: number; recibidos: () => number }> {
        let bytes = 0;
        const contexto = tls.createSecureContext({ key: fs.readFileSync(en(`${certificado}.key`)), cert: fs.readFileSync(en(`${certificado}.crt`)) });
        const servidor = net.createServer((socket) => {
            socket.on('error', () => undefined);
            socket.once('data', () => {
                socket.write('S');
                const seguro = new tls.TLSSocket(socket, { isServer: true, secureContext: contexto });
                seguro.on('error', () => undefined);
                seguro.on('data', (d) => { bytes += d.length; seguro.destroy(); });
            });
        });
        servidores.push(servidor);
        await new Promise<void>((r) => servidor.listen(0, 'localhost', r));
        return { puerto: (servidor.address() as AddressInfo).port, recibidos: () => bytes };
    }

    async function conectar(puerto: number, extra: NodeJS.ProcessEnv, consulta = ''): Promise<NodeJS.ErrnoException> {
        const { valor } = conAvisos(() => opcionesConexion({ DATABASE_URL: `postgresql://u:c@localhost:${puerto}/db${consulta}`, ...extra }));
        const cliente = new Client({ ...valor, connectionTimeoutMillis: 5000 });
        cliente.on('error', () => undefined);
        try {
            await cliente.connect();
        } catch (error) {
            return error as NodeJS.ErrnoException;
        } finally {
            await cliente.end().catch(() => undefined);
        }
        throw new Error('El servidor de prueba nunca completa la conexión');
    }

    before(() => {
        crearAutoridad('autoridad');
        crearAutoridad('otra-autoridad');
        crearCertificado('base', 'localhost');
        crearCertificado('impostor', 'otro-servidor.example.com');
    });
    after(() => servidores.forEach((s) => s.close()));

    it('con la autoridad correcta el saludo se completa y el cliente envía sus datos', async () => {
        const s = await levantar('base');
        const error = await conectar(s.puerto, { DATABASE_CA_FILE: en('autoridad.crt') });
        assert.ok(s.recibidos() > 0, `el cliente debió enviar el inicio de sesión (${error.message})`);
    });

    it('un certificado de otra autoridad se rechaza y no se envía nada', async () => {
        const s = await levantar('base');
        const error = await conectar(s.puerto, { DATABASE_CA_FILE: en('otra-autoridad.crt') });
        assert.match(String(error.code), /CERT|SIGNATURE|SELF_SIGNED/, error.message);
        assert.equal(s.recibidos(), 0);
    });

    it('un certificado válido pero de otro servidor se rechaza, aunque la URL pida no verificar', async () => {
        const s = await levantar('impostor');
        const error = await conectar(s.puerto, { DATABASE_CA_FILE: en('autoridad.crt') }, '?sslmode=no-verify');
        assert.equal(error.code, 'ERR_TLS_CERT_ALTNAME_INVALID', error.message);
        assert.equal(s.recibidos(), 0);
    });

    it('sin DATABASE_CA_FILE se acepta cualquier certificado (por eso hay que configurarlo)', async () => {
        const s = await levantar('impostor');
        await conectar(s.puerto, {});
        assert.ok(s.recibidos() > 0);
    });
});
