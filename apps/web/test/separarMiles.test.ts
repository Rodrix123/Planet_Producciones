// Pruebas del separador de miles del monto de «Añadir pago» (src/shared/separarMiles.ts).
//
// Ejecutar:  npm run test --workspace apps/web

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { separarMiles } from '../src/shared/separarMiles';

describe('separar miles', () => {
    it('pone un punto cada tres dígitos, contando desde la derecha', () => {
        const casos: [string, string][] = [
            ['', ''], ['0', '0'], ['7', '7'], ['50', '50'], ['999', '999'], ['1000', '1.000'], ['15000', '15.000'],
            ['150000', '150.000'], ['1500000', '1.500.000'], ['12345678901', '12.345.678.901']
        ];
        for (const [digitos, esperado] of casos) assert.equal(separarMiles(digitos), esperado, digitos);
    });

    it('con cualquier largo: los mismos dígitos en orden, grupos de tres y el primero de uno a tres', () => {
        for (let largo = 1; largo <= 60; largo++) {
            const digitos = Array.from({ length: largo }, (_, i) => String((i * 7 + largo) % 10)).join('');
            const grupos = separarMiles(digitos).split('.');
            assert.equal(grupos.join(''), digitos, `largo ${largo}`);
            assert.ok(grupos[0]!.length >= 1 && grupos[0]!.length <= 3, `largo ${largo}`);
            assert.ok(grupos.slice(1).every((g) => g.length === 3), `largo ${largo}`);
        }
    });

    it('pegar un número larguísimo no congela el campo (con la expresión anterior tardaba segundos)', () => {
        const inicio = performance.now();
        const resultado = separarMiles('1'.repeat(200_000));
        assert.ok(performance.now() - inicio < 500, 'debería tardar milisegundos');
        assert.equal(resultado.length, 200_000 + Math.floor((200_000 - 1) / 3));
    });
});
