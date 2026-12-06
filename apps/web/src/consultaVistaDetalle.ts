// Vista de detalle de una cotización del directorio de clientes: ocupa el lugar de la vista
// principal (como en "Eventos en proceso"), con un encabezado fijo, pestañas y su entrada en el
// historial del navegador. El contenido de cada pestaña lo pinta consultaDetalle.ts.
//
// Necesita en la página el marcado de #detalleConsulta (encabezado, pestañas y #detalleContenido).

import { apiFetch } from './shared/api';
import {
    PESTANAS,
    pintarDetalle,
    type DetalleCotizacion,
    type EntradaHistorial,
    type Pestana
} from './consultaDetalle';
import { ESTADO_LABEL, nombreEvento, type ClienteFicha, type RegistroConsulta } from './shared/consultaDatos';
import { formatearCOP } from './shared/formatoCOP';
import type { ContratoInfo } from './shared/detalleCotizacion';

export interface RegistroDeCliente {
    cliente: ClienteFicha;
    registro: RegistroConsulta;
}

export interface OpcionesVistaDetalle {
    /** Lo que el detalle reemplaza en pantalla mientras está abierto. */
    vistaPrincipal: HTMLElement;
    /** Busca un registro al restaurar su detalle (atrás/adelante del navegador o recarga). */
    buscar(cotizacionId: number): Promise<RegistroDeCliente | null>;
    /** Al volver a la vista principal, p. ej. para devolver el foco a la fila de origen. */
    alCerrar?(): void;
}

export interface VistaDetalle {
    abrir(entrada: RegistroDeCliente): void;
    abierta(): boolean;
    /** Reabre el detalle que había al recargar o al volver con atrás/adelante. */
    restaurar(): Promise<void>;
}

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

async function leerJson<T>(res: Response): Promise<T> {
    if (!res.ok) throw new Error(`Respuesta ${res.status}`);
    return (await res.json()) as T;
}

const cotizacionDelHistorial = (estado: unknown): number | null => {
    const id = (estado as { cotizacion?: unknown } | null)?.cotizacion;
    return typeof id === 'number' ? id : null;
};

