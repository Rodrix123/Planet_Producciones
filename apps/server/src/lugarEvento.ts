// Dónde es el evento, leído siempre de su cotización.
//
// Desde la Fase 2 de la reorganización de la base (migración 20261203120000) la logística del evento
// (fecha, hora, tipo, lugar, cliente y transporte) vive solo en `quote`; `events` guarda lo propio del
// evento (confirmación, pagos, contrato y horarios). Antes cada pantalla combinaba las copias de las dos
// tablas con su propia regla y cada una podía mostrar un lugar distinto (hallazgo H2).
//
// El lugar es una sede registrada (`quote.venue_id`) o, para la sede «Otro», un lugar escrito a mano
// (`venue_nombre_manual` y `venue_direccion_manual`): al guardar uno se borra el otro. Todas las
// consultas usan estas piezas, con la cotización como `q` y la sede como `v`.

/** Une la sede de la cotización `q` con el alias `v` (para LUGAR_SQL y `v.city`). */
export const JOIN_SEDE_SQL = 'left join public.venue v on v.id = q.venue_id';

/** Nombre del lugar: el de la sede registrada o, si no hay, el escrito a mano. Requiere JOIN_SEDE_SQL. */
export const LUGAR_SQL = "coalesce(v.name, nullif(btrim(q.venue_nombre_manual), ''))";

/** Dirección del evento: la que se escribió al crearlo o, si no hay, la del lugar escrito a mano. */
export const DIRECCION_SQL = "coalesce(nullif(btrim(q.address), ''), nullif(btrim(q.venue_direccion_manual), ''))";
