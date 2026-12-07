// Paneles con el menú fijo: panel-admin.html, panel-secretaria.html y panel-logistica.html conservan el
// menú lateral y muestran las demás páginas a su lado, dentro de un marco (iframe). Aquí está lo que
// comparten los contenedores (shared/panelMarco.ts) y las páginas que se ven dentro de ellos.

import './marco.css';
import type { UsuarioRol } from './api';

/** Atributo name del iframe: con él una página sabe que se está viendo dentro del panel. */
const NOMBRE_MARCO = 'panel-contenido';

/** El panel de un rol: su página contenedora y las páginas que muestra dentro del marco. */
interface PanelRol {
    /** Archivo del panel, sin ".html". */
    pagina: string;
    /** Página (sin ".html") -> sección del menú a la que pertenece. */
    secciones: Map<string, string>;
}

const PANELES: Record<UsuarioRol, PanelRol> = {
    administrador: {
        pagina: 'panel-admin',
        secciones: new Map([
            ['cotizaciones', 'cotizaciones'],
            // El cotizador de la web pública, abierto desde el "+" de Cotizaciones para crear una nueva.
            ['cotizador', 'cotizaciones'],
            ['eventos-proceso', 'eventos-proceso'],
            ['eventos', 'eventos'],
            ['pagos', 'pagos'],
            ['consulta', 'consulta'],
            // Perfil de un cliente del directorio. Sin esta línea se abre fuera del panel, con otro menú.
            ['consulta-cliente', 'consulta'],
            ['empleados', 'empleados'],
            ['inventario', 'inventario'],
            ['inventario-elemento', 'inventario']
        ])
    },
    secretaria: {
        pagina: 'panel-secretaria',
        secciones: new Map([
            ['cotizaciones-definitivas', 'cotizaciones-definitivas'],
            ['pqrs-admin', 'pqrs-admin']
        ])
    },
    jefe_logistica: {
        pagina: 'panel-logistica',
        secciones: new Map([
            ['logistica-eventos', 'logistica-eventos'],
            ['inventario', 'inventario'],
            ['inventario-elemento', 'inventario']
        ])
    }
};

export const dentroDelMarco = window.name === NOMBRE_MARCO && window.parent !== window;

// Se guarda al cargar: hay páginas que borran la consulta de la dirección antes de iniciar sesión.
const CONSULTA_INICIAL = window.location.search;

// La clase oculta el menú propio de la página (marco.css): ya está el del panel.
if (dentroDelMarco) document.documentElement.classList.add('en-marco');

/** Nombre de la página de una ruta: "/eventos.html" -> "eventos". */
export function paginaDe(ruta: string): string {
    return ruta.split(/[?#]/)[0].split('/').pop()!.replace(/\.html$/, '');
}

/** Archivo (sin ".html") del panel de un rol: "panel-admin", "panel-secretaria"... */
export function panelDe(rol: UsuarioRol): string {
    return PANELES[rol].pagina;
}

/** true si la página es el contenedor de alguno de los paneles. */
export function esPanel(pagina: string): boolean {
    return Object.values(PANELES).some((p) => p.pagina === pagina);
}

/** Sección del menú del rol a la que pertenece una página, o null si no se muestra dentro de su panel. */
export function seccionDe(rol: UsuarioRol, pagina: string): string | null {
    return PANELES[rol].secciones.get(pagina) ?? null;
}

/** "#eventos?creado=5" -> la página y su consulta; null si no nombra una página del panel (inicio). */
export function rutaDesdeHash(rol: UsuarioRol, hash: string): { pagina: string; consulta: string } | null {
    const [pagina, ...resto] = hash.replace(/^#/, '').split('?');
    if (!PANELES[rol].secciones.has(pagina)) return null;
    return { pagina, consulta: resto.length > 0 ? `?${resto.join('?')}` : '' };
}

/**
 * Una página del panel abierta suelta (un marcador, o al volver del cotizador) se lleva dentro del
 * panel de quien está conectado. Devuelve true si está redirigiendo.
 */
export function llevarAlPanel(rol: UsuarioRol): boolean {
    const pagina = paginaDe(window.location.pathname);
    if (dentroDelMarco || !PANELES[rol].secciones.has(pagina)) return false;
    window.location.replace(`${panelDe(rol)}.html#${pagina}${CONSULTA_INICIAL}`);
    return true;
}
