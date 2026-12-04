-- Revierte 20261202120000_reconciliar_esquema_con_supabase.sql, SOLO en una base nueva o de pruebas.
--
-- NO ejecutar en Supabase: allí la migración no cambió nada, y esta reversa borraría "PriceVariants"
-- (los precios del catálogo) y quote.address, que ya existían. Para impedirlo, se detiene sin cambiar
-- nada si "PriceVariants" tiene alguna fila o si quote.address tiene algún dato.

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public."PriceVariants")
       OR EXISTS (SELECT 1 FROM public.quote WHERE address IS NOT NULL) THEN
        RAISE EXCEPTION 'La base tiene precios en "PriceVariants" o direcciones en quote.address: esta reversa es solo para una base nueva. No se cambió nada.';
    END IF;
END $$;

ALTER TABLE public.events DROP CONSTRAINT IF EXISTS events_client_id_fkey;
ALTER TABLE public.events ADD CONSTRAINT events_client_id_fkey
    FOREIGN KEY (client_id) REFERENCES public.users (id) ON DELETE SET NULL;
ALTER TABLE public.events DROP CONSTRAINT IF EXISTS events_venue_id_fkey;
ALTER TABLE public.events ADD CONSTRAINT events_venue_id_fkey
    FOREIGN KEY (venue_id) REFERENCES public.venue (id) ON DELETE SET NULL;
ALTER TABLE public.events DROP CONSTRAINT IF EXISTS events_transportation_id_fkey;
ALTER TABLE public.events ADD CONSTRAINT events_transportation_id_fkey
    FOREIGN KEY (transportation_id) REFERENCES public.transportation (id) ON DELETE SET NULL;

ALTER TABLE public.inventory_variants
    ADD COLUMN IF NOT EXISTS price NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (price >= 0);

-- Solo se pueden volver a exigir si no hay filas sin valor.
ALTER TABLE public.events ALTER COLUMN date SET NOT NULL, ALTER COLUMN hour SET NOT NULL;
ALTER TABLE public.profiles ALTER COLUMN nombre SET NOT NULL;

ALTER TABLE public.quote DROP COLUMN IF EXISTS address;
DROP TABLE IF EXISTS public."PriceVariants";

NOTIFY pgrst, 'reload schema';
