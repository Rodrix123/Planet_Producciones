// Cierre de la sesión por inactividad en los paneles.
//
// El riesgo que cubre: un computador que queda con un panel abierto (por ejemplo la nómina, con
// salarios y cuentas) mientras la persona se va. La sesión del servidor dura hasta 8 horas; aquí se
// cierra tras 30 minutos sin usar la página:
//   - a los 28 minutos aparece un aviso con un botón "Seguir conectado";
//   - a los 30, se cierra la sesión y se vuelve al inicio de sesión;
//   - si se reabre el panel (otra pestaña, el navegador al día siguiente) y pasaron más de 30 minutos
//     desde el último uso, se cierra la sesión antes de mostrar nada (ver exigirSesion en api.ts).
//
// "Usar" es mover el mouse, tocar, escribir o desplazarse. El último uso se comparte entre pestañas
// (localStorage): trabajar en una pestaña mantiene abiertas las demás. Dentro del panel de la
// administradora las páginas se ven en un marco (iframe): ahí solo se registra el uso y es la ventana
// principal la que avisa y cierra, para que no aparezcan dos avisos.

import './inactividad.css';
import { fetchConCsrf } from './csrf';

export const INACTIVIDAD_MS = 30 * 60_000;
const AVISO_ANTES_MS = 2 * 60_000;
const CLAVE = 'pp_ultima_actividad';
const API_BASE = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');

// Si el navegador no deja usar localStorage (modo privado estricto), se lleva la cuenta en memoria.
let ultimaEnMemoria = Date.now();

function leerUltimaActividad(): number {
    try {
        const valor = Number(localStorage.getItem(CLAVE));
        return Number.isFinite(valor) && valor > 0 ? Math.max(valor, ultimaEnMemoria) : ultimaEnMemoria;
    } catch {
        return ultimaEnMemoria;
    }
}

/** Marca "ahora" como último uso. También se llama al iniciar sesión, para no heredar la marca de una sesión vieja. */
export function registrarActividad(): void {
    ultimaEnMemoria = Date.now();
    try {
        localStorage.setItem(CLAVE, String(ultimaEnMemoria));
    } catch {
        // Sin localStorage basta con la memoria de esta pestaña.
    }
}

/** true si hay registro de un último uso y fue hace más de 30 minutos. */
export function inactividadVencida(): boolean {
    try {
        const valor = Number(localStorage.getItem(CLAVE));
        return Number.isFinite(valor) && valor > 0 && Date.now() - valor > INACTIVIDAD_MS;
    } catch {
        return false;
    }
}

/** Cierra la sesión en el servidor y lleva al inicio de sesión con el motivo. */
export async function cerrarPorInactividad(): Promise<void> {
    try {
        await fetchConCsrf(`${API_BASE}/api/auth/logout`, { method: 'POST', credentials: 'include' });
    } catch {
        // Aunque el servidor no responda, la página deja de mostrar los datos.
    }
    try {
        localStorage.removeItem(CLAVE);
    } catch {
        // Nada que limpiar.
    }
    const ventana = window.top ?? window;
    ventana.location.replace('login.html?motivo=inactividad');
}

let vigilando = false;
let aviso: HTMLElement | null = null;

function minutosYSegundos(ms: number): string {
    const total = Math.max(0, Math.ceil(ms / 1000));
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

function mostrarAviso(restanteMs: number): void {
    if (!aviso) {
        aviso = document.createElement('div');
        aviso.className = 'aviso-inactividad';
        aviso.setAttribute('role', 'alertdialog');
        aviso.setAttribute('aria-labelledby', 'avisoInactividadTexto');
        aviso.innerHTML = `
            <i class="fa-solid fa-clock" aria-hidden="true"></i>
            <p id="avisoInactividadTexto">Por seguridad, tu sesión se cerrará por inactividad en <strong data-restante></strong>.</p>
            <button type="button" class="aviso-inactividad-boton">Seguir conectado</button>`;
        aviso.querySelector('button')!.addEventListener('click', () => {
            registrarActividad();
            ocultarAviso();
        });
        document.body.appendChild(aviso);
        aviso.querySelector<HTMLButtonElement>('button')!.focus({ preventScroll: true });
    }
    (aviso.querySelector('[data-restante]') as HTMLElement).textContent = minutosYSegundos(restanteMs);
}

function ocultarAviso(): void {
    aviso?.remove();
    aviso = null;
}

/** Empieza a vigilar el uso de la página. Se llama una sola vez, al confirmar la sesión. */
export function vigilarInactividad(): void {
    if (vigilando) return;
    vigilando = true;
    registrarActividad();

    // Registrar cada movimiento sería escribir cientos de veces por segundo: basta una vez cada 10 s.
    let ultimaEscritura = 0;
    const alUsar = () => {
        const ahora = Date.now();
        if (ahora - ultimaEscritura < 10_000) return;
        ultimaEscritura = ahora;
        registrarActividad();
    };
    for (const evento of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'scroll']) {
        window.addEventListener(evento, alUsar, { passive: true, capture: true });
    }

    // Dentro del marco del panel solo se registra el uso: avisa y cierra la ventana principal.
    if (window.top !== window) return;

    const revisar = () => {
        const quieto = Date.now() - leerUltimaActividad();
        if (quieto >= INACTIVIDAD_MS) {
            void cerrarPorInactividad();
        } else if (quieto >= INACTIVIDAD_MS - AVISO_ANTES_MS) {
            mostrarAviso(INACTIVIDAD_MS - quieto);
        } else {
            ocultarAviso();
        }
    };
    window.setInterval(revisar, 1000);
    // Al volver a la pestaña (o despertar el computador) se revisa de inmediato.
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') revisar();
    });
}
