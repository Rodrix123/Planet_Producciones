// Lista desplegable con el diseño del sitio para TODOS los <select> de una sola opción.
//
// La ventana que abre un <select> la dibuja el sistema operativo (en Windows sale un recuadro gris con
// la opción resaltada en azul) y no se le puede dar estilo. Aquí el <select> se queda exactamente como
// está —su diseño, su valor, su etiqueta, el formulario y todo el código que lo usa no cambian— y solo
// se reemplaza la ventana: al abrirlo se muestra una lista propia y, al elegir, se cambia el valor del
// <select> y se avisa con los mismos eventos `input` y `change` de siempre.
//
// En celular y tablet se deja el selector del teléfono (la rueda del iPhone, la hoja de Android): con
// el dedo es más cómodo y accesible que cualquier lista dibujada en la página.
//
// Funciona por delegación en el documento: sirve también para listas que se crean después (catálogo
// del cotizador, ventanas emergentes) sin conectar nada a mano. Basta con importar este archivo.

import './listaDesplegable.css';

const conMouse = window.matchMedia('(hover: hover) and (pointer: fine)');

interface Abierta {
    select: HTMLSelectElement;
    lista: HTMLUListElement;
    activa: number;
    busqueda: string;
    busquedaTimer?: number;
}

let abierta: Abierta | null = null;
let contador = 0;

const ICONO_ELEGIDA = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

function seMejora(el: EventTarget | null): el is HTMLSelectElement {
    return el instanceof HTMLSelectElement
        && !el.multiple
        && el.size <= 1
        && !el.disabled
        && !el.hasAttribute('data-lista-nativa')
        && conMouse.matches;
}

/** Opciones elegibles (visibles y no deshabilitadas), en el orden del <select>. */
function opcionesDe(select: HTMLSelectElement): HTMLOptionElement[] {
    return Array.from(select.options);
}

function crearLista(select: HTMLSelectElement): HTMLUListElement {
    const lista = document.createElement('ul');
    lista.className = 'lista-desplegable';
    lista.setAttribute('role', 'listbox');
    lista.id = `lista-desplegable-${++contador}`;
    const etiqueta = select.labels?.[0]?.textContent?.trim() || select.getAttribute('aria-label') || '';
    if (etiqueta) lista.setAttribute('aria-label', etiqueta);

    let grupoActual: HTMLOptGroupElement | null = null;
    opcionesDe(select).forEach((opt, i) => {
        const grupo = opt.parentElement instanceof HTMLOptGroupElement ? opt.parentElement : null;
        if (grupo && grupo !== grupoActual) {
            const titulo = document.createElement('li');
            titulo.className = 'lista-desplegable-grupo';
            titulo.setAttribute('role', 'presentation');
            titulo.textContent = grupo.label;
            lista.appendChild(titulo);
        }
        grupoActual = grupo;
        if (opt.hidden) return;

        const li = document.createElement('li');
        li.className = 'lista-desplegable-opcion';
        li.setAttribute('role', 'option');
        li.id = `${lista.id}-${i}`;
        li.dataset.indice = String(i);
        const elegida = i === select.selectedIndex;
        li.setAttribute('aria-selected', String(elegida));
        if (opt.disabled || grupo?.disabled) li.setAttribute('aria-disabled', 'true');
        li.innerHTML = `<span class="lista-desplegable-marca">${elegida ? ICONO_ELEGIDA : ''}</span><span class="lista-desplegable-texto"></span>`;
        (li.querySelector('.lista-desplegable-texto') as HTMLElement).textContent = opt.textContent?.trim() || opt.label;
        lista.appendChild(li);
    });
    return lista;
}

/** Coloca la lista pegada al <select>: debajo si cabe, si no encima. Va en <body> para que ninguna
 *  ventana o tarjeta con desplazamiento propio la recorte. */
