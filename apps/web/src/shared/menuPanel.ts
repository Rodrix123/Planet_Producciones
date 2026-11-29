// Menú de los paneles en celular. En computador y tablet el menú lateral (.panel-rail) sigue igual.
// En pantallas angostas se convierte en una barra superior delgada —logo, nombre de la sección y botón
// ☰— y el botón abre el menú completo, con el nombre de cada sección, ocupando la pantalla. Así todo el
// ancho queda para el contenido (antes la barra lateral se comía casi el 20 % del celular).
//
// No cambia el HTML de cada panel: toma el .panel-rail que ya existe, agrega el botón y agrupa los
// enlaces en una "hoja" que en computador no existe a efectos de diseño (display: contents).

import './menuPanel.css';

const MOVIL = window.matchMedia('(max-width: 767px)');

function montarMenuPanel(): void {
    const rail = document.querySelector<HTMLElement>('.panel-rail');
    if (!rail || rail.dataset.menuMontado === '1') return;
    rail.dataset.menuMontado = '1';

    // Todo lo que no es el logo va dentro de la hoja que se abre con ☰. Se mueven los mismos nodos
    // (no copias), así el botón "Salir" y los contadores conservan todo lo que ya tenían conectado.
    const hoja = document.createElement('div');
    hoja.className = 'rail-hoja';
    hoja.id = 'railHoja';
    Array.from(rail.children).forEach((hijo) => {
        if (!hijo.classList.contains('rail-logo')) hoja.appendChild(hijo);
    });

    // La sección actual: la marcada como activa en el HTML o, si la página no la marca (Eventos,
    // Pagos...), la del enlace que apunta a esta misma página. Así queda resaltada también en el menú.
    let activa = hoja.querySelector<HTMLAnchorElement>('.rail-item.active');
    if (!activa) {
        const pagina = location.pathname.split('/').pop() || 'index.html';
        activa = Array.from(hoja.querySelectorAll<HTMLAnchorElement>('a.rail-item'))
            .find((a) => (a.getAttribute('href') || '').split(/[?#]/)[0] === pagina) ?? null;
        activa?.classList.add('active');
    }
    if (activa) activa.setAttribute('aria-current', 'page');
    const titulo = document.createElement('span');
    titulo.className = 'rail-titulo';
    titulo.textContent = activa?.querySelector('span')?.textContent?.trim() || document.querySelector('h1, .page-header h2')?.textContent?.trim() || 'Menú';

    const boton = document.createElement('button');
    boton.type = 'button';
    boton.className = 'rail-menu-btn';
    boton.setAttribute('aria-controls', hoja.id);
    boton.setAttribute('aria-expanded', 'false');
    boton.setAttribute('aria-label', 'Abrir menú');
    boton.innerHTML = '<span class="rail-menu-icono" aria-hidden="true"><span></span><span></span><span></span></span>';

    rail.append(titulo, boton, hoja);

    const fijarAbierto = (abierto: boolean, conTeclado = false) => {
        rail.classList.toggle('menu-abierto', abierto);
        document.documentElement.classList.toggle('menu-panel-abierto', abierto);
        boton.setAttribute('aria-expanded', String(abierto));
        boton.setAttribute('aria-label', abierto ? 'Cerrar menú' : 'Abrir menú');
        // Con teclado el foco pasa a la sección actual; con el dedo no (solo dejaría un aro naranja).
        if (abierto && conTeclado) {
            (hoja.querySelector<HTMLElement>('.rail-item.active') ?? hoja.querySelector<HTMLElement>('.rail-item'))?.focus({ preventScroll: true });
        }
    };

    // Un clic hecho con teclado (Enter o Espacio sobre el botón) llega con detail = 0.
    boton.addEventListener('click', (ev) => fijarAbierto(!rail.classList.contains('menu-abierto'), ev.detail === 0));
    document.addEventListener('keydown', (ev) => {
        if (ev.key === 'Escape' && rail.classList.contains('menu-abierto')) {
            fijarAbierto(false);
            boton.focus();
        }
    });
    // Al pasar a una pantalla ancha (girar la tablet, agrandar la ventana) el menú vuelve a ser lateral.
    MOVIL.addEventListener?.('change', () => { if (!MOVIL.matches) fijarAbierto(false); });
    // Volver con el botón "atrás" del navegador no debe dejar el menú abierto sobre la página.
    window.addEventListener('pageshow', () => fijarAbierto(false));
    // El panel de la administradora cambia de sección sin recargar: se cierra el menú y cambia el nombre.
    window.addEventListener('panel:seccion', (ev) => {
        titulo.textContent = (ev as CustomEvent<string>).detail;
        fijarAbierto(false);
    });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', montarMenuPanel);
else montarMenuPanel();

export {};