export function iniciarVistaDetalle(opciones: OpcionesVistaDetalle): VistaDetalle {
    const detalleEl = $('detalleConsulta');
    const contenido = $('detalleContenido');
    const estadoEl = $('detalleEstado');
    const titulo = $('detalleTitulo');
    const subtitulo = $('detalleSubtitulo');
    const total = $('detalleTotal');
    const pestanas = [...detalleEl.querySelectorAll<HTMLButtonElement>('[role="tab"][data-pestana]')];

    /** Si se abre otra fila antes de que llegue la anterior, la respuesta vieja se descarta. */
    let carga = 0;
    /** Dónde estaba la vista principal al abrir el detalle, para volver al mismo punto. */
    let scrollPrincipal = 0;
    let pestanaActual: Pestana = 'resumen';

    /**
     * Muestra una pestaña (patrón ARIA de pestañas). Si el detalle estaba desplazado, vuelve a su
     * inicio para que el contenido nuevo empiece justo bajo el encabezado fijo.
     */
    function activarPestana(pestana: Pestana, enfocar = false): void {
        pestanaActual = pestana;
        for (const boton of pestanas) {
            const activa = boton.dataset.pestana === pestana;
            boton.classList.toggle('active', activa);
            boton.setAttribute('aria-selected', String(activa));
            boton.tabIndex = activa ? 0 : -1;
            if (activa) {
                boton.scrollIntoView({ block: 'nearest', inline: 'nearest' });
                if (enfocar) boton.focus({ preventScroll: true });
            }
        }
        contenido.querySelectorAll<HTMLElement>('[role="tabpanel"]').forEach((panel) => {
            panel.hidden = panel.dataset.pestana !== pestana;
        });

        const inicioDetalle = detalleEl.getBoundingClientRect().top + window.scrollY;
        if (window.scrollY > inicioDetalle) window.scrollTo(0, inicioDetalle);
    }

    /** Flechas, Inicio y Fin recorren las pestañas, como en cualquier lista de pestañas. */
    function moverEntrePestanas(evento: KeyboardEvent): void {
        const actual = PESTANAS.indexOf(pestanaActual);
        const destino: Record<string, number> = {
            ArrowRight: (actual + 1) % PESTANAS.length,
            ArrowLeft: (actual - 1 + PESTANAS.length) % PESTANAS.length,
            Home: 0,
            End: PESTANAS.length - 1
        };
        if (!(evento.key in destino)) return;
        evento.preventDefault();
        activarPestana(PESTANAS[destino[evento.key]!]!, true);
    }

    function ponerCuenta(pestana: Pestana, cantidad: number | null): void {
        const cuenta = detalleEl.querySelector<HTMLElement>(`[data-cuenta="${pestana}"]`);
        if (cuenta) cuenta.textContent = cantidad === null ? '' : String(cantidad);
    }

    function mostrar({ cliente, registro }: RegistroDeCliente): void {
        if (detalleEl.hidden) scrollPrincipal = window.scrollY;

        estadoEl.textContent = ESTADO_LABEL[registro.estado] ?? registro.estado;
        titulo.textContent = nombreEvento(registro);
        subtitulo.textContent = `${cliente.nombre} · ${registro.numeroReferencia}`;
        total.textContent = formatearCOP(registro.total);
        ponerCuenta('servicios', null);
        ponerCuenta('historial', null);

        opciones.vistaPrincipal.hidden = true;
        detalleEl.hidden = false;
        window.scrollTo(0, 0);
        activarPestana('resumen');
        titulo.focus({ preventScroll: true });
    }

    /** Vuelve a la vista principal tal como estaba: mismos filtros, página y posición. */
    function cerrar(): void {
        carga++; // descarta una respuesta que todavía no llegó
        detalleEl.hidden = true;
        opciones.vistaPrincipal.hidden = false;
        window.scrollTo(0, scrollPrincipal);
        opciones.alCerrar?.();
    }

    /** Si el detalle se abrió con una entrada en el historial, "Volver" equivale al botón atrás. */
    function volver(): void {
        if (cotizacionDelHistorial(history.state) !== null) history.back();
        else cerrar();
    }

    async function cargar(entrada: RegistroDeCliente): Promise<void> {
        const id = entrada.registro.cotizacionId;
        const esta = ++carga;
        mostrar(entrada);
        contenido.innerHTML = '<div class="panel-estado"><i class="fa-solid fa-spinner fa-spin"></i> Cargando...</div>';

        try {
            const [resDetalle, resHistorial, resContrato] = await Promise.all([
                apiFetch(`/api/cotizaciones/${id}`),
                apiFetch(`/api/cotizaciones/${id}/historial`),
                apiFetch(`/api/contratos/${id}`)
            ]);
            const [detalle, historial, contrato] = await Promise.all([
                leerJson<DetalleCotizacion>(resDetalle),
                leerJson<EntradaHistorial[]>(resHistorial),
                leerJson<ContratoInfo>(resContrato)
            ]);
            if (esta !== carga) return;

            pintarDetalle(contenido, { ...entrada, detalle, historial, contrato }, (p) => activarPestana(p, true));
            ponerCuenta('servicios', detalle.items.length);
            ponerCuenta('historial', historial.length);
            activarPestana(pestanaActual);
        } catch (err) {
            console.error(err);
            if (esta !== carga) return;
            contenido.innerHTML = `
                <div class="panel-estado error">
                    <p>No se pudo cargar el contenido</p>
                    <button type="button" class="btn btn-secondary btn-sm consulta-reintentar" id="btnReintentarDetalle">
                        <i class="fa-solid fa-rotate-right"></i> Reintentar
                    </button>
                </div>`;
            $('btnReintentarDetalle').addEventListener('click', () => void cargar(entrada));
        }
    }

    /**
     * Abre el detalle de una cotización que el historial del navegador pide mostrar. Si ya no se
     * encuentra (otro cliente, borrada, sin conexión), se queda en la vista principal.
     */
    async function abrirDesdeHistorial(id: number): Promise<void> {
        const entrada = await opciones.buscar(id).catch((err) => { console.error(err); return null; });
        if (cotizacionDelHistorial(history.state) !== id) return; // mientras tanto se navegó a otro lado
        if (entrada) {
            void cargar(entrada);
            return;
        }
        history.replaceState(null, '');
        if (!detalleEl.hidden) cerrar();
    }

    $('btnVolverLista').addEventListener('click', volver);
    for (const boton of pestanas) {
        boton.addEventListener('click', () => activarPestana(boton.dataset.pestana as Pestana));
        boton.addEventListener('keydown', moverEntrePestanas);
    }
    document.addEventListener('keydown', (evento) => {
        if (evento.key === 'Escape' && !detalleEl.hidden) volver();
    });
    // Botón atrás/adelante del navegador: abre o cierra el detalle sin salir de la página.
    window.addEventListener('popstate', (evento) => {
        const id = cotizacionDelHistorial(evento.state);
        if (id !== null) void abrirDesdeHistorial(id);
        else if (!detalleEl.hidden) cerrar();
    });

    return {
        abrir(entrada) {
            // Una sola entrada por detalle: así "Volver" y el botón atrás llevan siempre a la vista principal.
            const estado = { cotizacion: entrada.registro.cotizacionId };
            if (cotizacionDelHistorial(history.state) !== null) history.replaceState(estado, '');
            else history.pushState(estado, '');
            void cargar(entrada);
        },

        abierta: () => !detalleEl.hidden,

        async restaurar() {
            // El navegador conserva `history.state` también al navegar a la misma URL desde un
            // enlace (p. ej. el menú lateral): en ese caso se descarta, porque quien pulsa el
            // enlace quiere la vista general y no el último detalle abierto.
            const id = cotizacionDelHistorial(history.state);
            if (id === null) return;
            const navegacion = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
            if (navegacion?.type === 'reload' || navegacion?.type === 'back_forward') await abrirDesdeHistorial(id);
            else history.replaceState(null, '');
        }
    };
}
