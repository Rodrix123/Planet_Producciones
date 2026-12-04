-- Vista previa de la Fase 2 (20261203120000_logistica_solo_en_quote.sql) - SOLO LECTURA
--
-- Cuenta, sin cambiar nada, cuántas cotizaciones recibiría cada dato del evento al aplicar la Fase 2.
-- Usa las mismas condiciones que la migración (la prueba instalacion-proyecto.test.ts lo comprueba).
-- Ejecútala en el SQL Editor de Supabase antes de aplicar la migración. Devuelve una sola fila.
--
--   eventos                   eventos que hay en la base
--   eventos_con_datos         eventos con algún dato en las 9 columnas (los que hay que archivar en CSV)
--   fecha, hora, tipo, ...    cotizaciones a las que la migración les cambiaría ese dato
--   horas_de_relleno          eventos con la hora 00:00 de «finalizar cotización», que no se copia
--   eventos_sin_fecha         eventos sin fecha ni en el evento ni en la cotización (no cambia al aplicarla)

select
    count(*) as eventos,
    count(*) filter (where num_nonnulls(e.client_id, e.event_type, e.venue_id, e.transportation_id, e.date, e.hour,
                                         e.address, e.venue_nombre_manual, e.venue_direccion_manual) > 0) as eventos_con_datos,
    count(*) filter (where e.date is not null and q.date is distinct from e.date) as fecha,
    count(*) filter (where e.hour is not null and e.hour <> time '00:00' and q.hour is distinct from e.hour) as hora,
    count(*) filter (where e.hour = time '00:00') as horas_de_relleno,
    count(*) filter (where nullif(btrim(e.event_type), '') is not null and q.event_type is distinct from e.event_type) as tipo,
    count(*) filter (where e.client_id is not null and q.client_id is distinct from e.client_id) as cliente,
    count(*) filter (where e.transportation_id is not null and q.transportation_id is distinct from e.transportation_id) as transporte,
    count(*) filter (where (e.venue_id is not null or nullif(btrim(e.venue_nombre_manual), '') is not null)
                       and (q.venue_id, q.venue_nombre_manual, q.venue_direccion_manual)
                           is distinct from (e.venue_id, e.venue_nombre_manual, e.venue_direccion_manual)) as lugar,
    count(*) filter (where nullif(btrim(e.address), '') is not null and q.address is distinct from e.address) as direccion,
    count(*) filter (where e.date is null and q.date is null) as eventos_sin_fecha
from public.events e
join public.quote q on q.id = e.quote_id;
