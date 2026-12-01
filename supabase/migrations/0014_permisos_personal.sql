-- 0014 — Permisos mínimos de las tablas del módulo de personal (historia de usuario 2, consolidación).
--
-- Quién usa estas tablas: solo el servidor (apps/server), que entra con el rol postgres o con
-- service_role, los dos exentos de RLS. Ninguna pantalla las lee con la sesión del usuario, y la API
-- solo deja asignar personal a la administradora (requireRole('administrador') en
-- apps/server/src/asignaciones/rutas.ts). Pero por la API pública de Supabase la base permitía más:
--   * event_staff_staff_insert dejaba a CUALQUIER cuenta con perfil (secretaria, jefe de logística,
--     trabajador) insertar asignaciones de cualquier persona en cualquier evento, sin las reglas de
--     la app (choques de horario, días no disponibles, cierre de la asignación, etapas);
--   * event_staff_staff_select le dejaba leer todas las asignaciones de todos los eventos;
--   * anon conservaba todos los privilegios sobre event_staff (RLS lo frenaba, salvo TRUNCATE, que
--     RLS no cubre) y authenticated tenía TRUNCATE, REFERENCES y TRIGGER en las tres tablas.
--
-- Esta migración, solo sobre event_staff, convocatorias y mensajes_whatsapp_entrantes:
--   1) quita las políticas event_staff_staff_insert y event_staff_staff_select (quedan
--      event_staff_admin_all y event_staff_dev_all);
--   2) quita a anon todos los privilegios sobre las tres tablas;
--   3) quita a authenticated TRUNCATE, REFERENCES y TRIGGER sobre las tres (conserva SELECT, INSERT,
--      UPDATE y DELETE, que siguen filtradas por RLS: solo administrador y desarrollador).
-- No cambia public.is_staff() ni las políticas o permisos de otras tablas, y no toca datos. Se puede
-- ejecutar más de una vez. Si alguna de las tablas no existe o no tiene RLS activo, se detiene sin
-- cambiar nada (quitar políticas a una tabla sin RLS no la protegería). Requiere la 0010.
--
-- Ojo: 20260926140400_rls_policies.sql vuelve a crear las dos políticas si se ejecuta otra vez;
-- en ese caso hay que volver a aplicar esta. Para aplicarla, pégala completa en el SQL Editor de
-- Supabase. La base es compartida: avisa al equipo antes. Verificación y rollback, al final.

do $$
declare
    tabla text;
begin
    foreach tabla in array array['event_staff', 'convocatorias', 'mensajes_whatsapp_entrantes']
    loop
        if to_regclass('public.' || tabla) is null then
            raise exception '0014: falta la tabla public.%. Aplica antes la 0010. No se cambió nada.', tabla;
        end if;
        if not (select relrowsecurity from pg_class where oid = to_regclass('public.' || tabla)) then
            raise exception '0014: public.% no tiene RLS activo. No se cambió nada.', tabla;
        end if;
    end loop;

    drop policy if exists event_staff_staff_insert on public.event_staff;
    drop policy if exists event_staff_staff_select on public.event_staff;

    if exists (select 1 from pg_roles where rolname = 'anon') then
        revoke all on table public.event_staff, public.convocatorias, public.mensajes_whatsapp_entrantes
            from anon;
    end if;
    if exists (select 1 from pg_roles where rolname = 'authenticated') then
        revoke truncate, references, trigger
            on table public.event_staff, public.convocatorias, public.mensajes_whatsapp_entrantes
            from authenticated;
    end if;
end $$;

-- ============================================================================
-- VERIFICACIÓN (solo lectura), después de aplicarla:
--
-- 1) Políticas de event_staff (2 filas: event_staff_admin_all y event_staff_dev_all):
--      select policyname from pg_policies
--       where schemaname = 'public' and tablename = 'event_staff' order by 1;
--
-- 2) Privilegios de la API sobre las tres tablas (anon: ninguna fila; authenticated: solo
--    DELETE, INSERT, SELECT y UPDATE en cada tabla):
--      select table_name, grantee, string_agg(privilege_type, ', ' order by privilege_type) as privilegios
--        from information_schema.role_table_grants
--       where table_schema = 'public' and grantee in ('anon', 'authenticated')
--         and table_name in ('event_staff', 'convocatorias', 'mensajes_whatsapp_entrantes')
--       group by 1, 2 order by 1, 2;
-- ============================================================================

-- ============================================================================
-- ROLLBACK. Solo si de verdad quieres revertirla (vuelve a abrir lo descrito arriba):
--
-- create policy "event_staff_staff_select" on public.event_staff
--     for select to authenticated using (public.is_staff());
-- create policy "event_staff_staff_insert" on public.event_staff
--     for insert to authenticated with check (public.is_staff());
-- grant all on table public.event_staff to anon;
-- grant truncate, references, trigger
--     on table public.event_staff, public.convocatorias, public.mensajes_whatsapp_entrantes
--     to authenticated;
-- ============================================================================
