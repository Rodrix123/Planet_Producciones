// Herramienta de línea de comandos: genera una contraseña temporal nueva para una cuenta.
//   npm run reset:password -- correo@ejemplo.com
// La persona deberá cambiarla al iniciar sesión. Solo toca esa cuenta (no las otras).

import 'dotenv/config';
import { pool } from '../db';
import { supabaseAdmin } from '../supabaseAdmin';
import { generarPasswordTemporal } from './passwordTemporal';

async function main() {
    const correo = process.argv[2]?.trim().toLowerCase();
    if (!correo) {
        console.error('Uso: npm run reset:password -- <correo>');
        process.exit(1);
    }

    const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page: 1, perPage: 200 });
    if (error) throw error;
    const usuario = data.users.find((u) => u.email?.toLowerCase() === correo);

    if (!usuario) {
        console.error(`No existe ninguna cuenta con el correo ${correo}`);
        process.exit(1);
    }

    const password = generarPasswordTemporal();
    const { error: errorUpdate } = await supabaseAdmin.auth.admin.updateUserById(usuario.id, { password });
    if (errorUpdate) throw errorUpdate;

    await pool.query('update profiles set debe_cambiar_password = true where id = $1', [usuario.id]);
    await pool.end();

    console.log(`\nContraseña temporal para ${correo}:\n\n  ${password}\n`);
    console.log('Debe cambiarla al iniciar sesión.\n');
}

main().catch((err) => {
    console.error('Error ejecutando el reset:', err);
    process.exit(1);
});
