// Pruebas del cifrado de datos sensibles (packages/db/src/cifrado.ts) y de que la nómina y los PQRS
// quedan cifrados en la base pero se ven normales en el panel.
//
// Ejecutar:  npm run test --workspace apps/server

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import { cifrar, descifrar, descifrarCampos, ErrorCifrado, estaCifrado, verificarClaveCifrado } from '@my-app/db/cifrado';
import { api, ctx, detenerServidor, iniciarServidor, PDF_VALIDO, reiniciarDatos } from './helpers/servidor';

const CLAVE_A = Buffer.alloc(32, 7).toString('base64');
const CLAVE_B = Buffer.alloc(32, 9).toString('base64');

/** Corre `fn` con otras claves y deja las de antes al terminar. */
function conClaves(actual: string | undefined, anterior: string | undefined, fn: () => void): void {
    const antes = [process.env.CLAVE_CIFRADO_DATOS, process.env.CLAVE_CIFRADO_DATOS_ANTERIOR];
    const poner = (nombre: string, valor: string | undefined) => {
        if (valor === undefined) delete process.env[nombre];
        else process.env[nombre] = valor;
    };
    try {
        poner('CLAVE_CIFRADO_DATOS', actual);
        poner('CLAVE_CIFRADO_DATOS_ANTERIOR', anterior);
        verificarClaveCifrado();
        fn();
    } finally {
        poner('CLAVE_CIFRADO_DATOS', antes[0]);
        poner('CLAVE_CIFRADO_DATOS_ANTERIOR', antes[1]);
        verificarClaveCifrado();
    }
}

before(iniciarServidor);
after(detenerServidor);
beforeEach(reiniciarDatos);

describe('módulo de cifrado', () => {
    it('cifra y descifra; el texto guardado no deja ver el dato', () => {
        const c = cifrar('1020304050')!;
        assert.ok(estaCifrado(c));
        assert.ok(!c.includes('1020304050'));
        assert.equal(descifrar(c), '1020304050');
        assert.equal(descifrar(cifrar('Ñandú áéí 😀')), 'Ñandú áéí 😀');
    });

    it('el mismo dato cifrado dos veces da textos distintos (IV aleatorio)', () => {
        assert.notEqual(cifrar('3001112233'), cifrar('3001112233'));
    });

    it('null, vacío y números', () => {
        assert.equal(cifrar(null), null);
        assert.equal(cifrar(undefined), null);
        assert.equal(cifrar(''), '');
        assert.equal(descifrar(null), null);
        assert.equal(descifrar(cifrar(1800000)), '1800000');
    });

    it('no cifra dos veces', () => {
        const c = cifrar('dato')!;
        assert.equal(cifrar(c), c);
    });

    it('los datos viejos sin cifrar se leen igual', () => {
        assert.equal(descifrar('3001112233'), '3001112233');
        assert.deepEqual(descifrarCampos({ a: 'x', b: cifrar('y'), c: 5 }, ['a', 'b']), { a: 'x', b: 'y', c: 5 });
    });

    it('detecta un dato alterado', () => {
        const c = cifrar('1020304050')!;
        const alterado = c.slice(0, -2) + (c.endsWith('A') ? 'BB' : 'AA');
        assert.throws(() => descifrar(alterado), ErrorCifrado);
        assert.throws(() => descifrar('enc:v1:abc'), ErrorCifrado);
    });

    it('con otra clave no se puede leer', () => {
        let c = '';
        conClaves(CLAVE_B, undefined, () => { c = cifrar('secreto')!; });
        assert.throws(() => descifrar(c), ErrorCifrado);
    });

    it('cambio de clave: con la anterior configurada se leen los datos viejos y se escribe con la nueva', () => {
        const viejo = cifrar('dato viejo')!; // con CLAVE_A
        conClaves(CLAVE_B, CLAVE_A, () => {
            assert.equal(descifrar(viejo), 'dato viejo');
            const nuevo = cifrar('dato nuevo')!;
            conClaves(CLAVE_B, undefined, () => assert.equal(descifrar(nuevo), 'dato nuevo'));
        });
    });

    it('sin clave o con una clave inválida no arranca', () => {
        assert.throws(() => conClaves(undefined, undefined, () => {}), /Falta configurar CLAVE_CIFRADO_DATOS/);
        assert.throws(() => conClaves('corta', undefined, () => {}), /32 bytes/);
        assert.throws(() => conClaves(CLAVE_A, 'corta', () => {}), /CLAVE_CIFRADO_DATOS_ANTERIOR/);
    });
});

