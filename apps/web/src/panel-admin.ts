// Panel de la administradora (Maritza): exige sesión de ese rol, arma el menú lateral y, sin recargarlo,
// muestra a su lado el inicio o la página elegida (dentro de un marco). La dirección dice cuál se ve:
// panel-admin.html (inicio), panel-admin.html#eventos, panel-admin.html#inventario-elemento?id=5...

import './style.css';
import './shared/panelRail.css';
import { exigirSesion } from './shared/api';
import { cargarContadores, initPanelLayout } from './shared/layout';
import { dentroDelMarco, paginaDe, rutaDesdeHash, seccionDe } from './shared/marco';

const ENLACES = '.panel-rail a.rail-item, #vistaInicio a.item-card';

function montarMarco(): void {
    const marco = document.getElementById('vistaPagina') as HTMLIFrameElement;
    const inicio = document.getElementById('vistaInicio') as HTMLElement;
    const tituloInicio = document.title;

    // Deja a la vista el inicio (seccion = null) o el marco, y resalta la sección en el menú.
    const pintar = (seccion: string | null): void => {
        inicio.hidden = seccion !== null;
        marco.hidden = seccion === null;
        document.body.classList.toggle('con-pagina', seccion !== null);

        let nombre = inicio.querySelector('h1')?.textContent?.trim() ?? '';
        document.querySelectorAll<HTMLAnchorElement>('.panel-rail a.rail-item').forEach((enlace) => {
            const activa = paginaDe(enlace.getAttribute('href') ?? '') === seccion;
            enlace.classList.toggle('active', activa);
            if (activa) {
                enlace.setAttribute('aria-current', 'page');
                nombre = enlace.querySelector('span')?.textContent?.trim() ?? nombre;
            } else {
                enlace.removeAttribute('aria-current');
            }
        });
        // En celular, shared/menuPanel.ts cierra el menú y actualiza el nombre de la barra.
        window.dispatchEvent(new CustomEvent('panel:seccion', { detail: nombre }));
    };

    const mostrarInicio = (): void => {
        pintar(null);
        document.title = tituloInicio;
        // Se descarga la página anterior para que no siga trabajando escondida.
        if (marco.contentWindow!.location.href !== 'about:blank') marco.contentWindow!.location.replace('about:blank');
        void cargarContadores();
    };

    /** Muestra lo que indica la dirección. Con `recargar` vuelve a cargar la página aunque ya esté. */
    const mostrar = (recargar = false): void => {
        const ruta = rutaDesdeHash(window.location.hash);
        if (!ruta) {
            mostrarInicio();
            return;
        }
        pintar(seccionDe(ruta.pagina));
        const destino = new URL(`${ruta.pagina}.html${ruta.consulta}`, window.location.href).href;
        if (!recargar && marco.contentWindow!.location.href === destino) return;
        marco.classList.add('cargando');
        // replace(): el historial del navegador lo lleva la dirección del panel, no el marco.
        marco.contentWindow!.location.replace(destino);
    };

    // Cada vez que el marco termina de cargar (por el menú, por un enlace de adentro o con "atrás").
    marco.addEventListener('load', () => {
        const ventana = marco.contentWindow!;
        const url = ventana.location;
        if (url.href === 'about:blank') return;
        const pagina = paginaDe(url.pathname);

        // Un enlace al panel desde una página: se muestra el inicio, sin un panel dentro de otro.
        if (pagina === 'panel-admin') {
            window.history.replaceState(null, '', window.location.pathname);
            mostrarInicio();
            return;
        }
        // Acceso, cambio de contraseña, web pública...: ocupan toda la ventana.
        const seccion = seccionDe(pagina);
        if (!seccion) {
            window.location.replace(url.href);
            return;
        }
        window.history.replaceState(null, '', `#${pagina}${url.search}`);
        pintar(seccion);
        marco.classList.remove('cargando');
        document.title = ventana.document.title;
        ventana.addEventListener('pagehide', () => marco.classList.add('cargando'));
        void cargarContadores();
    });

    // Un clic normal abre la página en el marco; con Ctrl, Mayús o la rueda se abre aparte, como siempre.
    document.addEventListener('click', (ev) => {
        if (ev.defaultPrevented || ev.button !== 0 || ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.altKey) return;
        // El logo vuelve al menú inicial sin recargar el panel.
        if ((ev.target as Element).closest('.panel-rail a.rail-logo')) {
            ev.preventDefault();
            if (window.location.hash) window.history.pushState(null, '', window.location.pathname);
            mostrar();
            return;
        }
        const enlace = (ev.target as Element).closest<HTMLAnchorElement>(ENLACES);
        if (!enlace) return;
        const pagina = paginaDe(enlace.getAttribute('href') ?? '');
        if (!seccionDe(pagina)) return;
        ev.preventDefault();
        if (window.location.hash === `#${pagina}`) window.history.replaceState(null, '', `#${pagina}`);
        else window.history.pushState(null, '', `#${pagina}`);
        mostrar(true);
    });

    // Atrás, adelante o la dirección escrita a mano.
    window.addEventListener('popstate', () => mostrar());

    if (window.location.hash) mostrar();
}

document.addEventListener('DOMContentLoaded', async () => {
    // Si se cargó dentro del propio marco, el panel de afuera se encarga: aquí no se hace nada.
    if (dentroDelMarco) return;
    const sesion = await exigirSesion('administrador');
    initPanelLayout(sesion);
    montarMarco();
});
