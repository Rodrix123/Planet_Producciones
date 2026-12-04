-- Fase 2 de la reorganización de la base: la logística del evento vive solo en quote - Planet Producciones
--
-- Tarea: «Organización y reducción de redundancias de la base de datos», Fase 2, hallazgo H2
-- (docs/base-de-datos/diagnostico-reorganizacion-2026-12-01.md). Decisiones del 2026-12-03.
--
-- Problema (H2): events repetía 9 columnas de quote (cliente, tipo, sede, transporte, fecha, hora,
-- dirección y lugar escrito a mano) y cada pantalla las combinaba con su propia regla. Al editar un
-- evento se escribía en events y la copia de quote quedaba vieja: guardar dos veces una sede escrita
-- a mano y sin ciudad volvía a descontar el transporte, y cada pantalla mostraba un lugar distinto.
-- Desde esta fase la fecha, la hora y el lugar del evento son los de su cotización. events conserva
-- lo que es propio del evento: confirmación, pagos, contrato, hora_fin y horarios por actividad.
--
--   1) Copia a quote lo que el evento tenía distinto. Si los dos tienen valor, gana el del evento,
--      que es el que mostraban las pantallas (decisión D5). La hora 00:00 que escribía «finalizar
--      cotización» cuando nadie había dado la hora no se copia: era relleno. El lugar se copia como un
--      bloque (sede, lugar escrito a mano y su dirección), porque una dirección pertenece a su lugar.
--   2) La regla de fecha máxima (trigger max_date_validation) y la tarea diaria day_verification
--      (event_quote_verification) pasan a leer la fecha de la cotización, con la misma regla de
--      antes: mismos días (config.fecha_maxima_separacion_evento) y mismas condiciones (decisión D4).
--   3) Elimina de events las 9 columnas. Sus claves foráneas se van con ellas. Desaparecen las copias
--      de la dirección del evento, que no estaban cifradas.
--
-- Todo va en un solo bloque. Antes de cambiar nada comprueba que quote tenga las 9 columnas y, si
-- events tiene datos en ellas, que se haya confirmado el archivo de events y quote en CSV. Si algo no
-- se cumple, se detiene con un error y no cambia nada. Se puede ejecutar más de una vez: si las
-- columnas ya no existen, solo vuelve a escribir las dos funciones.
--
-- El código que lee estas columnas de events deja de funcionar al aplicarla: la versión del servidor
-- que lee solo quote tiene que estar publicada antes (o justo después) de aplicarla.
--
-- Cómo aplicarla en Supabase (con autorización y avisando al equipo, porque la base es compartida):
--   1. Ejecuta la vista previa (consultas/20261203120000_logistica_solo_en_quote.vista_previa.sql) y
--      revisa cuántos datos copiaría.
--   2. Exporta a CSV las tablas events y quote (Table Editor > la tabla > Export to CSV) y guarda los
--      archivos fuera del repositorio. El de quote conserva los valores que la copia reemplaza (punto
--      1 de arriba); el de events, las horas 00:00 de relleno, que no se copian. Guarda también el
--      texto actual de las dos funciones que se reescriben (2 filas):
--        select proname, pg_get_functiondef(oid) from pg_proc
--         where pronamespace = 'public'::regnamespace
--           and proname in ('max_date_validation', 'event_quote_verification');
--   3. Quita los dos guiones de la línea «select set_config(...)» de abajo: confirma esos archivos.
--   4. Pega el archivo completo en el SQL Editor y ejecútalo.
--   5. Ejecuta las consultas de verificación del final.
-- Para volver atrás: respaldos/20261203120000_logistica_solo_en_quote.revertir.sql (recrea las columnas
-- y las llena desde quote); los valores que la copia reemplazó en quote, desde el CSV de quote.

-- select set_config('planet.eventos_archivados', 'si', false);

do $$
declare
    columnas constant text[] := array['client_id', 'event_type', 'venue_id', 'transportation_id', 'date', 'hour',
                                      'address', 'venue_nombre_manual', 'venue_direccion_manual'];
    en_quote int;
    en_events int;
    con_datos bigint;
