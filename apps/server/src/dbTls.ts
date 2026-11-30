import fs from 'node:fs';
import type { PoolConfig } from 'pg';

// Parámetros de la URL con los que `pg` arma su propia configuración TLS y pisa la de abajo.
const PARAMETROS_TLS = ['ssl', 'sslmode', 'sslrootcert', 'sslcert', 'sslkey', 'uselibpqcompat'];

function sinParametrosTls(url: string): string {
    const [base, consulta] = url.split(/\?(.*)/s);
    if (consulta === undefined) return url;
    const resto = consulta.split('&').filter((p) => !PARAMETROS_TLS.includes(p.split('=')[0]!.toLowerCase()));
    return resto.length ? `${base}?${resto.join('&')}` : base!;
}

/**
 * Cómo se conecta el servidor a la base: la URL y la seguridad de la conexión, por la que viajan los
 * datos de los clientes (nombre, teléfono, cédula).
 *
 *  - DATABASE_CA_FILE=ruta/al/certificado.crt -> SE VERIFICA que al otro lado está de verdad la base:
 *    el certificado debe estar firmado por esa autoridad y corresponder al nombre del servidor. El de
 *    Supabase se descarga en Project Settings -> Database -> SSL Configuration. Si el archivo no
 *    existe o el certificado no coincide, la conexión falla.
 *  - Sin DATABASE_CA_FILE -> la conexión va cifrada pero NO se comprueba con quién se habla (alguien
 *    en medio de la red podría hacerse pasar por la base). Se avisa en el registro.
 */
export function opcionesConexion(env: NodeJS.ProcessEnv = process.env): Pick<PoolConfig, 'connectionString' | 'ssl'> {
    const url = env.DATABASE_URL!;
    if (env.DATABASE_CA_FILE) {
        return {
            connectionString: sinParametrosTls(url),
            ssl: { ca: fs.readFileSync(env.DATABASE_CA_FILE, 'utf8'), rejectUnauthorized: true }
        };
    }
    console.warn('AVISO: falta DATABASE_CA_FILE, el certificado de la base de datos NO se verifica.');
    return { connectionString: url, ssl: { rejectUnauthorized: false } };
}
