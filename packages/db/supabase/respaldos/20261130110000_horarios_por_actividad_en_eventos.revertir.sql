-- Revierte 20261130110000_horarios_por_actividad_en_eventos.sql
--
-- Quita las restricciones y las columnas de horario por actividad de public.events. OJO: borra los
-- horarios que se hayan guardado en ellas (events.hour y events.hora_fin no se tocan).

ALTER TABLE public.events DROP CONSTRAINT IF EXISTS events_carga_horario_chk;
ALTER TABLE public.events DROP CONSTRAINT IF EXISTS events_organizacion_horario_chk;
ALTER TABLE public.events DROP CONSTRAINT IF EXISTS events_desmonte_horario_chk;

ALTER TABLE public.events
    DROP COLUMN IF EXISTS carga_inicio,
    DROP COLUMN IF EXISTS carga_fin,
    DROP COLUMN IF EXISTS organizacion_inicio,
    DROP COLUMN IF EXISTS organizacion_fin,
    DROP COLUMN IF EXISTS desmonte_inicio,
    DROP COLUMN IF EXISTS desmonte_fin;
