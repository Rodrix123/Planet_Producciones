// Pruebas de las reglas para una contraseña nueva (src/passwordSegura.ts).
//
// Ejecutar:  npm run test --workspace apps/server

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PASSWORD_MIN, problemaConPassword } from '../src/passwordSegura';

const maritza = { nombre: 'Maritza Gómez', correo: 'maritza@planetproducciones.com' };

describe('contraseñas que se aceptan', () => {
    it('frases largas o claves al azar, sin nada personal ni común', () => {
        for (const p of ['Luna-verde-de-agosto', 'xK7#mPq2vR9!', 'tres gatos azules 47', 'ZQ8M4TRW2KPN', 'clave-larga-1']) {
            assert.equal(problemaConPassword(p, maritza), null, p);
        }
    });

    it('la temporal al azar del script de reinicio (12 letras y números) cumple', () => {
        assert.equal(problemaConPassword('K7M2Q9RXT4PW'), null);
    });
});

describe('contraseñas que se rechazan', () => {
    const rechazada = (p: unknown, persona = maritza) => assert.notEqual(problemaConPassword(p, persona), null, String(p));

    it('vacía, no texto o más corta que el mínimo', () => {
        for (const p of ['', undefined, null, 12345678901, ['abcdefghijk'], 'Corta1!', 'x'.repeat(PASSWORD_MIN - 1)]) rechazada(p);
    });

    it('más de 72 bytes (Supabase ignora el resto) o con espacios al inicio o al final', () => {
        rechazada('Ñandú'.repeat(15));
        rechazada(' Luna-verde-de-agosto');
        rechazada('Luna-verde-de-agosto ');
    });

    it('solo números, repeticiones y secuencias', () => {
        for (const p of ['3001234567', '1029384756', 'aaaaaaaaaaaa', 'abababababab', 'Clave123456!', 'qwertyuiop12', 'xx987654321']) rechazada(p);
    });

    it('palabras comunes o de la empresa, aunque lleven números o mayúsculas', () => {
        for (const p of ['Password2026', 'Contraseña!!', 'Planet2026!!', 'PlanetProducciones', 'eventos2026x', 'Colombia#2026']) rechazada(p);
    });

    it('el nombre o el correo de la persona', () => {
        for (const p of ['Maritza-2026!', 'GOMEZ.segura9', 'xxmaritzaxx77']) rechazada(p);
        // Sin tildes también: "gomez" aparece aunque el nombre sea "Gómez".
        rechazada('soy-gomez-feliz');
    });

    it('el mensaje dice qué corregir', () => {
        assert.match(problemaConPassword('corta') ?? '', /al menos 10 caracteres/);
        assert.match(problemaConPassword('Maritza-2026!', maritza) ?? '', /nombre ni tu correo/);
        assert.match(problemaConPassword('Planet2026!!') ?? '', /común/);
    });
});
