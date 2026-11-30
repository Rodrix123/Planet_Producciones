// Regreso del perfil de un cliente al directorio con los mismos filtros, página y posición.
//
// El directorio guarda su estado al abrir un perfil; el perfil arma con él sus enlaces de
// regreso y deja una marca para que el directorio sepa que se vuelve a él (y no que se abre de
// nuevo desde el menú, que debe mostrar la vista general).

const CLAVE_POSICION = 'planet.directorioClientes.posicion';
const CLAVE_REGRESO = 'planet.directorioClientes.regreso';

export interface PosicionDirectorio {
    /** location.search del directorio: filtros, página y tamaño de página. */
    busqueda: string;
    scroll: number;
    /** Cliente que se abrió, para devolverle el foco. */
    cliente: string;
}

function leer(): PosicionDirectorio | null {
    try {
        const guardada = JSON.parse(sessionStorage.getItem(CLAVE_POSICION) ?? 'null') as PosicionDirectorio | null;
        return guardada && typeof guardada.busqueda === 'string' ? guardada : null;
    } catch {
        return null; // almacenamiento bloqueado o dañado: se vuelve a la vista general
    }
}

export function guardarPosicionDirectorio(posicion: PosicionDirectorio): void {
    try {
        sessionStorage.setItem(CLAVE_POSICION, JSON.stringify(posicion));
    } catch {
        // Sin almacenamiento (navegación privada estricta) solo se pierde la posición.
    }
}

/** URL del directorio tal como se dejó (o la vista general si no se pasó por él). */
export function rutaDirectorio(): string {
    return `consulta.html${leer()?.busqueda ?? ''}`;
}

/** El perfil la llama justo antes de volver al directorio por uno de sus enlaces. */
export function marcarRegreso(): void {
    try {
        sessionStorage.setItem(CLAVE_REGRESO, '1');
    } catch {
        // Igual que arriba.
    }
}

/**
 * Posición a restaurar en el directorio, si se está regresando a él (por un enlace del perfil o
 * con el botón atrás) y con los mismos filtros con que se dejó. La marca se consume.
 */
export function posicionAlRegresar(busquedaActual: string): PosicionDirectorio | null {
    let marcado = false;
    try {
        marcado = sessionStorage.getItem(CLAVE_REGRESO) === '1';
        sessionStorage.removeItem(CLAVE_REGRESO);
    } catch {
        // Igual que arriba.
    }
    const navegacion = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    const regresa = marcado || navegacion?.type === 'back_forward';
    const guardada = leer();
    return regresa && guardada?.busqueda === busquedaActual ? guardada : null;
}
