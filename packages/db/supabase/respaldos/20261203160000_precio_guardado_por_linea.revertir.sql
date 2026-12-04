-- Revierte 20261203160000_precio_guardado_por_linea.sql
--
-- Quita los triggers y funciones de la Fase 3, las 4 columnas nuevas y el tipo cambio_precio del
-- historial (sus entradas pasan a comentarios, con el total de antes y el de después), y devuelve
-- update_total_quote y set_updated_at_event_quote a su texto original (copiado sin cambios de
-- supabase/migrations/0010_trigger_price_variants.sql y de 20260930140400_updated_at_triggers.sql).
-- quote_items.variant_id e inventory_variants.inventory_id vuelven a ON DELETE CASCADE.
--
-- Los totales no cambian. Si en Supabase el texto de las dos funciones no era este, se usa el que se
-- guardó antes de aplicar la migración. Con la reversa vuelven H3 (el total se calcula con el precio
-- vigente) y H10 (cambiar una línea falla), y hace falta el código anterior a la Fase 3.

begin;

drop trigger if exists precio_linea on public.quote_items;
drop trigger if exists cuadrar_total on public.quote;
drop trigger if exists actualizar_cotizaciones on public."PriceVariants";
drop trigger if exists actualizar_cotizaciones on public.transportation;

drop function if exists public.cambio_precio_transporte();
drop function if exists public.cambio_precio_catalogo();
drop function if exists public.actualizar_precios_de_variante(bigint);
drop function if exists public.cuadrar_total_cotizacion();
drop function if exists public.precio_linea_cotizacion();
drop function if exists public.cotizacion_congelada(bigint);
drop function if exists public.precio_catalogo(bigint, integer);

-- Funciones originales (0010_trigger_price_variants.sql y 20260930140400_updated_at_triggers.sql)
create or replace function update_total_quote()
returns trigger as $$
DECLARE
    v_quantity INTEGER;
    v_variant_id BIGINT;
    v_quote_id BIGINT;
    v_sign INTEGER;
    v_precio_tramo_exacto NUMERIC(10, 2);
    v_precio_base NUMERIC(10, 2);
    v_delta NUMERIC(10, 2);
BEGIN
    if (TG_OP = 'INSERT') or (TG_OP = 'UPDATE') THEN
      v_quantity := NEW.quantity;
      v_variant_id := NEW.variant_id;
      v_quote_id := NEW.quote_id;
      v_sign := 1;
    else
      v_quantity := OLD.quantity;
      v_variant_id := OLD.variant_id;
      v_quote_id := OLD.quote_id;
      v_sign := -1;
    end if;

    select price into v_precio_tramo_exacto
      from public."PriceVariants"
      where id_variant = v_variant_id and quantity = v_quantity;

    if v_precio_tramo_exacto is not null then
        v_delta := v_precio_tramo_exacto;
    else
        select price into v_precio_base
          from public."PriceVariants"
          where id_variant = v_variant_id and quantity = 1;
        v_delta := coalesce(v_precio_base, 0) * v_quantity;
    end if;

    update public.quote
    SET total = total + (v_sign * v_delta)
    WHERE id = v_quote_id;
   RETURN NEW;
end;
$$ language plpgsql;

CREATE OR REPLACE FUNCTION public.set_updated_at_event_quote()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    Update public.quote set updated_at = NOW() where id = NEW.quote_id;
    Update public.events set updated_at = NOW() where id = NEW.event_id;
    RETURN NEW;
END;
$$;

-- Las entradas de cambio de precio quedan como comentarios: el historial anterior no tiene ese tipo.
update public.quote_historial
   set tipo = 'comentario',
       comentario = 'Cambio de precio del catálogo: el total pasó de ' || coalesce(items_antes->>'total', '?')
                    || ' a ' || coalesce(items_despues->>'total', '?') || '.'
 where tipo = 'cambio_precio';
alter table public.quote_historial drop constraint if exists quote_historial_tipo_check;
alter table public.quote_historial add constraint quote_historial_tipo_check
    check (tipo = any (array['comentario', 'edicion', 'cambio_estado']));

alter table public.quote_items drop constraint if exists quote_items_precio_check;
alter table public.quote drop constraint if exists quote_transporte_precio_check;
alter table public.quote_items drop column if exists precio;
alter table public.quote
    drop column if exists transporte_precio,
    drop column if exists ajuste_total,
    drop column if exists precio_cambiado_en;

alter table public.quote_items
    drop constraint if exists quote_items_variant_id_fkey,
    add constraint quote_items_variant_id_fkey foreign key (variant_id)
        references public.inventory_variants (id) on delete cascade;
alter table public.inventory_variants
    drop constraint if exists inventory_variants_inventory_id_fkey,
    add constraint inventory_variants_inventory_id_fkey foreign key (inventory_id)
        references public.inventory (id) on delete cascade;

commit;

NOTIFY pgrst, 'reload schema';
