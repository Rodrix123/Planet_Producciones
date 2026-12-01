// Convención de carga de las páginas: mientras llegan los datos, cada lista muestra desde el HTML
//   <div class="panel-estado" data-carga><i class="fa-solid fa-spinner fa-spin"></i> Cargando...</div>
// y al dibujarla se reemplaza. Aquí está lo que pasa si la carga no termina bien.

const ERROR = '<div class="panel-estado error"><i class="fa-solid fa-triangle-exclamation"></i> No se pudo cargar el contenido</div>';

/** Cambia el contenido de esas listas por el aviso de que no se pudo cargar. */
function mostrarErrorDeCarga(ids: string[]): void {
    ids.forEach((id) => {
        const lista = document.getElementById(id);
        if (lista) lista.innerHTML = ERROR;
    });
}

/**
 * Ejecuta la carga de esas listas. La que al terminar siga en "Cargando..." (o haya quedado vacía
 * porque la carga falló) muestra el aviso de error. El fallo se sigue propagando.
 */
export async function conCarga(ids: string[], carga: () => Promise<unknown>): Promise<void> {
    let fallo = true;
    try {
        await carga();
        fallo = false;
    } finally {
        mostrarErrorDeCarga(ids.filter((id) => {
            const lista = document.getElementById(id);
            return lista !== null && (lista.querySelector('[data-carga]') !== null || (fallo && lista.childElementCount === 0));
        }));
    }
}
