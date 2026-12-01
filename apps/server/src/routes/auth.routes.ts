// Rutas de autenticación (/api/auth): iniciar y cerrar sesión, saber quién está conectado y
// cambiar la contraseña.
// El correo y la contraseña se verifican con Supabase Auth; la sesión es una cookie httpOnly
// firmada por este servidor (ver auth.ts).

import { Router } from 'express';
import { pool } from '../db';
import { asyncHandler } from '../asyncHandler';
import { limiteLogin, limitePanel } from '../limitador';
import { olvidarCuenta } from '../cuentaSesion';
import { problemaConPassword } from '../passwordSegura';
import { supabaseAdmin, supabaseAnon } from '../supabaseAdmin';
import {
    COOKIE_NAME,
    cookieOptions,
    requireAuth,
    ROLES_DEL_PANEL,
    signSessionToken,
    type UsuarioRol,
    type UsuarioSesion
} from '../auth';

export const authRouter = Router();

// Inicio de sesión: valida correo y contraseña en Supabase Auth, busca el rol del perfil y deja
// la sesión en una cookie. Los mensajes de error no dicen cuál de los dos datos falló. Tras 8 intentos
// fallidos seguidos con el mismo correo desde la misma IP se bloquea unos minutos (ver limitador.ts).
authRouter.post('/login', limiteLogin, asyncHandler(async (req, res) => {
    const { correo, password } = req.body as { correo?: string; password?: string };

    if (!correo || !password) {
        return res.status(400).json({ status: 'error', message: 'Correo y contraseña son obligatorios' });
    }

    const { data, error } = await supabaseAnon.auth.signInWithPassword({
        email: correo.trim().toLowerCase(),
        password
    });

    if (error || !data.user) {
        return res.status(401).json({ status: 'error', message: 'Correo o contraseña incorrectos' });
    }

    const { rows } = await pool.query<{ rol: string; nombre: string; correo: string; debe_cambiar_password: boolean }>(
        `select r.name as rol, p.nombre, p.correo, p.debe_cambiar_password
         from profiles p join role r on r.id = p.role_id where p.id = $1`,
        [data.user.id]
    );
    const perfil = rows[0];

    // Una cuenta que existe en Auth pero no tiene rol asignado no puede entrar a ningún panel.
    if (!perfil?.rol) {
        return res.status(403).json({ status: 'error', message: 'Tu cuenta no tiene un rol asignado. Contacta al desarrollador.' });
    }
    // El personal de eventos (rol "trabajador") tiene cuenta solo para asignarlo; no usa el panel.
    if (!ROLES_DEL_PANEL.includes(perfil.rol)) {
        return res.status(403).json({ status: 'error', message: 'Tu cuenta no tiene acceso al panel. Si crees que es un error, contacta a la administradora.' });
    }

    // Lo que viaja dentro de la cookie de sesión (no incluye la contraseña ni datos sensibles).
    const sesion: UsuarioSesion = {
        id: data.user.id,
        rol: perfil.rol as UsuarioRol,
        nombre: perfil.nombre,
        correo: perfil.correo,
        debeCambiarPassword: perfil.debe_cambiar_password
    };

    res.cookie(COOKIE_NAME, signSessionToken(sesion), cookieOptions());
    res.json({
        status: 'ok',
        nombre: sesion.nombre,
        rol: sesion.rol,
        debeCambiarPassword: sesion.debeCambiarPassword
    });
}));

// Cierre de sesión: borra la cookie.
authRouter.post('/logout', (_req, res) => {
    res.clearCookie(COOKIE_NAME, cookieOptions());
    res.json({ status: 'ok' });
});

// Datos de la sesión actual. El frontend lo usa para saber el rol y si debe cambiar la contraseña.
authRouter.get('/me', limitePanel, requireAuth, (req, res) => {
    const u = req.usuario!;
    res.json({ nombre: u.nombre, correo: u.correo, rol: u.rol, debeCambiarPassword: u.debeCambiarPassword });
});

// Cambio de contraseña de quien tiene la sesión abierta. Pide la contraseña actual y que la nueva
// cumpla las reglas de passwordSegura.ts (largo, nada común ni personal) y sea distinta de la actual.
authRouter.put('/cambiar-password', limitePanel, requireAuth, asyncHandler(async (req, res) => {
    const { passwordActual, passwordNueva } = req.body as { passwordActual?: unknown; passwordNueva?: unknown };

    if (typeof passwordActual !== 'string' || !passwordActual || typeof passwordNueva !== 'string' || !passwordNueva) {
        return res.status(400).json({ status: 'error', message: 'Completa la contraseña actual y la nueva' });
    }

    const u = req.usuario!;
    const problema = problemaConPassword(passwordNueva, { nombre: u.nombre, correo: u.correo });
    if (problema) return res.status(400).json({ status: 'error', message: problema });
    if (passwordNueva === passwordActual) {
        return res.status(400).json({ status: 'error', message: 'La nueva contraseña debe ser distinta de la actual' });
    }

    // Se confirma que quien pide el cambio conoce la contraseña actual: así una sesión abierta y
    // olvidada en otro computador no basta para cambiarla.
    const { error: errorVerificacion } = await supabaseAnon.auth.signInWithPassword({
        email: u.correo,
        password: passwordActual
    });
    if (errorVerificacion) {
        return res.status(401).json({ status: 'error', message: 'La contraseña actual no es correcta' });
    }

    const { error: errorUpdate } = await supabaseAdmin.auth.admin.updateUserById(u.id, {
        password: passwordNueva
    });
    if (errorUpdate) {
        return res.status(502).json({ status: 'error', message: 'No se pudo actualizar la contraseña. Intenta de nuevo.' });
    }

    await pool.query('update profiles set debe_cambiar_password = false where id = $1', [u.id]);
    olvidarCuenta(u.id);

    // La cookie se renueva con debeCambiarPassword en false para que el frontend deje de pedir el cambio.
    const nuevaSesion: UsuarioSesion = { ...u, debeCambiarPassword: false };
    res.cookie(COOKIE_NAME, signSessionToken(nuevaSesion), cookieOptions());
    res.json({ status: 'ok' });
}));
