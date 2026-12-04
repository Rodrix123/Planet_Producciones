// Cambios de precio del catálogo en una cotización (Fase 3 de la base de datos).
//
// Cuando cambia un precio del catálogo o de un transporte, la base lo actualiza en las cotizaciones que
// no están en firme, lo anota en su historial (tipo 'cambio_precio') y marca la cotización
// (precioCambiadoEn) hasta que la administradora lo da por visto. Aquí están la marca de la lista, el
// aviso del detalle con su botón «Entendido», el texto de esos cambios para el historial y la pregunta
// de qué total queda cuando el guardado no cuadra con sus partes. Nada de esto sale en el PDF al cliente.

import './cambioPrecio.css';
import { esc } from './panelShell';
import { apiFetch } from './api';

declare const Swal: any;

const formatterCOP = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', minimumFractionDigits: 0 });

/** Una línea de un cambio de precio, tal como la guarda la base en el historial. */
interface LineaCambio {
    tag: string | null;
    nombre: string;
    cantidad: number;
    precio: number;
}

/** Lo que guarda la base antes y después de un cambio de precio: el total y las líneas que cambiaron. */
interface LadoCambio {
    total: number;
    lineas: LineaCambio[];
}

/** Lo que este módulo lee de una entrada del historial. */
export interface EntradaCambioPrecio {
    tipo: string;
    itemsAntes?: unknown;
    itemsDespues?: unknown;
    creadoEn: string;
}

/** Lo que este módulo lee de una cotización. */
export interface CotizacionConPrecio {
    id: string;
    precioCambiadoEn?: string | null;
}

function lado(valor: unknown): LadoCambio | null {
    const v = valor as Partial<LadoCambio> | null;
    if (!v || !Array.isArray(v.lineas)) return null;
    return { total: Number(v.total), lineas: v.lineas };
}

// "Transporte (Manizales)", "Mesa cóctel" o "10 x Mesa cóctel".
function nombreLinea(l: LineaCambio): string {
    if (l.tag === 'TRANSPORTE Y LOGÍSTICA') return `Transporte (${l.nombre})`;
    return l.cantidad > 1 ? `${l.cantidad} x ${l.nombre}` : l.nombre;
}

/** Cada línea que cambió con su precio anterior y el nuevo: "Mesa cóctel: $40.000 → $50.000". */
function cambiosDeLineas(antes: LadoCambio, despues: LadoCambio): string[] {
    return antes.lineas.map((l, i) => {
        const nuevo = despues.lineas[i];
        return `${nombreLinea(l)}: ${formatterCOP.format(Number(l.precio))} → ${formatterCOP.format(Number(nuevo?.precio ?? l.precio))}`;
    });
}

/** Texto de una entrada 'cambio_precio' para el historial de la cotización. */
export function textoCambioPrecio(h: EntradaCambioPrecio): string {
    const antes = lado(h.itemsAntes);
    const despues = lado(h.itemsDespues);
    if (!antes || !despues) return 'Cambió un precio del catálogo y la cotización se actualizó.';
    return `Cambió el precio en el catálogo. ${cambiosDeLineas(antes, despues).join('; ')}. `
        + `Total: ${formatterCOP.format(antes.total)} → ${formatterCOP.format(despues.total)}.`;
}

/** Marca para la tarjeta de la lista; vacía si no hay un cambio de precio sin revisar. */
export function marcaPrecioCambiado(c: CotizacionConPrecio): string {
    if (!c.precioCambiadoEn) return '';
    return `<span class="badge badge-precio" title="Un precio del catálogo cambió y esta cotización se actualizó. Ábrela para revisarlo."><i class="fa-solid fa-tag"></i> Precio actualizado</span>`;
}

/**
 * Dibuja en `cont` el aviso de los cambios de precio que la administradora no ha revisado (los del
 * historial desde precioCambiadoEn), con el botón «Entendido». Si no hay ninguno, lo oculta. Al marcarlo
 * revisado llama a `alRevisar` con la cotización como quedó.
 */
export function renderAvisoPrecio<T extends CotizacionConPrecio>(
    cont: HTMLElement,
    cotizacion: T,
    historial: EntradaCambioPrecio[],
    alRevisar: (actualizada: T) => void
): void {
    cont.innerHTML = '';
    cont.classList.add('hidden');
    if (!cotizacion.precioCambiadoEn) return;

    const desde = Date.parse(cotizacion.precioCambiadoEn);
    const cambios = historial
        .filter((h) => h.tipo === 'cambio_precio' && Date.parse(h.creadoEn) >= desde)
        .map((h) => ({ antes: lado(h.itemsAntes), despues: lado(h.itemsDespues) }))
        .filter((c): c is { antes: LadoCambio; despues: LadoCambio } => !!c.antes && !!c.despues);

    const lineas = cambios.flatMap((c) => cambiosDeLineas(c.antes, c.despues));
    const total = cambios.length > 0
        ? `<p>Total: <strong>${formatterCOP.format(cambios[0].antes.total)}</strong> → <strong>${formatterCOP.format(cambios[cambios.length - 1].despues.total)}</strong></p>`
        : '';

    cont.innerHTML = `
        <div class="aviso-precio" role="status">
            <i class="fa-solid fa-tags aviso-precio-icono" aria-hidden="true"></i>
            <div class="aviso-precio-texto">
                <strong class="aviso-precio-titulo">Los precios del catálogo cambiaron</strong>
                <p>Esta cotización se actualizó con los precios nuevos. Revisa el total antes de enviarla al cliente; el cambio queda en el historial.</p>
                ${lineas.length > 0 ? `<ul>${lineas.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` : ''}
                ${total}
            </div>
            <button type="button" class="btn btn-secondary btn-sm" data-accion="precio-revisado">
                <i class="fa-solid fa-check"></i> Entendido
            </button>
        </div>
    `;
    cont.classList.remove('hidden');

    const boton = cont.querySelector<HTMLButtonElement>('[data-accion="precio-revisado"]')!;
    boton.addEventListener('click', async () => {
        boton.disabled = true;
        try {
            const res = await apiFetch(`/api/cotizaciones/${cotizacion.id}/precio-revisado`, { method: 'POST' });
            const datos = await res.json();
            if (!res.ok) {
                Swal.fire({ icon: 'error', title: 'No se pudo marcar como revisado', text: datos.message, confirmButtonColor: '#f97316' });
                return;
            }
            cont.innerHTML = '';
            cont.classList.add('hidden');
            alRevisar(datos as T);
        } finally {
            boton.disabled = false;
        }
    });
}

/**
 * Pregunta qué total queda cuando el guardado no coincide con lo que suman sus partes (cotizaciones de
 * antes de guardar el precio de cada servicio). Devuelve null si la administradora cancela.
 */
export async function elegirTotal(guardado: number, recalculado: number): Promise<'guardado' | 'recalculado' | null> {
    const r = await Swal.fire({
        icon: 'question',
        title: '¿Qué total queda?',
        html: `Esta cotización tiene guardado un total de <strong>${formatterCOP.format(guardado)}</strong>, pero sus servicios, el transporte y los elementos adicionales suman <strong>${formatterCOP.format(recalculado)}</strong>.`,
        showDenyButton: true,
        showCancelButton: true,
        confirmButtonText: `Conservar ${formatterCOP.format(guardado)}`,
        denyButtonText: `Usar ${formatterCOP.format(recalculado)}`,
        cancelButtonText: 'Cancelar',
        confirmButtonColor: '#f97316',
        denyButtonColor: '#1c1410'
    });
    if (r.isConfirmed) return 'guardado';
    if (r.isDenied) return 'recalculado';
    return null;
}
