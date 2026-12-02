-- 0013 — Protege las asignaciones de personal (historia de usuario 2, consolidación de la base).
--
-- Corrige cuatro cosas que impedían conservar o instalar el módulo de personal:
--   1) event_staff.convocatoria_id pasa de ON DELETE CASCADE a ON DELETE RESTRICT. Antes, borrar una
--      convocatoria borraba también las asignaciones que dependían de ella (confirmaciones y sus
--      etapas). Ahora la base no deja borrar una convocatoria que tenga personal: una convocatoria
--      se cancela (estado CANCELADA), no se borra, como hacía el flujo de WhatsApp (aplazado).
--      Borrar un evento no cambia: ya estaba impedido si el evento tiene convocatorias.
--   2) profiles.correo deja de ser obligatorio. La 0008 lo hizo NOT NULL, pero el personal que se
--      asigna a los eventos tiene cuenta solo con su celular (asegurarCuenta(), en
--      apps/server/src/asignaciones/servicio.ts), y en una base nueva no se podía crear. En Supabase
--      ya era opcional: ahí no cambia nada. El correo de las cuentas del panel lo siguen exigiendo
--      Supabase Auth (para iniciar sesión) y la ruta de cuentas de acceso.
--   3) empleados.tipo_contrato admite las 3 categorías de la 0009 también en una base nueva (la 0004
--      crea la tabla con 2 y la 0009 no la vuelve a crear si ya existe). Solo se cambia si la
--      restricción es exactamente la antigua y ningún empleado tiene 'sin_contrato'; si no, se deja
--      como está y se avisa. En Supabase ya tiene las 3: ahí no cambia nada.
--   4) quote.hour (hora de la cotización, opcional): el módulo la usa como hora de inicio cuando el
--      evento no tiene la suya, pero ninguna migración la creaba (en Supabase se agregó a mano). Se
--      crea si falta; en Supabase ya existe: ahí no cambia nada.
--
-- Requiere 0008, 0009, 0010, 0011 y 0012. Todo va en un solo bloque: si algo no coincide con lo
-- esperado (falta una tabla o columna, la clave foránea no es la conocida o quote.hour tiene otro
-- tipo), se detiene con un error y no cambia nada. No crea tablas, no borra filas ni modifica datos.
-- Se puede ejecutar más de una vez.
-- Para aplicarla, pégala completa en el SQL Editor de Supabase. La base es compartida: avisa al
-- equipo antes. Orden de instalación: docs/base-de-datos/modulo-personal.md. Verificación y
-- rollback, al final del archivo.

do $$
declare
    fk record;
    claves_foraneas integer;
    restriccion record;
    restricciones_contrato integer;
    -- Definiciones tal como las devuelve pg_get_constraintdef (0004 y 0009)
    contrato_antiguo constant text :=
        'CHECK ((tipo_contrato = ANY (ARRAY[''con_contrato''::text, ''sin_contrato''::text])))';
    contrato_actual constant text :=
        'CHECK ((tipo_contrato = ANY (ARRAY[''con_contrato''::text, ''freelance_fijo''::text, ''freelance_no_fijo''::text])))';
