// Herramienta de línea de comandos: cifra (o descifra) los datos sensibles que ya están en la base.
//
//   npm run cifrar:datos -- --simular    cuenta qué cambiaría, sin escribir nada
//   npm run cifrar:datos                 cifra todo lo que aún esté sin cifrar
//   npm run cifrar:datos -- --revertir   deja todo otra vez sin cifrar (para volver atrás)
//
// También sirve después de cambiar la clave (CLAVE_CIFRADO_DATOS_ANTERIOR): vuelve a cifrar con la
// clave nueva todo lo que estaba con la anterior.
//
// También cifra los contratos firmados que ya están en el disco (uploads/contratos-firmados).
//
// Antes hay que aplicar la migración 20261201120000_columnas_para_datos_cifrados.sql (las columnas
// deben ser de texto). Todo va en una sola transacción: si algo falla, no se cambia nada. Antes de
// guardar cada dato se comprueba que al descifrarlo dé exactamente el original.

import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { archivoCifrado, cifrar, cifrarArchivo, descifrar, descifrarArchivo, estaCifrado, verificarClaveCifrado } from '@my-app/db/cifrado';
import { pool } from '../db';
import { CARPETA_SUBIDAS } from '../rutas';

/** Tablas y columnas que se guardan cifradas. Debe coincidir con lo que cifra el servidor. */
const CAMPOS: { tabla: string; columnas: string[] }[] = [
    { tabla: 'empleados', columnas: ['documento', 'telefono', 'salario', 'numero_cuenta', 'banco'] },
    { tabla: 'users', columnas: ['phone', 'documento'] },
    { tabla: 'quote', columnas: ['cliente_telefono', 'cliente_documento'] },
    { tabla: 'pqrs', columnas: ['telefono'] }
];

/** Lo único que se necesita de la base: permite probar el script sobre la base de pruebas. */
interface Base {
    query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
    connect(): Promise<{ query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>; release(): void }>;
}

export interface Opciones {
    revertir?: boolean;
    simular?: boolean;
    /** Carpeta de los contratos firmados (por defecto la del servidor). */
    carpetaContratos?: string;
}

let revertir = false;
let simular = false;

/** El valor que debe quedar guardado: cifrado con la clave actual, o sin cifrar si se revierte. */
function valorFinal(valor: string | null): string | null {
    if (valor === null || valor === '') return valor;
    const original = descifrar(valor);
    if (revertir) return original;
    // Ya cifrado con la clave actual: se deja igual (descifrar con la anterior lo reescribe con la nueva).
    if (estaCifrado(valor) && seLeeConLaClaveActual(valor)) return valor;
    const nuevo = cifrar(original)!;
    if (descifrar(nuevo) !== original) throw new Error('El dato cifrado no se pudo comprobar: no se guardó nada.');
    return nuevo;
}

function seLeeConLaClaveActual(valor: string): boolean {
    const anterior = process.env.CLAVE_CIFRADO_DATOS_ANTERIOR;
    if (!anterior) return true;
    delete process.env.CLAVE_CIFRADO_DATOS_ANTERIOR;
    verificarClaveCifrado();
    try {
        descifrar(valor);
        return true;
    } catch {
        return false;
    } finally {
        process.env.CLAVE_CIFRADO_DATOS_ANTERIOR = anterior;
        verificarClaveCifrado();
    }
}

async function comprobarColumnas(db: Base): Promise<void> {
    const { rows } = await db.query<{ tabla: string; columna: string; tipo: string }>(
        `select table_name as tabla, column_name as columna, data_type as tipo
           from information_schema.columns
          where table_schema = 'public'
            and (table_name, column_name) in (('users', 'phone'), ('quote', 'cliente_telefono'), ('empleados', 'salario'))`
    );
    const noTexto = rows.filter((r) => r.tipo !== 'text');
    if (noTexto.length > 0 && !revertir) {
        throw new Error(
            `Primero aplica la migración 20261201120000_columnas_para_datos_cifrados.sql: ${noTexto.map((r) => `${r.tabla}.${r.columna} es ${r.tipo}`).join(', ')}.`
        );
    }
}

