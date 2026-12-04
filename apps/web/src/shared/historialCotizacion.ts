// Historial de una cotización (GET /api/cotizaciones/:id/historial), del más antiguo al más nuevo:
// comentarios, ediciones de servicios, cambios de estado y cambios de precio del catálogo. Lo dibujan
// Cotizaciones y Eventos en proceso, que antes tenían cada una su copia.

import { esc } from './panelShell';
import { textoCambioPrecio } from './cambioPrecio';

// Una entrada del historial: comentario, edición de servicios, cambio de estado o cambio de precio.
export interface HistorialEntry {
    id: string;
    tipo: 'comentario' | 'edicion' | 'cambio_estado' | 'cambio_precio';
    comentario: string | null;
    estadoAntes: string | null;
    estadoDespues: string | null;
    itemsAntes?: unknown;
    itemsDespues?: unknown;
    usuarioNombre: string | null;
    creadoEn: string;
}

// Cómo se nombra cada estado en pantalla.
const ESTADO_LABEL: Record<string, string> = {
    recibida: 'Recibida', en_revision: 'En revisión', finalizada: 'Finalizada',
    contrato_enviado: 'Contrato enviado', programada: 'Programada', cancelada: 'Cancelada'
};

function textoEntrada(h: HistorialEntry): string {
    if (h.tipo === 'comentario') return h.comentario || '';
    // La edición puede traer qué total quedó, si el guardado no cuadraba con sus partes.
    if (h.tipo === 'edicion') return ['Se editaron los servicios de la cotización.', h.comentario].filter(Boolean).join(' ');
    if (h.tipo === 'cambio_precio') return textoCambioPrecio(h);
    return `Cambio de estado: ${ESTADO_LABEL[h.estadoAntes || ''] || h.estadoAntes} → ${ESTADO_LABEL[h.estadoDespues || ''] || h.estadoDespues}`;
}

/** Dibuja el historial de la cotización en `cont` (del más antiguo al más nuevo). */
export function renderHistorial(cont: HTMLElement, historial: HistorialEntry[]): void {
    cont.innerHTML = '';
    if (historial.length === 0) {
        cont.innerHTML = '<p style="color:var(--text-muted); font-size:0.9rem;">Todavía no hay comentarios ni cambios registrados.</p>';
        return;
    }
    historial.forEach((h) => {
        const fecha = new Date(h.creadoEn).toLocaleString('es-CO');
        const div = document.createElement('div');
        div.className = 'comment-item';
        div.innerHTML = `
            <div class="comment-meta">${esc(h.usuarioNombre || 'Sistema')} · ${fecha}</div>
            <div>${h.tipo === 'cambio_precio' ? '<i class="fa-solid fa-tag" style="color:var(--orange-text);"></i> ' : ''}${esc(textoEntrada(h))}</div>
        `;
        cont.appendChild(div);
    });
}
