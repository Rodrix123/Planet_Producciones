// Pesos colombianos sin decimales ($ 1.250.000), como se muestran en el cotizador y en las listas y
// los detalles de los paneles.

export const formatterCOP = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', minimumFractionDigits: 0 });

export function formatearCOP(valor: number): string {
    return formatterCOP.format(valor);
}
