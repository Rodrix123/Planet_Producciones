-- Fase 3 de la reorganización de la base: cada cotización guarda lo que cobra - Planet Producciones
--
-- Tarea: «Organización y reducción de redundancias de la base de datos», Fase 3, hallazgos H3 y H10
-- (docs/base-de-datos/diagnostico-reorganizacion-2026-12-01.md). Decisiones del 2026-12-03.
--
-- Problema (H3): quote_items no guardaba precio. El total sumaba el precio vigente al agregar un
-- servicio y restaba el precio vigente al quitarlo: si el precio cambiaba en medio, el total quedaba
-- mal o la edición fallaba con el total negativo. Además, el trigger set_updated_at de quote_items
-- usaba NEW.event_id, que esa tabla no tiene, y cualquier cambio de una línea fallaba (H10).
--
-- Desde esta fase el total de una cotización es la suma de sus partes, todas guardadas en la base:
--     total = servicios (quote_items.precio) + transporte (quote.transporte_precio)
--           + elementos adicionales (quote_extra_items) + ajuste (quote.ajuste_total)
-- La base lo mantiene sola con triggers: el código ya no fija el total a mano.
--
--   1) Columnas nuevas, que se llenan con los precios vigentes. Ningún total cambia:
--      - quote_items.precio: lo que se cobra por la línea (el tramo exacto de "PriceVariants" para
--        esa cantidad o, si no hay, el precio por unidad por la cantidad).
--      - quote.transporte_precio: lo que se cobra por el transporte.
--      - quote.ajuste_total: lo que el total tiene y sus partes no explican. Es 0 en las cotizaciones
--        que cuadran; en las que no tienen servicios guardados es casi todo su total.
--      - quote.precio_cambiado_en: desde cuándo la cotización tiene un cambio de precio que la
--        administradora todavía no revisó (null si no hay).
--   2) Cuando cambia un precio del catálogo ("PriceVariants") o del transporte (transportation), la
--      base lo actualiza en las cotizaciones que no están en firme, lo anota en su historial (tipo
--      cambio_precio) y las marca para que la administradora lo vea (decisión D6 del 3-dic). Están en
--      firme las que tienen el contrato enviado, el evento definitivo o algún pago, y las canceladas:
--      esas conservan el precio con el que se cotizaron.
--   3) update_total_quote suma y resta el precio guardado de cada línea, no el vigente (H3), y
--      set_updated_at de quote_items ya no usa NEW.event_id (H10).
--   4) Al crear una cotización se guarda el precio vigente de su transporte, y lo que su total tenga
--      además de eso queda como ajuste; al cambiar de transporte, el total se ajusta solo. Un ajuste
--      negativo nunca deja el total por debajo de 0 (si una baja de precio lo llevaría ahí, queda en 0).
--   5) quote_items.variant_id e inventory_variants.inventory_id pasan a ON DELETE RESTRICT: borrar un
--      servicio o un elemento del catálogo ya no borra en silencio las líneas de las cotizaciones.
--
-- Todo va en un solo bloque. Antes de cambiar nada comprueba que existan las tablas y que la base no
-- tenga solo algunas de las columnas nuevas. Si algo no se cumple, se detiene con un error y no cambia
-- nada. Se puede ejecutar más de una vez: si las columnas ya existen, no las vuelve a llenar.
--
-- No borra ni reemplaza datos: solo agrega columnas y las llena. Va junto con el código de la Fase 3,
-- que lee los precios guardados y deja que la base ajuste el total: con el código anterior, cambiar el
-- transporte de una cotización lo descontaría dos veces y un evento creado desde «Nuevo evento»
-- quedaría con el total sin cuadrar. Se aplica justo antes de publicar ese código.
--
-- Cómo aplicarla en Supabase (con autorización y avisando al equipo, porque la base es compartida):
--   1. Ejecuta la vista previa (consultas/20261203160000_precio_guardado_por_linea.vista_previa.sql) y
--      revisa cuántas cotizaciones cuadran y cuáles quedan con ajuste.
--   2. Guarda el texto actual de las dos funciones que se reescriben (2 filas):
--        select proname, pg_get_functiondef(oid) from pg_proc
--         where pronamespace = 'public'::regnamespace
--           and proname in ('update_total_quote', 'set_updated_at_event_quote');
--   3. Pega el archivo completo en el SQL Editor y ejecútalo.
--   4. Ejecuta las consultas de verificación del final.
-- Para volver atrás: respaldos/20261203160000_precio_guardado_por_linea.revertir.sql.

