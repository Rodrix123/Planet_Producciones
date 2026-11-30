// Token contra peticiones falsificadas (CSRF). El servidor deja la cookie `pp_csrf` a quien tiene
// sesión y exige que su valor vuelva en la cabecera X-CSRF-Token al crear, cambiar o borrar algo
// (ver apps/server/src/csrf.ts).

function leerToken(): string | undefined {
    return document.cookie.split('; ').find((c) => c.startsWith('pp_csrf='))?.slice('pp_csrf='.length);
}

/**
 * fetch() que añade el token si lo hay. Si el servidor lo rechaza (aún no se había recibido, o la
 * sesión cambió en otra pestaña) repite una vez con el token nuevo: la petición rechazada no hizo nada.
 */
export async function fetchConCsrf(url: string, opciones: RequestInit = {}): Promise<Response> {
    const enviar = () => {
        const token = leerToken();
        if (!token) return fetch(url, opciones);
        const headers = new Headers(opciones.headers);
        headers.set('X-CSRF-Token', token);
        return fetch(url, { ...opciones, headers });
    };

    const res = await enviar();
    return res.status === 403 && res.headers.get('X-CSRF-Reintentar') ? enviar() : res;
}
