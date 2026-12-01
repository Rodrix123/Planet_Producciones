// Encabezado común de los paneles: nombre y rol de quien está conectado, menú de la cuenta y las
// señales del menú.

import { esc } from './panelShell';
import { apiFetch, type SesionActual } from './api';
import { montarMenuCuenta } from './menuCuenta';
// Panel de la administradora con el menú fijo y las páginas a su lado.
import { dentroDelMarco, llevarAlPanel } from './marco';
// Menú ☰ en celular y listas desplegables con el diseño del sitio, en todos los paneles.
import './menuPanel';
import './listaDesplegable';
import './panelMovil.css';

// Cómo se muestra cada rol.
const NOMBRE_ROL: Record<SesionActual['rol'], string> = {
    administrador: 'Administradora',
    secretaria: 'Secretaria',
    jefe_logistica: 'Jefe de Logística'
};

/** Pinta el nombre/rol en el topbar del panel, monta el menú de la cuenta y
 *  rellena las señales de "algo nuevo" en los enlaces que traigan data-contador. */
export function initPanelLayout(sesion: SesionActual): void {
    // El jefe de logística y la secretaria usan sus páginas sueltas, como siempre.
    if (sesion.rol === 'administrador' && llevarAlPanel()) return;

    const nombreEl = document.getElementById('panelUserName');
    if (nombreEl) {
        nombreEl.innerHTML = `<strong>${esc(sesion.nombre)}</strong> · ${NOMBRE_ROL[sesion.rol]}`;
    }

    montarMenuCuenta();

    // Dentro del marco el menú de la página está oculto: los contadores los pinta el panel.
    if (!dentroDelMarco) void cargarContadores();
}

/** Busca /api/panel/contadores y le agrega un <span class="nav-badge"> a cada
 *  elemento con data-contador="clave" que coincida con una clave de la respuesta
 *  (ej. data-contador="cotizaciones"). Si el contador es 0, no agrega nada. Se
 *  puede llamar de nuevo para actualizarlos: reemplaza los que ya estaban. */
export async function cargarContadores(): Promise<void> {
    const elementos = document.querySelectorAll<HTMLElement>('[data-contador]');
    if (elementos.length === 0) return;

    try {
        const res = await apiFetch('/api/panel/contadores');
        if (!res.ok) return;
        const contadores = (await res.json()) as Record<string, number>;

        elementos.forEach((el) => {
            const clave = el.dataset.contador!;
            const valor = contadores[clave];
            el.querySelector('.nav-badge')?.remove();
            if (!valor) return;
            const span = document.createElement('span');
            span.className = 'nav-badge';
            span.textContent = valor > 99 ? '99+' : String(valor);
            el.appendChild(span);
        });
    } catch {
        // Si falla, simplemente no se muestran señales; no es crítico para el resto de la página.
    }
}
