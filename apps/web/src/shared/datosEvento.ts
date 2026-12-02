// Datos del evento en una línea, para el pie de la pestaña Resumen (resumen-evento.ts).

import { formatearFecha, type EventoDto } from './etapasPersonal';

/** "Grado / Prom Night · Domingo, 29 de noviembre de 2026 · Pereira 1": tipo, fecha y lugar. */
export function datosDelEvento(evento: EventoDto): string {
    const partes = [evento.nombre, evento.fecha ? formatearFecha(evento.fecha) : 'Fecha por definir'];
    if (evento.lugar) partes.push(evento.lugar);
    return partes.join(' · ');
}