begin
    -- ------------------------------------------------------------------------
    -- 0) Comprobaciones: si algo no se cumple, se detiene antes de cambiar nada
    -- ------------------------------------------------------------------------
    if to_regclass('public.events') is null or to_regclass('public.quote') is null or to_regclass('public.config') is null then
        raise exception 'Fase 2: faltan tablas (events, quote o config). Aplica antes las migraciones anteriores. No se cambió nada.';
    end if;

    select count(*) into en_quote from information_schema.columns
     where table_schema = 'public' and table_name = 'quote' and column_name = any(columnas);
    if en_quote <> 9 then
        raise exception 'Fase 2: a quote le faltan columnas de logística (tiene % de 9; hour y address las agregan la 0013 y la reconciliación). No se cambió nada.', en_quote;
    end if;

    select count(*) into en_events from information_schema.columns
     where table_schema = 'public' and table_name = 'events' and column_name = any(columnas);
    if en_events not in (0, 9) then
        raise exception 'Fase 2: events tiene % de las 9 columnas de logística y se esperaban todas o ninguna. Revísala antes de seguir. No se cambió nada.', en_events;
    end if;

    if en_events = 9 then
        select count(*) into con_datos from public.events
         where num_nonnulls(client_id, event_type, venue_id, transportation_id, date, hour,
                            address, venue_nombre_manual, venue_direccion_manual) > 0;
        if con_datos > 0 and coalesce(current_setting('planet.eventos_archivados', true), '') <> 'si' then
            raise exception 'Fase 2: % eventos tienen fecha, hora o lugar propios. Exporta events y quote a CSV y confirma el archivo (línea set_config del inicio). No se cambió nada.', con_datos;
        end if;

        -- --------------------------------------------------------------------
        -- 1) Copiar a quote lo que el evento tiene distinto (gana el evento, D5)
        -- --------------------------------------------------------------------
        update public.quote q set date = e.date
          from public.events e
         where e.quote_id = q.id and e.date is not null and q.date is distinct from e.date;

        -- La hora 00:00 era el relleno de «finalizar cotización»: no se copia.
        update public.quote q set hour = e.hour
          from public.events e
         where e.quote_id = q.id and e.hour is not null and e.hour <> time '00:00'
           and q.hour is distinct from e.hour;

        update public.quote q set event_type = e.event_type
          from public.events e
         where e.quote_id = q.id and nullif(btrim(e.event_type), '') is not null
           and q.event_type is distinct from e.event_type;

        update public.quote q set client_id = e.client_id
          from public.events e
         where e.quote_id = q.id and e.client_id is not null and q.client_id is distinct from e.client_id;

        update public.quote q set transportation_id = e.transportation_id
          from public.events e
         where e.quote_id = q.id and e.transportation_id is not null
           and q.transportation_id is distinct from e.transportation_id;

        -- El lugar, como bloque: si el evento tiene sede o lugar escrito a mano, pasa con su dirección.
        update public.quote q
           set venue_id = e.venue_id,
               venue_nombre_manual = e.venue_nombre_manual,
               venue_direccion_manual = e.venue_direccion_manual
          from public.events e
         where e.quote_id = q.id
           and (e.venue_id is not null or nullif(btrim(e.venue_nombre_manual), '') is not null)
           and (q.venue_id, q.venue_nombre_manual, q.venue_direccion_manual)
               is distinct from (e.venue_id, e.venue_nombre_manual, e.venue_direccion_manual);

        update public.quote q set address = e.address
          from public.events e
         where e.quote_id = q.id and nullif(btrim(e.address), '') is not null
           and q.address is distinct from e.address;
    end if;

    -- ------------------------------------------------------------------------
    -- 2) La regla de fecha máxima y la tarea diaria leen la fecha de la
    --    cotización, con la misma regla de antes (D4)
    -- ------------------------------------------------------------------------
    create or replace function public.max_date_validation()
    returns trigger
    language plpgsql
    as $fn$
    declare
        max_date_separation integer;
        max_date_allowed date;
        event_date date;
    begin
        select value::integer into max_date_separation
        from public.config
        where key = 'fecha_maxima_separacion_evento';
        max_date_allowed := current_date + max_date_separation;
        -- Desde la Fase 2 (20261203120000) la fecha del evento es la de su cotización.
        select q.date into event_date
        from public.quote q
        where q.id = NEW.quote_id;
        if event_date > max_date_allowed then
            raise exception 'La fecha del evento no puede ser mayor a % días a partir de hoy. (Maximo debe de ser el %)', max_date_separation, max_date_allowed;
        end if;
        return NEW;
    end;
    $fn$;

    create or replace function public.event_quote_verification()
    returns void
    language plpgsql
    as $fn$
    declare
        max_date_separation integer;
    begin
        select value::integer into max_date_separation
        from public.config
        where key = 'fecha_maxima_separacion_evento';

        -- Desde la Fase 2 (20261203120000) la fecha del evento es la de su cotización. Misma regla
        -- de antes (decisión D4): eventos pasados sin confirmar o sin pagar completos.
        delete from public.events e
        using public.quote q
        where q.id = e.quote_id
          and current_date - q.date > max_date_separation
          and (e.confirmed = false or e.total_paid < q.total);

        ---completar segun las direcciones de la administradora
    end;
    $fn$;

    -- ------------------------------------------------------------------------
    -- 3) Eliminar las 9 columnas de events. Sin CASCADE: si algo inesperado
    --    depende de ellas, se detiene y no cambia nada.
    -- ------------------------------------------------------------------------
    if en_events = 9 then
        alter table public.events
            drop column client_id,
            drop column event_type,
            drop column venue_id,
            drop column transportation_id,
            drop column date,
            drop column hour,
            drop column address,
            drop column venue_nombre_manual,
            drop column venue_direccion_manual;
    end if;
end $$;

NOTIFY pgrst, 'reload schema';

-- ---------------------------------------------------------------------------------------------
-- VERIFICACIÓN (solo lectura). Ejecutar después de aplicarla:
--
-- 1) events ya no tiene las 9 columnas (0 filas):
--      select column_name from information_schema.columns
--       where table_schema = 'public' and table_name = 'events'
--         and column_name in ('client_id', 'event_type', 'venue_id', 'transportation_id', 'date', 'hour',
--                             'address', 'venue_nombre_manual', 'venue_direccion_manual');
-- 2) Las dos funciones leen la fecha de la cotización (2 filas, las dos con «si»):
--      select proname, case when prosrc like '%q.date%' then 'si' else 'no' end as lee_quote
--        from pg_proc where proname in ('max_date_validation', 'event_quote_verification');
-- 3) La tarea diaria sigue programada igual (1 fila):
--      select jobname, schedule, command from cron.job where command ilike '%event_quote_verification%';
-- 4) Ningún evento perdió su fecha (debe dar lo mismo que eventos_sin_fecha en la vista previa):
--      select count(*) from public.events e join public.quote q on q.id = e.quote_id where q.date is null;
-- ---------------------------------------------------------------------------------------------