do $$
declare
    columnas_nuevas integer;
begin
    -- ------------------------------------------------------------------------
    -- 0) Comprobaciones: si algo no se cumple, se detiene antes de cambiar nada
    -- ------------------------------------------------------------------------
    if to_regclass('public.quote') is null or to_regclass('public.quote_items') is null
       or to_regclass('public.quote_extra_items') is null or to_regclass('public."PriceVariants"') is null
       or to_regclass('public.transportation') is null or to_regclass('public.quote_historial') is null
       or to_regclass('public.events') is null or to_regclass('public.transactions') is null
       or to_regclass('public.inventory_variants') is null or to_regclass('public.inventory') is null then
        raise exception 'Fase 3: faltan tablas (quote, quote_items, quote_extra_items, "PriceVariants", transportation, quote_historial, events, transactions o el inventario). Aplica antes las migraciones anteriores. No se cambió nada.';
    end if;

    select count(*) into columnas_nuevas from information_schema.columns
     where table_schema = 'public'
       and (table_name::text, column_name::text) in (('quote_items', 'precio'), ('quote', 'transporte_precio'),
                                                    ('quote', 'ajuste_total'), ('quote', 'precio_cambiado_en'));
    if columnas_nuevas not in (0, 4) then
        raise exception 'Fase 3: la base tiene % de las 4 columnas nuevas y se esperaban todas o ninguna. Revísala antes de seguir. No se cambió nada.', columnas_nuevas;
    end if;

    -- ------------------------------------------------------------------------
    -- 1) Columnas nuevas, llenas con los precios vigentes (solo la primera vez)
    -- ------------------------------------------------------------------------
    if columnas_nuevas = 0 then
        alter table public.quote_items add column precio numeric(10, 2);
        alter table public.quote
            add column transporte_precio numeric(10, 2),
            add column ajuste_total numeric(10, 2) not null default 0,
            add column precio_cambiado_en timestamptz;

        -- Mientras se llenan, sin los triggers de estas tablas: los anteriores volverían a sumar cada
        -- línea al total y cambiarían la fecha de modificación de todas las cotizaciones.
        alter table public.quote_items disable trigger user;
        alter table public.quote disable trigger user;

        update public.quote_items qi
           set precio = coalesce(
                   (select pv.price from public."PriceVariants" pv where pv.id_variant = qi.variant_id and pv.quantity = qi.quantity),
                   (select pv.price from public."PriceVariants" pv where pv.id_variant = qi.variant_id and pv.quantity = 1) * qi.quantity,
                   0);

        update public.quote q
           set transporte_precio = coalesce((select t.price from public.transportation t where t.id = q.transportation_id), 0);

        update public.quote q
           set ajuste_total = q.total - q.transporte_precio
                 - coalesce((select sum(qi.precio) from public.quote_items qi where qi.quote_id = q.id), 0)
                 - coalesce((select sum(x.quantity * x.unit_price) from public.quote_extra_items x where x.quote_id = q.id), 0);

        alter table public.quote_items enable trigger user;
        alter table public.quote enable trigger user;

        alter table public.quote_items alter column precio set not null;
        alter table public.quote alter column transporte_precio set not null;
        alter table public.quote_items add constraint quote_items_precio_check check (precio >= 0);
        alter table public.quote add constraint quote_transporte_precio_check check (transporte_precio >= 0);
    end if;

    -- ------------------------------------------------------------------------
    -- 2) Precio del catálogo y cotizaciones en firme
    -- ------------------------------------------------------------------------

    -- Lo que cuesta hoy una línea: el tramo exacto para esa cantidad o, si no hay, el precio por unidad
    -- (tramo de cantidad 1) por la cantidad. La misma regla que usaba update_total_quote.
    create or replace function public.precio_catalogo(p_variante bigint, p_cantidad integer)
    returns numeric
    language sql
    stable
    as $fn$
        select coalesce(
            (select price from public."PriceVariants" where id_variant = p_variante and quantity = p_cantidad),
            (select price from public."PriceVariants" where id_variant = p_variante and quantity = 1) * p_cantidad,
            0)
    $fn$;

    -- Una cotización en firme conserva sus precios: contrato enviado, evento definitivo, algún pago
    -- registrado, o cancelada (decisión D6 del 3-dic).
    create or replace function public.cotizacion_congelada(p_cotizacion bigint)
    returns boolean
    language sql
    stable
    as $fn$
        select exists (select 1 from public.quote q where q.id = p_cotizacion and q.estado = 'cancelada')
            or exists (select 1 from public.events e
                        where e.quote_id = p_cotizacion
                          and (e.contrato_enviado_en is not null or e.confirmed or e.total_paid > 0
                               or exists (select 1 from public.transactions t where t.event_id = e.id)))
    $fn$;

    -- ------------------------------------------------------------------------
    -- 3) Las líneas guardan su precio y el total suma y resta ese precio (H3, H10)
    -- ------------------------------------------------------------------------

    -- Una línea nueva sin precio toma el del catálogo; si cambia de servicio o de cantidad, también.
    -- Si el precio viene dado (una cotización en firme que conserva el suyo), se respeta.
    create or replace function public.precio_linea_cotizacion()
    returns trigger
    language plpgsql
    as $fn$
    begin
        if TG_OP = 'INSERT' then
            if NEW.precio is null then
                NEW.precio := public.precio_catalogo(NEW.variant_id, NEW.quantity);
            end if;
        elsif (NEW.variant_id, NEW.quantity) is distinct from (OLD.variant_id, OLD.quantity)
              and NEW.precio is not distinct from OLD.precio then
            NEW.precio := public.precio_catalogo(NEW.variant_id, NEW.quantity);
        end if;
        return NEW;
    end;
    $fn$;

    -- Suma al total el precio guardado de la línea nueva y resta el de la anterior. Antes usaba el
    -- precio vigente en los dos casos (H3) y, al editar una línea, sumaba sin restar.
    create or replace function public.update_total_quote()
    returns trigger
    language plpgsql
    as $fn$
    begin
        if TG_OP = 'UPDATE' and NEW.quote_id = OLD.quote_id then
            update public.quote set total = total + NEW.precio - OLD.precio where id = NEW.quote_id;
            return null;
        end if;
        if TG_OP in ('UPDATE', 'DELETE') then
            update public.quote set total = total - OLD.precio where id = OLD.quote_id;
        end if;
        if TG_OP in ('INSERT', 'UPDATE') then
            update public.quote set total = total + NEW.precio where id = NEW.quote_id;
        end if;
        return null;
    end;
    $fn$;

    -- Al cambiar una línea se marca la cotización como modificada. Antes también tocaba
    -- events.updated_at con NEW.event_id, que quote_items no tiene, y todo cambio fallaba (H10).
    create or replace function public.set_updated_at_event_quote()
    returns trigger
    language plpgsql
    as $fn$
    begin
        update public.quote set updated_at = now() where id = NEW.quote_id;
        return NEW;
    end;
    $fn$;

    -- El transporte y el ajuste forman parte del total: si cambian, el total cambia con ellos. Al crear
    -- la cotización, el transporte toma el precio vigente y lo que su total tenga además de eso (antes
    -- de agregarle servicios) queda como ajuste. Al cambiar de transporte, toma el precio del nuevo.
    -- Un ajuste negativo (una cotización que se cobró por debajo de sus partes, como los eventos de
    -- «Nuevo evento», que no sumaban el transporte) nunca deja el total por debajo de 0: si una baja de
    -- precio o quitar servicios lo llevaría ahí, el ajuste se reduce hasta dejarlo en 0. Sin esta regla,
    -- la base rechazaría el cambio de precio del catálogo entero por una sola cotización.
    create or replace function public.cuadrar_total_cotizacion()
    returns trigger
    language plpgsql
    as $fn$
    begin
        if TG_OP = 'INSERT' then
            if NEW.transporte_precio is null then
                NEW.transporte_precio := coalesce((select price from public.transportation where id = NEW.transportation_id), 0);
            end if;
            NEW.ajuste_total := NEW.total - NEW.transporte_precio;
            return NEW;
        end if;
        if NEW.transportation_id is distinct from OLD.transportation_id
           and NEW.transporte_precio is not distinct from OLD.transporte_precio then
            NEW.transporte_precio := coalesce((select price from public.transportation where id = NEW.transportation_id), 0);
        end if;
        NEW.total := NEW.total + (NEW.transporte_precio - OLD.transporte_precio) + (NEW.ajuste_total - OLD.ajuste_total);
        if NEW.total < 0 and NEW.ajuste_total < 0 then
            -- total = partes + ajuste: el ajuste pasa a ser -partes (sigue siendo negativo) y el total, 0.
            NEW.ajuste_total := NEW.ajuste_total - NEW.total;
            NEW.total := 0;
        end if;
        return NEW;
    end;
    $fn$;

    -- ------------------------------------------------------------------------
    -- 4) Un precio del catálogo cambia: se actualiza en las cotizaciones que no están en firme
    -- ------------------------------------------------------------------------

    -- Actualiza las líneas de un servicio cuyo precio guardado ya no es el del catálogo, cotización por
    -- cotización, y deja en el historial qué cambió y cómo quedó el total.
    create or replace function public.actualizar_precios_de_variante(p_variante bigint)
    returns void
    language plpgsql
    as $fn$
    declare
        c record;
        total_antes numeric;
        total_despues numeric;
    begin
        for c in
            select qi.quote_id,
                   jsonb_agg(jsonb_build_object('tag', i.type, 'nombre', iv.simple_description,
                                                'cantidad', qi.quantity, 'precio', qi.precio) order by qi.quantity) as antes,
                   jsonb_agg(jsonb_build_object('tag', i.type, 'nombre', iv.simple_description, 'cantidad', qi.quantity,
                                                'precio', public.precio_catalogo(qi.variant_id, qi.quantity)) order by qi.quantity) as despues
              from public.quote_items qi
              join public.inventory_variants iv on iv.id = qi.variant_id
              left join public.inventory i on i.id = iv.inventory_id
             where qi.variant_id = p_variante
               and qi.precio is distinct from public.precio_catalogo(qi.variant_id, qi.quantity)
               and not public.cotizacion_congelada(qi.quote_id)
             group by qi.quote_id
        loop
            select total into total_antes from public.quote where id = c.quote_id;
            update public.quote_items
               set precio = public.precio_catalogo(variant_id, quantity)
             where quote_id = c.quote_id and variant_id = p_variante
               and precio is distinct from public.precio_catalogo(variant_id, quantity);
            update public.quote
               set precio_cambiado_en = coalesce(precio_cambiado_en, now())
             where id = c.quote_id
            returning total into total_despues;
            insert into public.quote_historial (quote_id, tipo, profile_nombre, items_antes, items_despues)
            values (c.quote_id, 'cambio_precio', 'Catálogo de precios',
                    jsonb_build_object('total', total_antes, 'lineas', c.antes),
                    jsonb_build_object('total', total_despues, 'lineas', c.despues));
        end loop;
    end;
    $fn$;

    create or replace function public.cambio_precio_catalogo()
    returns trigger
    language plpgsql
    as $fn$
    begin
        if TG_OP in ('UPDATE', 'DELETE') then
            perform public.actualizar_precios_de_variante(OLD.id_variant);
        end if;
        if TG_OP = 'INSERT' or (TG_OP = 'UPDATE' and NEW.id_variant is distinct from OLD.id_variant) then
            perform public.actualizar_precios_de_variante(NEW.id_variant);
        end if;
        return null;
    end;
    $fn$;

    create or replace function public.cambio_precio_transporte()
    returns trigger
    language plpgsql
    as $fn$
    declare
        c record;
        total_despues numeric;
    begin
        for c in
            select q.id, q.total, q.transporte_precio
              from public.quote q
             where q.transportation_id = NEW.id
               and q.transporte_precio is distinct from NEW.price
               and not public.cotizacion_congelada(q.id)
        loop
            update public.quote
               set transporte_precio = NEW.price,
                   precio_cambiado_en = coalesce(precio_cambiado_en, now())
             where id = c.id
            returning total into total_despues;
            insert into public.quote_historial (quote_id, tipo, profile_nombre, items_antes, items_despues)
            values (c.id, 'cambio_precio', 'Catálogo de precios',
                    jsonb_build_object('total', c.total, 'lineas', jsonb_build_array(jsonb_build_object(
                        'tag', 'TRANSPORTE Y LOGÍSTICA', 'nombre', NEW.city, 'cantidad', 1, 'precio', c.transporte_precio))),
                    jsonb_build_object('total', total_despues, 'lineas', jsonb_build_array(jsonb_build_object(
                        'tag', 'TRANSPORTE Y LOGÍSTICA', 'nombre', NEW.city, 'cantidad', 1, 'precio', NEW.price))));
        end loop;
        return null;
    end;
    $fn$;

    -- Ninguna de estas funciones se llama desde la API de Supabase: solo las usan los triggers.
    revoke all on function public.precio_catalogo(bigint, integer) from public, anon, authenticated;
    revoke all on function public.cotizacion_congelada(bigint) from public, anon, authenticated;
    revoke all on function public.actualizar_precios_de_variante(bigint) from public, anon, authenticated;
    revoke all on function public.precio_linea_cotizacion() from public, anon, authenticated;
    revoke all on function public.cuadrar_total_cotizacion() from public, anon, authenticated;
    revoke all on function public.cambio_precio_catalogo() from public, anon, authenticated;
    revoke all on function public.cambio_precio_transporte() from public, anon, authenticated;

    -- ------------------------------------------------------------------------
    -- 5) Triggers
    -- ------------------------------------------------------------------------
    create or replace trigger precio_linea
        before insert or update on public.quote_items
        for each row execute function public.precio_linea_cotizacion();

    create or replace trigger cuadrar_total
        before insert or update on public.quote
        for each row execute function public.cuadrar_total_cotizacion();

    create or replace trigger actualizar_cotizaciones
        after insert or update or delete on public."PriceVariants"
        for each row execute function public.cambio_precio_catalogo();

    create or replace trigger actualizar_cotizaciones
        after update of price on public.transportation
        for each row when (OLD.price is distinct from NEW.price)
        execute function public.cambio_precio_transporte();

    -- ------------------------------------------------------------------------
    -- 6) El historial acepta el cambio de precio
    -- ------------------------------------------------------------------------
    alter table public.quote_historial drop constraint if exists quote_historial_tipo_check;
    alter table public.quote_historial add constraint quote_historial_tipo_check
        check (tipo = any (array['comentario', 'edicion', 'cambio_estado', 'cambio_precio']));

    -- ------------------------------------------------------------------------
    -- 7) Borrar un servicio o un elemento del catálogo ya no borra líneas cotizadas
    -- ------------------------------------------------------------------------
    if exists (select 1 from pg_constraint where conname = 'quote_items_variant_id_fkey' and confdeltype <> 'r') then
        alter table public.quote_items
            drop constraint quote_items_variant_id_fkey,
            add constraint quote_items_variant_id_fkey foreign key (variant_id)
                references public.inventory_variants (id) on delete restrict;
    end if;
    if exists (select 1 from pg_constraint where conname = 'inventory_variants_inventory_id_fkey' and confdeltype <> 'r') then
        alter table public.inventory_variants
            drop constraint inventory_variants_inventory_id_fkey,
            add constraint inventory_variants_inventory_id_fkey foreign key (inventory_id)
                references public.inventory (id) on delete restrict;
    end if;
