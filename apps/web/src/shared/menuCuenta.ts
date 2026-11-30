// Menú de la cuenta: el botón con una persona al final de la fila del título de cada panel; en el de la
// administradora está en la barra superior (panel-admin.html). Reúne "Cambiar contraseña" y "Cerrar
// sesión"; para cerrar la sesión hay que confirmarlo.

import { cerrarSesion, conManejoDeErrores } from './api';

const HTML = `
    <button type="button" class="menu-cuenta-boton" aria-label="Opciones de la cuenta" title="Opciones de la cuenta"
            aria-expanded="false" aria-controls="menuCuentaPanel">
        <i class="fa-solid fa-user" aria-hidden="true"></i>
    </button>
    <div class="menu-cuenta-panel" id="menuCuentaPanel" hidden>
        <div class="menu-cuenta-opciones">
            <a href="cambiar-password.html" class="menu-cuenta-opcion">
                <i class="fa-solid fa-key" aria-hidden="true"></i> Cambiar contraseña
            </a>
            <button type="button" class="menu-cuenta-opcion" data-accion="salir">
                <i class="fa-solid fa-right-from-bracket" aria-hidden="true"></i> Cerrar sesión
            </button>
        </div>
        <div class="menu-cuenta-confirmar" role="group" aria-labelledby="menuCuentaPregunta" hidden>
            <p id="menuCuentaPregunta">¿Quieres cerrar la sesión?</p>
            <div class="menu-cuenta-botones">
                <button type="button" data-accion="cancelar">Cancelar</button>
                <button type="button" data-accion="confirmar">Sí, cerrar sesión</button>
            </div>
        </div>
    </div>`;

/** Pinta el menú dentro del elemento #menuCuenta de la página y lo deja funcionando. */
export function montarMenuCuenta(): void {
    const caja = document.getElementById('menuCuenta');
    if (!caja) return;
    caja.innerHTML = HTML;

    const buscar = <T extends HTMLElement>(selector: string): T => caja.querySelector<T>(selector)!;
    const boton = buscar<HTMLButtonElement>('.menu-cuenta-boton');
    const panel = buscar('.menu-cuenta-panel');
    const opciones = buscar('.menu-cuenta-opciones');
    const confirmacion = buscar('.menu-cuenta-confirmar');
    const salir = buscar<HTMLButtonElement>('[data-accion="salir"]');
    const cancelar = buscar<HTMLButtonElement>('[data-accion="cancelar"]');
    const confirmar = buscar<HTMLButtonElement>('[data-accion="confirmar"]');

    if (window.location.pathname.endsWith('cambiar-password.html')) {
        buscar('a.menu-cuenta-opcion').setAttribute('aria-current', 'page');
    }

    // Dentro del menú abierto se ven las opciones o la pregunta de confirmación, nunca ambas.
    const pedirConfirmacion = (pedir: boolean): void => {
        opciones.hidden = pedir;
        confirmacion.hidden = !pedir;
    };
    // Cada vez que se abre o se cierra vuelve a las opciones.
    const mostrar = (abierto: boolean): void => {
        panel.hidden = !abierto;
        boton.setAttribute('aria-expanded', String(abierto));
        pedirConfirmacion(false);
    };

    boton.addEventListener('click', () => {
        mostrar(panel.hidden);
        boton.focus(); // Safari no enfoca los botones al pulsarlos y sin foco no llega la tecla Escape.
    });
    salir.addEventListener('click', () => {
        pedirConfirmacion(true);
        cancelar.focus(); // El foco queda en la salida segura: un Enter de más no cierra la sesión.
    });
    cancelar.addEventListener('click', () => {
        pedirConfirmacion(false);
        salir.focus();
    });
    confirmar.addEventListener('click', conManejoDeErrores(async () => {
        confirmar.disabled = true;
        try {
            await cerrarSesion();
        } catch (err) {
            confirmar.disabled = false;
            throw err;
        }
    }));

    caja.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape' || panel.hidden) return;
        e.stopPropagation(); // Que el mismo Escape no cierre además lo que la página tenga abierto.
        mostrar(false);
        boton.focus();
    });
    // Se cierra al pulsar o llevar el foco fuera de él.
    document.addEventListener('click', (e) => {
        if (!caja.contains(e.target as Node)) mostrar(false);
    });
    caja.addEventListener('focusout', (e) => {
        if (e.relatedTarget && !caja.contains(e.relatedTarget as Node)) mostrar(false);
    });
    // Un clic dentro del marco del panel no llega a este documento, pero sí le quita el foco a la ventana.
    window.addEventListener('blur', () => mostrar(false));
}