begin
    -- ------------------------------------------------------------------------
    -- 0) Requisitos: si falta algo, se detiene antes de cambiar nada
    -- ------------------------------------------------------------------------
    if to_regclass('public.event_staff') is null or to_regclass('public.convocatorias') is null
       or to_regclass('public.profiles') is null or to_regclass('public.empleados') is null
       or to_regclass('public.quote') is null then
        raise exception '0013: faltan tablas del módulo de personal (event_staff, convocatorias, profiles, empleados o quote). Aplica antes las migraciones 0008 a 0012. No se cambió nada.';
    end if;
    if exists (select 1 from information_schema.columns
                where table_schema = 'public' and table_name = 'quote' and column_name = 'hour'
                  and data_type <> 'time without time zone') then
        raise exception '0013: quote.hour existe pero no es de tipo time. No se cambió nada.';
    end if;
    if (select count(*) from information_schema.columns
         where table_schema = 'public' and table_name = 'event_staff'
           and column_name in ('convocatoria_id', 'estado_respuesta', 'etapas')) < 3 then
        raise exception '0013: event_staff no tiene las columnas convocatoria_id, estado_respuesta y etapas. Aplica antes 0010, 0011 y 0012. No se cambió nada.';
    end if;
    if not exists (select 1 from information_schema.columns
                    where table_schema = 'public' and table_name = 'profiles' and column_name = 'correo')
       or not exists (select 1 from information_schema.columns
                       where table_schema = 'public' and table_name = 'empleados' and column_name = 'tipo_contrato') then
        raise exception '0013: faltan profiles.correo o empleados.tipo_contrato. Aplica antes 0008 y 0009. No se cambió nada.';
    end if;

    -- ------------------------------------------------------------------------
    -- 1) event_staff.convocatoria_id: ON DELETE CASCADE -> ON DELETE RESTRICT
    --    Solo se reemplaza la clave conocida (la de la 0010): una sola, con ese nombre, de
    --    convocatoria_id a convocatorias(id), simple, no diferible y sin acción ON UPDATE.
    -- ------------------------------------------------------------------------
    select count(*) into claves_foraneas
      from pg_constraint
     where conrelid = 'public.event_staff'::regclass and contype = 'f'
       and confrelid = 'public.convocatorias'::regclass;
    if claves_foraneas <> 1 then
        raise exception '0013: se esperaba una sola clave foránea de event_staff hacia convocatorias y hay %. No se cambió nada.', claves_foraneas;
    end if;

    select c.conname, c.confdeltype, c.confupdtype, c.condeferrable, c.confmatchtype,
           pg_get_constraintdef(c.oid) as definicion,
           (select array_agg(a.attname order by k.posicion)
              from unnest(c.conkey) with ordinality as k(numero, posicion)
              join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.numero) as columnas,
           (select array_agg(a.attname order by k.posicion)
              from unnest(c.confkey) with ordinality as k(numero, posicion)
              join pg_attribute a on a.attrelid = c.confrelid and a.attnum = k.numero) as referenciadas
      into fk
      from pg_constraint c
     where c.conrelid = 'public.event_staff'::regclass and c.contype = 'f'
       and c.confrelid = 'public.convocatorias'::regclass;

    if fk.conname <> 'event_staff_convocatoria_id_fkey'
       or fk.columnas <> array['convocatoria_id']::name[]
       or fk.referenciadas <> array['id']::name[]
       or fk.confupdtype <> 'a' or fk.condeferrable or fk.confmatchtype <> 's' then
        raise exception '0013: la clave foránea de event_staff hacia convocatorias no es la esperada (% %). No se cambió nada.', fk.conname, fk.definicion;
    end if;

    if fk.confdeltype = 'r' then
        raise notice '0013: event_staff_convocatoria_id_fkey ya era ON DELETE RESTRICT.';
    elsif fk.confdeltype = 'c' then
        -- Una sola sentencia: la clave nunca queda ausente. Las filas existentes ya cumplen la
        -- referencia (la clave anterior la exigía), así que la validación no rechaza ninguna.
        alter table public.event_staff
            drop constraint event_staff_convocatoria_id_fkey,
            add constraint event_staff_convocatoria_id_fkey
                foreign key (convocatoria_id) references public.convocatorias (id) on delete restrict;
    else
        raise exception '0013: event_staff_convocatoria_id_fkey tiene una acción ON DELETE inesperada (%). No se cambió nada.', fk.definicion;
    end if;

    comment on constraint event_staff_convocatoria_id_fkey on public.event_staff is
        'ON DELETE RESTRICT: una convocatoria con personal no se borra (se cancela), para conservar las asignaciones y sus etapas.';

    -- ------------------------------------------------------------------------
    -- 2) profiles.correo opcional (el personal de eventos tiene cuenta solo con celular)
    -- ------------------------------------------------------------------------
    if exists (select 1 from information_schema.columns
                where table_schema = 'public' and table_name = 'profiles'
                  and column_name = 'correo' and is_nullable = 'NO') then
        alter table public.profiles alter column correo drop not null;
    end if;

    -- ------------------------------------------------------------------------
    -- 3) empleados.tipo_contrato con las 3 categorías de la 0009
    -- ------------------------------------------------------------------------
    select count(*) into restricciones_contrato
      from pg_constraint
     where conrelid = 'public.empleados'::regclass and contype = 'c'
       and pg_get_constraintdef(oid) like '%tipo_contrato%';

    if restricciones_contrato <> 1 then
        raise warning '0013: se esperaba una restricción sobre empleados.tipo_contrato y hay %; no se cambió.', restricciones_contrato;
    else
        select conname, pg_get_constraintdef(oid) as definicion into restriccion
          from pg_constraint
         where conrelid = 'public.empleados'::regclass and contype = 'c'
           and pg_get_constraintdef(oid) like '%tipo_contrato%';

        if restriccion.definicion = contrato_actual then
            null; -- ya tiene las 3 categorías (como en Supabase)
        elsif restriccion.definicion <> contrato_antiguo then
            raise warning '0013: la restricción de empleados.tipo_contrato no es ninguna de las conocidas (%); no se cambió.', restriccion.definicion;
        elsif exists (select 1 from public.empleados where tipo_contrato = 'sin_contrato') then
            raise warning '0013: empleados.tipo_contrato sigue con las categorías antiguas porque hay empleados con sin_contrato. Decide si pasan a freelance_fijo o freelance_no_fijo y vuelve a ejecutar esta migración.';
        else
            execute format(
                'alter table public.empleados drop constraint %I, add constraint empleados_tipo_contrato_check check (tipo_contrato in (%L, %L, %L))',
                restriccion.conname, 'con_contrato', 'freelance_fijo', 'freelance_no_fijo'
            );
        end if;
    end if;

    -- ------------------------------------------------------------------------
    -- 4) quote.hour: hora de la cotización (opcional), la que usa el módulo si el evento no tiene hora
    -- ------------------------------------------------------------------------
    alter table public.quote add column if not exists hour time;
