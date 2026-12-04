-- Vista previa de la Fase 3 (20261203160000_precio_guardado_por_linea.sql) - SOLO LECTURA
--
-- Cuenta, sin cambiar nada, cómo quedarían las cotizaciones al guardar el precio de cada parte. Usa
-- las mismas reglas que la migración (la prueba instalacion-proyecto.test.ts lo comprueba). Ejecútala
-- en el SQL Editor de Supabase antes de aplicar la migración. Devuelve una sola fila.
--
--   cotizaciones          cotizaciones que hay en la base
--   con_servicios         las que tienen servicios guardados (quote_items)
--   cuadran               las que su total es exactamente servicios + transporte + adicionales a los
--                         precios de hoy (quedan con ajuste 0)
--   sin_cuadrar           las que quedan con ajuste (su total no se explica por sus partes)
--   sin_servicios_con_ajuste  de esas, las que no tienen servicios guardados (las de octubre)
--   ajuste_negativo       de esas, las que se cobraron por debajo de sus partes a los precios de hoy
--                         (eventos de «Nuevo evento» con transporte, que no lo sumaban, o servicios que
--                         subieron de precio después de cotizar). Si una baja de precio las llevara por
--                         debajo de 0, su total queda en 0
--   suma_ajustes          suma de todos los ajustes, en pesos
--   en_firme              las que conservarán su precio si cambia el catálogo (contrato enviado,
--                         evento definitivo, algún pago o cancelada)
--   lineas                líneas de servicios
--   lineas_sin_precio     líneas cuyo servicio no tiene precio en el catálogo (quedan en 0)

with linea as (
    select qi.quote_id,
           coalesce(
               (select pv.price from public."PriceVariants" pv where pv.id_variant = qi.variant_id and pv.quantity = qi.quantity),
               (select pv.price from public."PriceVariants" pv where pv.id_variant = qi.variant_id and pv.quantity = 1) * qi.quantity,
               0) as precio
      from public.quote_items qi
), cotizacion as (
    select q.id,
           (select count(*) from public.quote_items qi where qi.quote_id = q.id) as servicios,
           q.total
             - coalesce((select t.price from public.transportation t where t.id = q.transportation_id), 0)
             - coalesce((select sum(l.precio) from linea l where l.quote_id = q.id), 0)
             - coalesce((select sum(x.quantity * x.unit_price) from public.quote_extra_items x where x.quote_id = q.id), 0) as ajuste,
           q.estado = 'cancelada'
             or exists (select 1 from public.events e
                         where e.quote_id = q.id
                           and (e.contrato_enviado_en is not null or e.confirmed or e.total_paid > 0
                                or exists (select 1 from public.transactions t where t.event_id = e.id))) as en_firme
      from public.quote q
)
select
    count(*) as cotizaciones,
    count(*) filter (where servicios > 0) as con_servicios,
    count(*) filter (where ajuste = 0) as cuadran,
    count(*) filter (where ajuste <> 0) as sin_cuadrar,
    count(*) filter (where ajuste <> 0 and servicios = 0) as sin_servicios_con_ajuste,
    count(*) filter (where ajuste < 0) as ajuste_negativo,
    coalesce(sum(ajuste), 0) as suma_ajustes,
    count(*) filter (where en_firme) as en_firme,
    (select count(*) from linea) as lineas,
    (select count(*) from linea where precio = 0) as lineas_sin_precio
from cotizacion;

-- Detalle de cada cotización con el ajuste que le quedaría (también de solo lectura), para revisar
-- una por una las que no dan 0. Quita los guiones y ejecútala sola:
--
-- select q.id, q.estado, q.created_at::date as creada, q.total,
--        (select count(*) from public.quote_items qi where qi.quote_id = q.id) as servicios,
--        q.total
--          - coalesce((select t.price from public.transportation t where t.id = q.transportation_id), 0)
--          - coalesce((select sum(coalesce(
--                (select pv.price from public."PriceVariants" pv where pv.id_variant = qi.variant_id and pv.quantity = qi.quantity),
--                (select pv.price from public."PriceVariants" pv where pv.id_variant = qi.variant_id and pv.quantity = 1) * qi.quantity,
--                0)) from public.quote_items qi where qi.quote_id = q.id), 0)
--          - coalesce((select sum(x.quantity * x.unit_price) from public.quote_extra_items x where x.quote_id = q.id), 0) as ajuste
--   from public.quote q
--  order by q.id;