describe('nómina cifrada', () => {
    const datos = { nombre: 'Luis Rojas', documento: '1020304050', telefono: '3001112233', salario: 1800000, numeroCuenta: '987654321', banco: 'Bancolombia', tipoContrato: 'con_contrato' };

    it('en la base quedan cifrados documento, teléfono, salario, cuenta y banco; el panel los ve normales', async () => {
        const creado = (await api('POST', '/api/empleados', datos)).json;
        const fila = (await ctx.db.query('SELECT nombre, documento, telefono, salario, numero_cuenta, banco FROM empleados')).rows[0] as Record<string, string>;
        for (const campo of ['documento', 'telefono', 'salario', 'numero_cuenta', 'banco']) {
            assert.ok(estaCifrado(fila[campo]), `${campo} no quedó cifrado`);
        }
        assert.equal(fila.nombre, 'Luis Rojas');

        const leido = (await api('GET', `/api/empleados/${creado.id}`)).json;
        assert.deepEqual(
            [leido.documento, leido.telefono, leido.salario, leido.numeroCuenta, leido.banco],
            ['1020304050', '3001112233', 1800000, '987654321', 'Bancolombia']
        );
        const lista = (await api('GET', '/api/empleados')).json;
        assert.equal(lista[0].documentoOculto, '•••• 4050');
        assert.equal(lista[0].numeroCuentaOculto, '•••• 4321');
    });

    it('al editar se vuelve a cifrar', async () => {
        const creado = (await api('POST', '/api/empleados', datos)).json;
        await api('PUT', `/api/empleados/${creado.id}`, { salario: 2000000, telefono: '3109998877' });
        const fila = (await ctx.db.query('SELECT salario, telefono FROM empleados')).rows[0] as Record<string, string>;
        assert.ok(estaCifrado(fila.salario) && estaCifrado(fila.telefono));
        const leido = (await api('GET', `/api/empleados/${creado.id}`)).json;
        assert.deepEqual([leido.salario, leido.telefono, leido.documento], [2000000, '3109998877', '1020304050']);
    });

    it('un empleado guardado antes del cifrado (sin cifrar) se sigue viendo bien', async () => {
        const { rows } = await ctx.db.query<{ id: string }>(
            `INSERT INTO empleados (nombre, documento, salario, tipo_contrato) VALUES ('Viejo', '123456789', '1500000', 'con_contrato') RETURNING id::text AS id`
        );
        const leido = (await api('GET', `/api/empleados/${rows[0]!.id}`)).json;
        assert.deepEqual([leido.documento, leido.salario], ['123456789', 1500000]);
    });
});

describe('PQRS cifrado', () => {
    it('el teléfono queda cifrado en la base y la secretaria lo ve normal', async () => {
        const r = await api('POST', '/api/pqrs', { nombre: 'Ana', correo: 'ana@correo.co', telefono: '3001234567', mensaje: 'Hola' }, null);
        assert.equal(r.status, 201, JSON.stringify(r.json));
        const fila = (await ctx.db.query('SELECT telefono FROM pqrs')).rows[0] as { telefono: string };
        assert.ok(estaCifrado(fila.telefono));
        const lista = (await api('GET', '/api/pqrs', undefined, ctx.tokenSecretaria)).json;
        assert.equal(lista[0].telefono, '3001234567');
    });
});