function posicionar(select: HTMLSelectElement, lista: HTMLUListElement): void {
    const r = select.getBoundingClientRect();
    const margen = 8;
    const ancho = Math.min(Math.max(r.width, 200), window.innerWidth - margen * 2);
    let izquierda = Math.min(r.left, window.innerWidth - ancho - margen);
    izquierda = Math.max(margen, izquierda);

    lista.style.minWidth = `${ancho}px`;
    lista.style.maxWidth = `${Math.max(ancho, Math.min(480, window.innerWidth - margen * 2))}px`;
    lista.style.left = `${izquierda}px`;

    const abajo = window.innerHeight - r.bottom - margen;
    const arriba = r.top - margen;
    const alturaDeseada = Math.min(lista.scrollHeight, 320);
    const haciaArriba = abajo < Math.min(alturaDeseada, 200) && arriba > abajo;
    const disponible = Math.max(120, (haciaArriba ? arriba : abajo) - 4);
    lista.style.maxHeight = `${Math.min(320, disponible)}px`;
    if (haciaArriba) {
        lista.style.top = '';
        lista.style.bottom = `${window.innerHeight - r.top + 4}px`;
    } else {
        lista.style.bottom = '';
        lista.style.top = `${r.bottom + 4}px`;
    }
    lista.classList.toggle('hacia-arriba', haciaArriba);
}

function elegibles(): HTMLLIElement[] {
    return abierta ? Array.from(abierta.lista.querySelectorAll<HTMLLIElement>('.lista-desplegable-opcion:not([aria-disabled="true"])')) : [];
}

function resaltar(indiceOpcion: number, desplazar = true): void {
    if (!abierta) return;
    abierta.activa = indiceOpcion;
    abierta.lista.querySelectorAll('.lista-desplegable-opcion.activa').forEach((li) => li.classList.remove('activa'));
    const li = abierta.lista.querySelector<HTMLLIElement>(`.lista-desplegable-opcion[data-indice="${indiceOpcion}"]`);
    if (!li) return;
    li.classList.add('activa');
    abierta.select.setAttribute('aria-activedescendant', li.id);
    if (desplazar) li.scrollIntoView({ block: 'nearest' });
}

function abrir(select: HTMLSelectElement): void {
    cerrar();
    const lista = crearLista(select);
    document.body.appendChild(lista);
    abierta = { select, lista, activa: select.selectedIndex, busqueda: '' };
    posicionar(select, lista);
    select.setAttribute('aria-expanded', 'true');
    select.setAttribute('aria-controls', lista.id);
    select.classList.add('lista-abierta');
    const inicial = select.selectedIndex >= 0 ? select.selectedIndex : Number(elegibles()[0]?.dataset.indice ?? -1);
    resaltar(inicial);

    lista.addEventListener('mousedown', (ev) => ev.preventDefault()); // el foco se queda en el <select>
    lista.addEventListener('click', (ev) => {
        const li = (ev.target as HTMLElement).closest<HTMLLIElement>('.lista-desplegable-opcion');
        if (!li || li.getAttribute('aria-disabled') === 'true') return;
        elegir(Number(li.dataset.indice));
    });
    lista.addEventListener('mousemove', (ev) => {
        const li = (ev.target as HTMLElement).closest<HTMLLIElement>('.lista-desplegable-opcion');
        if (li && li.getAttribute('aria-disabled') !== 'true' && Number(li.dataset.indice) !== abierta?.activa) {
            resaltar(Number(li.dataset.indice), false);
        }
    });
}

function cerrar(): void {
    if (!abierta) return;
    const { select, lista } = abierta;
    lista.remove();
    select.removeAttribute('aria-expanded');
    select.removeAttribute('aria-controls');
    select.removeAttribute('aria-activedescendant');
    select.classList.remove('lista-abierta');
    window.clearTimeout(abierta.busquedaTimer);
    abierta = null;
}

function elegir(indice: number): void {
    if (!abierta) return;
    const { select } = abierta;
    cerrar();
    select.focus({ preventScroll: true });
    if (indice < 0 || indice === select.selectedIndex) return;
    select.selectedIndex = indice;
    select.dispatchEvent(new Event('input', { bubbles: true }));
    select.dispatchEvent(new Event('change', { bubbles: true }));
}

