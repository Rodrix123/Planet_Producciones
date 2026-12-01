// Pantalla para cambiar la contraseña: obligatoria en el primer ingreso y disponible después cuando
// la persona quiera. Valida en el navegador y el servidor vuelve a validar (ver auth.routes.ts).

import './style.css';
import './landing.css';
// Listas desplegables con el diseño del sitio.
import './shared/listaDesplegable';
import { apiFetch, exigirSesion, rutaPanelPorRol } from './shared/api';
import { montarMenuCuenta } from './shared/menuCuenta';
import { revisarPassword } from './shared/passwordSegura';

document.addEventListener('DOMContentLoaded', async () => {
    const sesion = await exigirSesion();

    const subtitulo = document.getElementById('cambiarPasswordSubtitulo') as HTMLElement;
    if (!sesion.debeCambiarPassword) {
        subtitulo.textContent = `Hola ${sesion.nombre}, puedes actualizar tu contraseña cuando quieras.`;
    }

    const form = document.getElementById('cambiarPasswordForm') as HTMLFormElement;
    const actualInput = document.getElementById('passwordActual') as HTMLInputElement;
    const nuevaInput = document.getElementById('passwordNueva') as HTMLInputElement;
    const confirmarInput = document.getElementById('passwordNuevaConfirmar') as HTMLInputElement;
    const btn = document.getElementById('btnCambiarPassword') as HTMLButtonElement;
    const statusMsg = document.getElementById('cambiarPasswordStatusMsg') as HTMLElement;
    const statusText = document.getElementById('cambiarPasswordStatusText') as HTMLElement;

    // Muestra un aviso bajo el formulario (en rojo si es un error).
    function mostrarMensaje(texto: string, esError: boolean) {
        statusText.textContent = texto;
        statusMsg.classList.toggle('error', esError);
        statusMsg.classList.add('visible');
    }

    // El menú de la cuenta permite salir sin cambiar la contraseña.
    montarMenuCuenta();

    // Requisitos de la nueva contraseña, que se van marcando mientras se escribe.
    const requisitosEl = document.getElementById('requisitosPassword') as HTMLUListElement;
    const pintarRequisitos = () => {
        requisitosEl.innerHTML = revisarPassword(nuevaInput.value, sesion)
            .map((r) => `<li class="${r.cumple ? 'cumple' : ''}"><i class="fa-solid ${r.cumple ? 'fa-circle-check' : 'fa-circle'}" aria-hidden="true"></i> ${r.texto}<span class="sr-only">${r.cumple ? ' (cumple)' : ' (falta)'}</span></li>`)
            .join('');
    };
    nuevaInput.addEventListener('input', pintarRequisitos);
    pintarRequisitos();

    // Revisa que la nueva cumpla los requisitos, que no sea la actual y que la confirmación coincida
    // antes de enviarla. El servidor vuelve a revisar lo mismo.
    form.addEventListener('submit', async (e) => {
        e.preventDefault();

        if (revisarPassword(nuevaInput.value, sesion).some((r) => !r.cumple)) {
            mostrarMensaje('La nueva contraseña aún no cumple todos los requisitos de la lista.', true);
            nuevaInput.focus();
            return;
        }
        if (nuevaInput.value === actualInput.value) {
            mostrarMensaje('La nueva contraseña debe ser distinta de la actual.', true);
            return;
        }
        if (nuevaInput.value !== confirmarInput.value) {
            mostrarMensaje('La confirmación no coincide con la nueva contraseña.', true);
            return;
        }

        btn.disabled = true;
        btn.style.opacity = '0.7';

        try {
            const res = await apiFetch('/api/auth/cambiar-password', {
                method: 'PUT',
                body: JSON.stringify({
                    passwordActual: actualInput.value,
                    passwordNueva: nuevaInput.value
                })
            });
            const datos = await res.json();

            if (!res.ok) {
                mostrarMensaje(datos.message || 'No se pudo actualizar la contraseña.', true);
                return;
            }

            // Con la contraseña cambiada, la persona entra a su panel.
            window.location.href = rutaPanelPorRol(sesion.rol);
        } catch {
            mostrarMensaje('No se pudo conectar con el servidor. Intenta nuevamente.', true);
        } finally {
            btn.disabled = false;
            btn.style.opacity = '1';
        }
    });
});
