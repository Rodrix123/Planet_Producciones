-- Horario de cada actividad del evento - Planet Producciones
--
-- Tarea: rediseño de Eventos > Asignar personal > Horarios.
-- Como administradora quiero asignar un horario propio a cada actividad del evento (Carga,
-- Organización y Desmonte).
--
-- Antes: el evento guardaba UN solo horario para las tres actividades (events.hour como inicio y
-- events.hora_fin como fin, sin fecha). Los horarios distintos por actividad solo quedaban como
-- borrador en el navegador de quien los escribía (apps/web/src/shared/borradorHorario.ts).
--
-- Ahora: cada actividad tiene su par inicio / fin, como momento completo (timestamptz). Al llevar
-- la fecha, una actividad que termina después de la medianoche no necesita la regla "fin menor que
-- inicio = día siguiente": simplemente su fin es posterior a su inicio.
--
--   carga_inicio        carga_fin
--   organizacion_inicio organizacion_fin
--   desmonte_inicio     desmonte_fin
--
-- Cada actividad se guarda completa (inicio y fin) o vacía (sin asignar); nunca a medias, y el fin
-- siempre es posterior al inicio. events.hour y events.hora_fin NO se tocan: el servidor sigue
-- usándolos hasta que se adapte (apps/server/src/asignaciones/).
--
-- Solo agrega columnas y restricciones nuevas a events: no modifica ni borra ninguna existente, y las
-- políticas RLS de events ya cubren las columnas nuevas. No inserta ni cambia datos.
--
-- Es idempotente: se puede ejecutar más de una vez.
-- Versión: antes se llamaba 20261130120000, igual que 20261130120000_rls_en_config.sql. Cambió el
-- 2026-12-02 para que no se repita. Es la misma migración y ya está aplicada en Supabase: no hace
-- falta volver a ejecutarla (si se ejecuta, no cambia nada).
-- Para volver atrás: respaldos/20261130110000_horarios_por_actividad_en_eventos.revertir.sql

ALTER TABLE public.events
    ADD COLUMN IF NOT EXISTS carga_inicio        TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS carga_fin           TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS organizacion_inicio TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS organizacion_fin    TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS desmonte_inicio     TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS desmonte_fin        TIMESTAMPTZ;

-- Completa o vacía (par) y el fin después del inicio (orden): dos restricciones por actividad, con
-- los nombres que tiene Supabase. (Un CHECK con NULL se cumple: por eso el par se exige aparte, con
-- la igualdad de los dos IS NULL.)
-- Hasta el 2026-12-02 este archivo creaba una sola restricción por actividad (events_*_horario_chk),
-- equivalente a estas dos, pero en Supabase se aplicó la versión de dos. Si una base tiene las
-- antiguas, se quitan.
ALTER TABLE public.events DROP CONSTRAINT IF EXISTS events_carga_horario_chk;
ALTER TABLE public.events DROP CONSTRAINT IF EXISTS events_carga_par_chk;
ALTER TABLE public.events ADD CONSTRAINT events_carga_par_chk
    CHECK ((carga_inicio IS NULL) = (carga_fin IS NULL));
ALTER TABLE public.events DROP CONSTRAINT IF EXISTS events_carga_orden_chk;
ALTER TABLE public.events ADD CONSTRAINT events_carga_orden_chk
    CHECK (carga_inicio IS NULL OR carga_fin IS NULL OR carga_fin > carga_inicio);

ALTER TABLE public.events DROP CONSTRAINT IF EXISTS events_organizacion_horario_chk;
ALTER TABLE public.events DROP CONSTRAINT IF EXISTS events_organizacion_par_chk;
ALTER TABLE public.events ADD CONSTRAINT events_organizacion_par_chk
    CHECK ((organizacion_inicio IS NULL) = (organizacion_fin IS NULL));
ALTER TABLE public.events DROP CONSTRAINT IF EXISTS events_organizacion_orden_chk;
ALTER TABLE public.events ADD CONSTRAINT events_organizacion_orden_chk
    CHECK (organizacion_inicio IS NULL OR organizacion_fin IS NULL OR organizacion_fin > organizacion_inicio);

ALTER TABLE public.events DROP CONSTRAINT IF EXISTS events_desmonte_horario_chk;
ALTER TABLE public.events DROP CONSTRAINT IF EXISTS events_desmonte_par_chk;
ALTER TABLE public.events ADD CONSTRAINT events_desmonte_par_chk
    CHECK ((desmonte_inicio IS NULL) = (desmonte_fin IS NULL));
ALTER TABLE public.events DROP CONSTRAINT IF EXISTS events_desmonte_orden_chk;
ALTER TABLE public.events ADD CONSTRAINT events_desmonte_orden_chk
    CHECK (desmonte_inicio IS NULL OR desmonte_fin IS NULL OR desmonte_fin > desmonte_inicio);

COMMENT ON COLUMN public.events.carga_inicio        IS 'Inicio de la actividad Carga (momento completo). Nulo = sin asignar.';
COMMENT ON COLUMN public.events.carga_fin           IS 'Fin de la actividad Carga; siempre posterior a su inicio.';
COMMENT ON COLUMN public.events.organizacion_inicio IS 'Inicio de la actividad Organización (momento completo). Nulo = sin asignar.';
COMMENT ON COLUMN public.events.organizacion_fin    IS 'Fin de la actividad Organización; siempre posterior a su inicio.';
COMMENT ON COLUMN public.events.desmonte_inicio     IS 'Inicio de la actividad Desmonte (momento completo). Nulo = sin asignar.';
COMMENT ON COLUMN public.events.desmonte_fin        IS 'Fin de la actividad Desmonte; siempre posterior a su inicio.';

-- ---------------------------------------------------------------------------------------------
-- OPCIONAL (no se ejecuta): copiar el horario que ya tiene cada evento a sus tres actividades.
-- Cambia datos de todos los eventos con hora de fin (y su updated_at, por el trigger), por eso
-- queda comentado: descoméntalo solo si quieres partir del horario actual. Hora de Colombia.
-- Usa la misma hora de inicio que el servidor (events.hour, o la de la cotización si es 00:00).
--
-- WITH base AS (
--     SELECT e.id,
--            coalesce(e.date, q.date) + coalesce(nullif(e.hour, time '00:00'), q.hour) AS ini_local,
--            e.hora_fin
--     FROM public.events e
--     LEFT JOIN public.quote q ON q.id = e.quote_id
--     WHERE e.hora_fin IS NOT NULL
--       AND e.carga_inicio IS NULL AND e.organizacion_inicio IS NULL AND e.desmonte_inicio IS NULL
-- ), horario AS (
--     SELECT id,
--            ini_local AT TIME ZONE 'America/Bogota' AS ini,
--            ((ini_local::date + hora_fin)
--              + CASE WHEN hora_fin <= ini_local::time THEN interval '1 day' ELSE interval '0' END)
--            AT TIME ZONE 'America/Bogota' AS fin
--     FROM base
--     WHERE ini_local IS NOT NULL
-- )
-- UPDATE public.events e
-- SET carga_inicio = h.ini,        carga_fin = h.fin,
--     organizacion_inicio = h.ini, organizacion_fin = h.fin,
--     desmonte_inicio = h.ini,     desmonte_fin = h.fin
-- FROM horario h
-- WHERE h.id = e.id AND h.fin > h.ini;
