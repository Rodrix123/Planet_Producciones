// Piezas del detalle de una cotización que comparten Cotizaciones definitivas, En proceso y Eventos
// programados: los servicios y elementos adicionales tal como los devuelve /api/cotizaciones, su lista
// en el detalle y el estado del contrato (que también lee el detalle del directorio de clientes).
// La página de Cotizaciones, que edita los servicios, usa los tipos de catalogoCotizacion.ts.

import { esc } from './panelShell';
import { formatterCOP } from './formatoCOP';

/** Un servicio de la cotización. */
export interface ItemCotizado {
    variantId: number;
    cantidad: number;
    tag: string;
    nombre: string;
    descripcion: string;
    precioUnit: number;
    nota?: string | null;
}

/** Un elemento adicional: no sale de la bodega, se consigue aparte; se muestra como un servicio más. */
export interface ExtraCotizado {
    tag: string;
    nombre: string;
    descripcion: string;
    cantidad: number;
    precioUnit: number;
    nota?: string | null;
}

/** Estado del contrato que devuelve /api/contratos/:id. */
export interface ContratoInfo {
    enviadoEn: string | null;
    firmadoSubidoEn: string | null;
    tieneFirmado: boolean;
    archivoFirmadoDisponible: boolean;
}

/** Servicios y elementos adicionales como filas del detalle (#listaItemsDetalle), cada uno con su precio por la cantidad. */
export function htmlServiciosDetalle(cotizacion: { items: ItemCotizado[]; extras?: ExtraCotizado[] }): string {
    return [...cotizacion.items, ...(cotizacion.extras ?? [])].map((item) => `
        <div class="detail-row">
            <div>
                <div class="detail-row-main"><strong>${esc(item.cantidad > 1 ? `${item.cantidad} x ${item.nombre}` : item.nombre)}</strong></div>
                <div class="detail-row-sub">${esc(item.tag + (item.descripcion ? ' · Incluye: ' + item.descripcion : ''))}</div>
                ${item.nota ? `<div class="detail-row-sub" style="color:var(--orange-main); margin-top:0.3rem;"><i class="fa-solid fa-note-sticky"></i> ${esc(item.nota)}</div>` : ''}
            </div>
            <div class="detail-row-price">${formatterCOP.format(item.precioUnit * item.cantidad)}</div>
        </div>
    `).join('');
}