end $$;

NOTIFY pgrst, 'reload schema';

-- ---------------------------------------------------------------------------------------------
-- VERIFICACIÓN (solo lectura). Ejecutar después de aplicarla:
--
-- 1) Las 4 columnas nuevas (4 filas):
--      select table_name, column_name from information_schema.columns
--       where table_schema = 'public'
--         and (table_name, column_name) in (('quote_items', 'precio'), ('quote', 'transporte_precio'),
--                                           ('quote', 'ajuste_total'), ('quote', 'precio_cambiado_en'));
-- 2) Todas las cotizaciones cuadran con sus partes (0):
--      select count(*) from public.quote q
--       where q.total <> q.transporte_precio + q.ajuste_total
--             + coalesce((select sum(precio) from public.quote_items where quote_id = q.id), 0)
--             + coalesce((select sum(quantity * unit_price) from public.quote_extra_items where quote_id = q.id), 0);
-- 3) Cotizaciones con ajuste (debe dar lo mismo que sin_cuadrar en la vista previa):
--      select count(*) from public.quote where ajuste_total <> 0;
-- 4) Los 4 triggers nuevos (4 filas):
--      select tgrelid::regclass, tgname from pg_trigger
--       where tgname in ('precio_linea', 'cuadrar_total', 'actualizar_cotizaciones') and not tgisinternal;
-- 5) Las dos claves en RESTRICT (2 filas, las dos con «r»):
--      select conname, confdeltype from pg_constraint
--       where conname in ('quote_items_variant_id_fkey', 'inventory_variants_inventory_id_fkey');
-- ---------------------------------------------------------------------------------------------