end $$;

-- ============================================================================
-- VERIFICACIÓN (solo lectura), después de aplicarla:
--
-- 1) La clave es RESTRICT (1 fila: ... ON DELETE RESTRICT):
--      select pg_get_constraintdef(oid) from pg_constraint
--       where conrelid = 'public.event_staff'::regclass and conname = 'event_staff_convocatoria_id_fkey';
--
-- 2) El correo es opcional (1 fila: YES):
--      select is_nullable from information_schema.columns
--       where table_schema = 'public' and table_name = 'profiles' and column_name = 'correo';
--
-- 3) empleados admite las 3 categorías (1 fila con con_contrato, freelance_fijo y freelance_no_fijo):
--      select pg_get_constraintdef(oid) from pg_constraint
--       where conrelid = 'public.empleados'::regclass and contype = 'c';
--
-- 4) quote.hour existe y es opcional (1 fila: time without time zone, YES):
--      select data_type, is_nullable from information_schema.columns
--       where table_schema = 'public' and table_name = 'quote' and column_name = 'hour';
--
-- 5) No se perdió ninguna asignación (las mismas filas que antes de aplicarla):
--      select count(*) as filas, count(convocatoria_id) as de_convocatoria, count(etapas) as con_etapa
--        from public.event_staff;
-- ============================================================================

-- ============================================================================
-- ROLLBACK. Solo si de verdad quieres revertirla:
--
-- Vuelve a permitir que borrar una convocatoria borre sus asignaciones:
-- alter table public.event_staff
--     drop constraint event_staff_convocatoria_id_fkey,
--     add constraint event_staff_convocatoria_id_fkey
--         foreign key (convocatoria_id) references public.convocatorias (id) on delete cascade;
--
-- Volver a exigir el correo falla mientras haya perfiles sin correo (el personal de eventos no lo
-- tiene), y entonces no se podría asignar a nadie nuevo:
-- alter table public.profiles alter column correo set not null;
--
-- La restricción de empleados no se revierte: la antigua rechazaría a los empleados freelance.
-- quote.hour tampoco: en Supabase ya existía y guarda la hora de las cotizaciones.
-- ============================================================================