function mover(paso: number | 'inicio' | 'fin'): void {
    const lista = elegibles();
    if (lista.length === 0) return;
    const pos = lista.findIndex((li) => Number(li.dataset.indice) === abierta!.activa);
    let destino: number;
    if (paso === 'inicio') destino = 0;
    else if (paso === 'fin') destino = lista.length - 1;
    else destino = Math.min(lista.length - 1, Math.max(0, (pos < 0 ? 0 : pos) + paso));
    resaltar(Number(lista[destino].dataset.indice));
}

/** Escribir letras salta a la primera opción que empiece así (como en la lista del sistema). */
function buscar(letra: string): void {
    if (!abierta) return;
    window.clearTimeout(abierta.busquedaTimer);
    abierta.busqueda += letra.toLowerCase();
    abierta.busquedaTimer = window.setTimeout(() => { if (abierta) abierta.busqueda = ''; }, 700);
    const normal = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    const objetivo = normal(abierta.busqueda);
    const li = elegibles().find((x) => normal(x.textContent || '').startsWith(objetivo));
    if (li) resaltar(Number(li.dataset.indice));
}

// --- Conexión global (una sola vez por página) ---------------------------------------------------

declare global {
    interface Window { __listaDesplegableActiva?: boolean }
}

if (!window.__listaDesplegableActiva) {
    window.__listaDesplegableActiva = true;

    // Clic sobre el <select>: se evita la ventana del sistema y se abre (o cierra) la propia.
    document.addEventListener('mousedown', (ev) => {
        const objetivo = ev.target;
        if (abierta && !abierta.lista.contains(objetivo as Node) && objetivo !== abierta.select) cerrar();
        if (ev.button !== 0 || !seMejora(objetivo)) return;
        ev.preventDefault();
        objetivo.focus({ preventScroll: true });
        if (abierta?.select === objetivo) cerrar();
        else abrir(objetivo);
    }, true);

    document.addEventListener('keydown', (ev) => {
        const select = ev.target;
        if (abierta && select === abierta.select) {
            switch (ev.key) {
                case 'ArrowDown': ev.preventDefault(); mover(1); return;
                case 'ArrowUp': ev.preventDefault(); if (ev.altKey) elegir(abierta.activa); else mover(-1); return;
                case 'PageDown': ev.preventDefault(); mover(8); return;
                case 'PageUp': ev.preventDefault(); mover(-8); return;
                case 'Home': ev.preventDefault(); mover('inicio'); return;
                case 'End': ev.preventDefault(); mover('fin'); return;
                case 'Enter':
                case ' ':
                    if (ev.key === ' ' && abierta.busqueda) { ev.preventDefault(); buscar(' '); return; }
                    ev.preventDefault(); elegir(abierta.activa); return;
                case 'Escape': ev.preventDefault(); ev.stopPropagation(); cerrar(); return;
                case 'Tab': cerrar(); return;
                default:
                    if (ev.key.length === 1 && !ev.ctrlKey && !ev.metaKey && !ev.altKey) { ev.preventDefault(); buscar(ev.key); }
                    return;
            }
        }
        // Lista cerrada: las teclas que abren la ventana del sistema abren la propia. Las flechas
        // solas siguen cambiando el valor directamente, como hace el <select> normal.
        if (!seMejora(select)) return;
        const abre = ev.key === 'Enter' || ev.key === ' ' || ev.key === 'F4' || (ev.altKey && (ev.key === 'ArrowDown' || ev.key === 'ArrowUp'));
        if (abre) { ev.preventDefault(); abrir(select); }
    }, true);

    // Si la página se desplaza o cambia de tamaño, la lista se cierra (como hace la del sistema),
    // salvo que el desplazamiento sea dentro de la propia lista.
    window.addEventListener('scroll', (ev) => {
        if (abierta && !(ev.target instanceof Node && abierta.lista.contains(ev.target))) cerrar();
    }, true);
    window.addEventListener('resize', cerrar);
    window.addEventListener('blur', cerrar);
    document.addEventListener('focusout', (ev) => {
        if (abierta && ev.target === abierta.select) window.setTimeout(() => { if (abierta && document.activeElement !== abierta.select) cerrar(); }, 0);
    });
}

export {};
