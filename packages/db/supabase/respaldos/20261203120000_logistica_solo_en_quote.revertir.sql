-- Revierte 20261203120000_logistica_solo_en_quote.sql
--
-- Vuelve a crear en events las 9 columnas de logística, como estaban en Supabase (fecha y hora
-- opcionales; claves hacia users, venue y transportation sin regla de borrado), y las llena con lo que
-- tiene cada cotización. Devuelve max_date_validation y event_quote_verification a su texto original
-- (copiado sin cambios de 20260930140400_updated_at_triggers.sql), que lee events.date.
--
-- Lo que la Fase 2 reemplazó en quote (las fechas y demás datos en los que el evento ganaba) se
-- recupera del CSV de quote, y las horas 00:00 de relleno, del CSV de events; los dos se exportaron
-- antes de aplicarla. Si en Supabase el texto de las dos funciones no era este, se usa el que se
-- guardó entonces. Para usarla hace falta el código anterior a la Fase 2, que lee estas columnas.

begin;

alter table public.events
    add column if not exists venue_id bigint,
    add column if not exists transportation_id bigint,
    add column if not exists event_type varchar(100),
    add column if not exists address varchar(255),
    add column if not exists date date,
    add column if not exists hour time,
    add column if not exists client_id bigint,
    add column if not exists venue_nombre_manual text,
    add column if not exists venue_direccion_manual text;

alter table public.events drop constraint if exists events_client_id_fkey;
alter table public.events add constraint events_client_id_fkey foreign key (client_id) references public.users (id);
alter table public.events drop constraint if exists events_venue_id_fkey;
alter table public.events add constraint events_venue_id_fkey foreign key (venue_id) references public.venue (id);
alter table public.events drop constraint if exists events_transportation_id_fkey;
alter table public.events add constraint events_transportation_id_fkey foreign key (transportation_id) references public.transportation (id);

-- Cada evento recibe los datos de su cotización.
update public.events e
   set client_id = q.client_id,
       event_type = left(q.event_type, 100),
       venue_id = q.venue_id,
       transportation_id = q.transportation_id,
       date = q.date,
       hour = q.hour,
       address = left(q.address, 255),
       venue_nombre_manual = q.venue_nombre_manual,
       venue_direccion_manual = q.venue_direccion_manual
  from public.quote q
 where q.id = e.quote_id;

-- Funciones originales (20260930140400_updated_at_triggers.sql)
create OR REPLACE FUNCTION public.max_date_validation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    max_date_separation inTEGER;
    max_date_allowed DATE;

BEGIN
    SELECT value::INTEGER INTO max_date_separation
    FROM public.config
    WHERE key = 'fecha_maxima_separacion_evento';
    max_date_allowed := CURRENT_DATE + max_date_separation; 
    IF NEW.date > max_date_allowed THEN
        RAISE EXCEPTION 'La fecha del evento no puede ser mayor a % días a partir de hoy. (Maximo debe de ser el %)', max_date_separation, max_date_allowed;
    END IF;
    RETURN NEW;
end; 
$$ ;

create or replace function public.event_quote_verification()
RETURNS void
LANGUAGE plpgsql
AS $$
declare
    max_date_separation INTEGER;
BEGIN
    select value::INTEGER INTO max_date_separation
    from public.config
    where key = 'fecha_maxima_separacion_evento';

    DELETE FROM public.events 
    WHERE CURRENT_DATE - date > max_date_separation
    AND (confirmed = false OR total_paid < (SELECT sum(total) FROM public.quote WHERE id = quote_id));

    ---completar segun las direcciones de la administradora
END;
$$;

commit;

NOTIFY pgrst, 'reload schema';