/** Contratos firmados en el disco: se cifran (o descifran) uno por uno, sin dejar archivos a medias. */
function procesarArchivos(carpeta: string): void {
    if (!fs.existsSync(carpeta)) return;
    const archivos = fs.readdirSync(carpeta).filter((f) => f.endsWith('.pdf'));
    let cambiados = 0;
    for (const nombre of archivos) {
        const ruta = path.join(carpeta, nombre);
        const contenido = fs.readFileSync(ruta);
        const original = descifrarArchivo(contenido);
        if (revertir ? !archivoCifrado(contenido) : archivoCifrado(contenido)) continue;
        cambiados++;
        if (simular) continue;
        const nuevo = revertir ? original : cifrarArchivo(original);
        if (!descifrarArchivo(nuevo).equals(original)) throw new Error(`No se pudo comprobar ${nombre}: no se cambió.`);
        // Se escribe al lado y se reemplaza: si algo se corta, el original sigue entero.
        fs.writeFileSync(`${ruta}.tmp`, nuevo);
        fs.renameSync(`${ruta}.tmp`, ruta);
    }
    console.log(`contratos firmados (disco): ${cambiados} de ${archivos.length} archivos ${simular ? 'cambiarían' : revertir ? 'descifrados' : 'cifrados'}`);
}

/** Cifra (o descifra) todo. Devuelve cuántas filas cambiaron (o cambiarían, si se simula). */
export async function ejecutar(db: Base, opciones: Opciones = {}): Promise<number> {
    revertir = !!opciones.revertir;
    simular = !!opciones.simular;
    const carpetaContratos = opciones.carpetaContratos ?? path.join(CARPETA_SUBIDAS, 'contratos-firmados');
    verificarClaveCifrado();
    await comprobarColumnas(db);

    const cliente = await db.connect();
    try {
        await cliente.query('begin');
        let total = 0;
        for (const { tabla, columnas } of CAMPOS) {
            const { rows } = await cliente.query<Record<string, string | null>>(
                `select id::text as id, ${columnas.map((c) => `${c}::text as ${c}`).join(', ')} from public.${tabla}`
            );
            let cambiadas = 0;
            for (const fila of rows) {
                const cambios = columnas.filter((c) => valorFinal(fila[c]) !== fila[c]);
                if (cambios.length === 0) continue;
                cambiadas++;
                if (simular) continue;
                await cliente.query(
                    `update public.${tabla} set ${cambios.map((c, i) => `${c} = $${i + 2}`).join(', ')} where id::text = $1`,
                    [fila.id, ...cambios.map((c) => valorFinal(fila[c]))]
                );
            }
            total += cambiadas;
            console.log(`${tabla}: ${cambiadas} de ${rows.length} filas ${simular ? 'cambiarían' : revertir ? 'descifradas' : 'cifradas'}`);
        }
        if (simular) {
            procesarArchivos(carpetaContratos);
            await cliente.query('rollback');
            console.log(`\nSimulación: ${total} filas cambiarían. No se escribió nada.`);
        } else {
            await cliente.query('commit');
            procesarArchivos(carpetaContratos);
            console.log(`\nListo: ${total} filas ${revertir ? 'descifradas' : 'cifradas'}.`);
        }
        return total;
    } catch (error) {
        await cliente.query('rollback');
        throw error;
    } finally {
        cliente.release();
    }
}

// Desde la línea de comandos (npm run cifrar:datos), no cuando lo cargan las pruebas.
if (require.main === module) {
    ejecutar(pool as unknown as Base, { revertir: process.argv.includes('--revertir'), simular: process.argv.includes('--simular') })
        .catch((error: Error) => {
            console.error('\nNo se cambió nada en la base:', error.message);
            process.exitCode = 1;
        })
        .finally(() => pool.end());
}
