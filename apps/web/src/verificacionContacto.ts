// Verificación de los datos del cliente en la sección 1 del cotizador: cada campo avisa debajo lo
// que está mal mientras se escribe, y queda marcado como inválido para que no se pueda pasar de
// sección (ver pasoValido en cotizador-pasos.ts). La regla es la misma del servidor.

import { CAMPOS_CONTACTO, errorDeContacto } from '../../../packages/db/src/contacto';

/**
 * Prepara los campos de contacto. Devuelve la función que los vuelve a revisar: hay que llamarla
 * antes de comprobar su validez, por si algún valor cambió sin que la página se enterara.
 */
export function activarVerificacionContacto(): () => void {
    const revisiones: (() => void)[] = [];

    for (const campo of CAMPOS_CONTACTO) {
        const entrada = document.getElementById(campo) as HTMLInputElement | null;
        if (!entrada) continue;

        const aviso = document.createElement('small');
        aviso.id = `${campo}-error`;
        aviso.className = 'campo-error';
        aviso.setAttribute('aria-live', 'polite');
        aviso.hidden = true;
        entrada.after(aviso);
        entrada.setAttribute('aria-describedby', aviso.id);
        entrada.required = true;

        // El aviso no aparece antes de que la persona escriba o intente avanzar.
        let escrito = false;
        let mostrar = false;
        const revisar = () => {
            const error = errorDeContacto(campo, entrada.value);
            entrada.setCustomValidity(error);
            const visible = mostrar && !!error;
            aviso.textContent = visible ? error : '';
            aviso.hidden = !visible;
            if (visible) entrada.setAttribute('aria-invalid', 'true');
            else entrada.removeAttribute('aria-invalid');
        };

        entrada.addEventListener('input', () => { escrito = true; revisar(); });
        entrada.addEventListener('blur', () => { if (escrito) mostrar = true; revisar(); });
        // Lo dispara el navegador al comprobar un campo que no cumple (al pulsar "Siguiente").
        entrada.addEventListener('invalid', () => { if (!mostrar) { mostrar = true; revisar(); } });
        revisar();
        revisiones.push(revisar);
    }

    return () => revisiones.forEach((revisar) => revisar());
}
