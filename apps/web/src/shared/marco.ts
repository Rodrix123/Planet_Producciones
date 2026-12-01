// Panel de la administradora con el menú fijo: panel-admin.html conserva el menú lateral y muestra las
// demás páginas a su lado, dentro de un marco (iframe). Aquí está lo que comparten el contenedor
// (panel-admin.ts) y las páginas que se ven dentro de él.

import './marco.css';

/** Atributo name del iframe: con él una página sabe que se está viendo dentro del panel. */
const NOMBRE_MARCO = 'panel-contenido';

// Páginas que se ven dentro del marco (archivo sin ".html") y la sección del menú a la que pertenecen.
const SECCIONES = new Map<string, string>([
    ['cotizaciones', 'cotizaciones'],
    // El cotizador de la web pública, abierto desde el "+" de Cotizaciones para crear una nueva.
    ['cotizador', 'cotizaciones'],
    ['eventos-proceso', 'eventos-proceso'],
    ['eventos', 'eventos'],
    ['pagos', 'pagos'],
    ['consulta', 'consulta'],
    ['empleados', 'empleados'],
    ['inventario', 'inventario'],
    ['inventario-elemento', 'inventario']
]);

export const dentroDelMarco = window.name === NOMBRE_MARCO && window.parent !== window;

// Se guarda al cargar: hay páginas que borran la consulta de la dirección antes de iniciar sesión.
const CONSULTA_INICIAL = window.location.search;

// La clase oculta el menú propio de la página (marco.css): ya está el del panel.
if (dentroDelMarco) document.documentElement.classList.add('en-marco');

/** Nombre de la página de una ruta: "/eventos.html" -> "eventos". */
export function paginaDe(ruta: string): string {
    return ruta.split(/[?#]/)[0].split('/').pop()!.replace(/\.html$/, '');
}

/** Sección del menú a la que pertenece una página, o null si no se muestra dentro del panel. */
export function seccionDe(pagina: string): string | null {
    return SECCIONES.get(pagina) ?? null;
}

/** "#eventos?creado=5" -> la página y su consulta; null si no nombra una página del panel (inicio). */
export function rutaDesdeHash(hash: string): { pagina: string; consulta: string } | null {
    const [pagina, ...resto] = hash.replace(/^#/, '').split('?');
    if (!SECCIONES.has(pagina)) return null;
    return { pagina, consulta: resto.length > 0 ? `?${resto.join('?')}` : '' };
}

/**
 * Una página del panel abierta suelta (un marcador, o al volver del cotizador) se lleva dentro del
 * panel. Devuelve true si está redirigiendo.
 */
export function llevarAlPanel(): boolean {
    const pagina = paginaDe(window.location.pathname);
    if (dentroDelMarco || !SECCIONES.has(pagina)) return false;
    window.location.replace(`panel-admin.html#${pagina}${CONSULTA_INICIAL}`);
    return true;
}