describe('script npm run cifrar:datos', () => {
    // El pool del servidor (src/db) ya es el de la base de pruebas: iniciarServidor sustituyó pg.Pool.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const script = () => require('../src/scripts/cifrar-datos') as typeof import('../src/scripts/cifrar-datos');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const pool = () => (require('../src/db') as typeof import('../src/db')).pool as unknown as Parameters<ReturnType<typeof script>['ejecutar']>[0];

    async function datosViejos(): Promise<string> {
        await ctx.db.exec(`
            INSERT INTO users (email, name, phone, documento) VALUES ('ana@correo.co', 'Ana', '3001112233', '1020304050');
            INSERT INTO quote (total, client_id, cliente_nombre, cliente_telefono, cliente_documento) VALUES (0, 1, 'Ana', '3001112233', '1020304050');
            INSERT INTO pqrs (nombre, correo, telefono, mensaje) VALUES ('Beto', 'b@correo.co', '3109998877', 'Hola');
        `);
        const { rows } = await ctx.db.query<{ id: string }>(
            `INSERT INTO empleados (nombre, documento, telefono, salario, numero_cuenta, banco, tipo_contrato)
             VALUES ('Luis', '99887766', '3005556677', '1800000', '123456789', 'Bancolombia', 'con_contrato') RETURNING id::text AS id`
        );
        return rows[0]!.id;
    }

    const silencio = async <T>(fn: () => Promise<T>): Promise<T> => {
        const log = console.log;
        console.log = () => undefined;
        try { return await fn(); } finally { console.log = log; }
    };

    it('cifra todo lo existente, se puede repetir sin cambiar nada y se puede revertir', async () => {
        const idEmpleado = await datosViejos();
        const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-contratos-'));
        fs.writeFileSync(path.join(carpeta, '1-1.pdf'), PDF_VALIDO);

        // Simular no escribe nada.
        assert.equal(await silencio(() => script().ejecutar(pool(), { simular: true, carpetaContratos: carpeta })), 4);
        assert.equal((await ctx.db.query<{ phone: string }>('SELECT phone FROM users')).rows[0]!.phone, '3001112233');
        assert.deepEqual(fs.readFileSync(path.join(carpeta, '1-1.pdf')), PDF_VALIDO);

        assert.equal(await silencio(() => script().ejecutar(pool(), { carpetaContratos: carpeta })), 4);
        const emp = (await ctx.db.query<Record<string, string>>('SELECT documento, telefono, salario, numero_cuenta, banco FROM empleados')).rows[0]!;
        const cli = (await ctx.db.query<Record<string, string>>('SELECT phone, documento FROM users')).rows[0]!;
        const cot = (await ctx.db.query<Record<string, string>>('SELECT cliente_telefono, cliente_documento FROM quote')).rows[0]!;
        const pq = (await ctx.db.query<Record<string, string>>('SELECT telefono FROM pqrs')).rows[0]!;
        for (const v of [...Object.values(emp), ...Object.values(cli), ...Object.values(cot), pq.telefono]) assert.ok(estaCifrado(v), v);
        assert.ok(!fs.readFileSync(path.join(carpeta, '1-1.pdf')).subarray(0, 5).equals(Buffer.from('%PDF-')));

        // El panel los sigue viendo igual.
        const leido = (await api('GET', `/api/empleados/${idEmpleado}`)).json;
        assert.deepEqual([leido.documento, leido.salario, leido.banco], ['99887766', 1800000, 'Bancolombia']);

        // Repetirlo no cambia nada.
        assert.equal(await silencio(() => script().ejecutar(pool(), { carpetaContratos: carpeta })), 0);

        // Revertir deja todo como estaba.
        assert.equal(await silencio(() => script().ejecutar(pool(), { revertir: true, carpetaContratos: carpeta })), 4);
        assert.deepEqual((await ctx.db.query('SELECT documento, salario, banco FROM empleados')).rows[0], { documento: '99887766', salario: '1800000', banco: 'Bancolombia' });
        assert.deepEqual((await ctx.db.query('SELECT phone, documento FROM users')).rows[0], { phone: '3001112233', documento: '1020304050' });
        assert.deepEqual(fs.readFileSync(path.join(carpeta, '1-1.pdf')), PDF_VALIDO);
    });

    it('con la clave anterior configurada, vuelve a cifrar con la nueva', async () => {
        await datosViejos();
        await silencio(() => script().ejecutar(pool(), { carpetaContratos: fs.mkdtempSync(path.join(os.tmpdir(), 'pp-contratos-')) }));
        const antes = (await ctx.db.query<{ phone: string }>('SELECT phone FROM users')).rows[0]!.phone;
        const claveVieja = process.env.CLAVE_CIFRADO_DATOS!;
        process.env.CLAVE_CIFRADO_DATOS = CLAVE_B;
        process.env.CLAVE_CIFRADO_DATOS_ANTERIOR = claveVieja;
        try {
            assert.equal(await silencio(() => script().ejecutar(pool(), { carpetaContratos: fs.mkdtempSync(path.join(os.tmpdir(), 'pp-contratos-')) })), 4);
            delete process.env.CLAVE_CIFRADO_DATOS_ANTERIOR;
            verificarClaveCifrado();
            const despues = (await ctx.db.query<{ phone: string }>('SELECT phone FROM users')).rows[0]!.phone;
            assert.notEqual(despues, antes);
            assert.equal(descifrar(despues), '3001112233'); // se lee solo con la nueva
        } finally {
            process.env.CLAVE_CIFRADO_DATOS = claveVieja;
            delete process.env.CLAVE_CIFRADO_DATOS_ANTERIOR;
            verificarClaveCifrado();
        }
    });
});
