-- Fase 1 de la reorganización de la base: limpieza sin cambio de comportamiento - Planet Producciones
--
-- Tarea: «Organización y reducción de redundancias de la base de datos», Fase 1
-- (docs/base-de-datos/diagnostico-reorganizacion-2026-12-01.md). Decisiones del 2026-12-02.
--
--   1) Elimina 10 tablas que ningún código usa y la vista events_dispatch (H5, decisión D3):
--      despachos (dispatch, dispatch_audit, dispatch_items, dispatch_stock_items), vehículos
--      (vehicles), paquetes (package, package_items), indisponibilidad de inventario
--      (unavailability_inventory) y las piezas de los servicios (components e inventory_components,
--      una copia menos precisa de inventory_variants.detailed_description). Sus 43 políticas y sus
--      triggers se van con ellas. Si más adelante se diseña el manejo de vehículos, su definición
--      anterior sigue en 20260925150600_esquema.sql.
--   2) Agrega las restricciones que el código da por hechas (H8): en "PriceVariants", un solo precio
--      por variante y cantidad, precio no negativo y cantidad desde 1; en unavailability_users, un
--      solo registro por persona y día; en role, nombres sin repetir.
--   3) Retira profiles.key, profiles.bank_account y profiles."CC" (decisión D8): vacías, sin uso y
--      pensadas para datos sensibles sin cifrar. Los datos bancarios del personal viven, cifrados,
--      en la nómina (empleados).
--
-- No toca la tarea day_verification ni transactions (decisión D4: se mantienen como están), ni el
-- trigger set_updated_at de quote_items (H10): hoy ese trigger hace fallar la edición de una línea
-- y así evita que update_total_quote, que en una edición suma sin restar, corrompa el total. Los dos
-- se corrigen juntos en la Fase 3.
--
-- Todo va en un solo bloque. Antes de cambiar nada comprueba que las 8 tablas sin datos estén
-- vacías, que las tres columnas de profiles estén vacías, que no haya filas repetidas que impidan
-- las restricciones nuevas y, si components o inventory_components tienen filas, que se haya
-- confirmado su archivo en CSV. Si algo no se cumple, se detiene con un error y no cambia nada.
-- Se puede ejecutar más de una vez.
--
-- Cómo aplicarla en Supabase (con autorización y avisando al equipo, porque la base es compartida):
--   1. Exporta a CSV components e inventory_components (Table Editor > la tabla > Export to CSV) y
--      guarda los archivos fuera del repositorio.
--   2. Quita los dos guiones de la línea «select set_config(...)» de abajo: confirma ese archivo.
--   3. Pega el archivo completo en el SQL Editor y ejecútalo.
--   4. Ejecuta las consultas de verificación del final.
-- Para volver atrás: respaldos/20261202130000_limpieza_fase1.revertir.sql, y los datos de components e
-- inventory_components desde los CSV.

-- select set_config('planet.componentes_archivados', 'si', false);

do $$
declare
    tabla text;
    filas bigint;
    vacias constant text[] := array['dispatch_stock_items', 'dispatch_items', 'dispatch_audit', 'dispatch',
                                    'package_items', 'package', 'vehicles', 'unavailability_inventory'];
    con_datos constant text[] := array['inventory_components', 'components'];
    columna text;
begin
    -- ------------------------------------------------------------------------
    -- 0) Comprobaciones: si algo no se cumple, se detiene antes de cambiar nada
    -- ------------------------------------------------------------------------
    if to_regclass('public."PriceVariants"') is null or to_regclass('public.unavailability_users') is null
       or to_regclass('public.role') is null or to_regclass('public.profiles') is null then
        raise exception 'Fase 1: faltan tablas ("PriceVariants", unavailability_users, role o profiles). Aplica antes las migraciones anteriores. No se cambió nada.';
    end if;

    foreach tabla in array vacias loop
        if to_regclass('public.' || tabla) is not null then
            execute format('select count(*) from public.%I', tabla) into filas;
            if filas > 0 then
                raise exception 'Fase 1: public.% tiene % filas y se esperaba vacía. Revísala antes de eliminarla. No se cambió nada.', tabla, filas;
            end if;
        end if;
    end loop;

    foreach tabla in array con_datos loop
        if to_regclass('public.' || tabla) is not null then
            execute format('select count(*) from public.%I', tabla) into filas;
            if filas > 0 and coalesce(current_setting('planet.componentes_archivados', true), '') <> 'si' then
                raise exception 'Fase 1: public.% tiene % filas. Expórtala a CSV y confirma el archivo (línea set_config del inicio). No se cambió nada.', tabla, filas;
            end if;
        end if;
    end loop;

    foreach columna in array array['key', 'bank_account', 'CC'] loop
        if exists (select 1 from information_schema.columns
                    where table_schema = 'public' and table_name = 'profiles' and column_name = columna) then
            execute format('select count(%I) from public.profiles', columna) into filas;
            if filas > 0 then
                raise exception 'Fase 1: profiles.% tiene % valores y se esperaba vacía. No se cambió nada.', columna, filas;
            end if;
        end if;
    end loop;

    if exists (select 1 from public."PriceVariants" group by id_variant, quantity having count(*) > 1) then
        raise exception 'Fase 1: "PriceVariants" tiene precios repetidos para una misma variante y cantidad. No se cambió nada.';
    end if;
    if exists (select 1 from public."PriceVariants" where price < 0 or quantity < 1) then
        raise exception 'Fase 1: "PriceVariants" tiene precios negativos o cantidades menores que 1. No se cambió nada.';
    end if;
    if exists (select 1 from public.unavailability_users group by id_user, date having count(*) > 1) then
        raise exception 'Fase 1: unavailability_users tiene días no disponibles repetidos. No se cambió nada.';
    end if;
    if exists (select 1 from public.role group by name having count(*) > 1) then
        raise exception 'Fase 1: role tiene nombres repetidos. No se cambió nada.';
    end if;

    -- ------------------------------------------------------------------------
    -- 1) Tablas sin uso y la vista (D3). Sin CASCADE: si algo inesperado
    --    depende de ellas, se detiene y no cambia nada.
    -- ------------------------------------------------------------------------
    drop view if exists public.events_dispatch;
    drop table if exists public.dispatch_stock_items;
    drop table if exists public.dispatch_items;
    drop table if exists public.dispatch_audit;
    drop table if exists public.dispatch;
    drop table if exists public.package_items;
    drop table if exists public.package;
    drop table if exists public.vehicles;
    drop table if exists public.unavailability_inventory;
    drop table if exists public.inventory_components;
    drop table if exists public.components;

    -- ------------------------------------------------------------------------
    -- 2) Restricciones que el código da por hechas (H8)
    -- ------------------------------------------------------------------------
    if not exists (select 1 from pg_constraint where conname = 'PriceVariants_id_variant_quantity_key') then
        alter table public."PriceVariants"
            add constraint "PriceVariants_id_variant_quantity_key" unique (id_variant, quantity);
    end if;
    if not exists (select 1 from pg_constraint where conname = 'PriceVariants_price_quantity_check') then
        alter table public."PriceVariants"
            add constraint "PriceVariants_price_quantity_check" check (price >= 0 and quantity >= 1);
    end if;
    if not exists (select 1 from pg_constraint where conname = 'unavailability_users_id_user_date_key') then
        alter table public.unavailability_users
            add constraint unavailability_users_id_user_date_key unique (id_user, date);
    end if;
    if not exists (select 1 from pg_constraint where conname = 'role_name_key') then
        alter table public.role add constraint role_name_key unique (name);
    end if;

    -- ------------------------------------------------------------------------
    -- 3) Columnas vacías y sensibles de profiles (D8)
    -- ------------------------------------------------------------------------
    alter table public.profiles
        drop column if exists key,
        drop column if exists bank_account,
        drop column if exists "CC";
end $$;

NOTIFY pgrst, 'reload schema';

-- ---------------------------------------------------------------------------------------------
-- VERIFICACIÓN (solo lectura). Ejecutar después de aplicarla:
--
-- 1) Las 10 tablas y la vista ya no existen (0 filas):
--      select table_name from information_schema.tables
--       where table_schema = 'public'
--         and table_name in ('components', 'inventory_components', 'unavailability_inventory', 'vehicles',
--                            'package', 'package_items', 'dispatch', 'dispatch_audit', 'dispatch_items',
--                            'dispatch_stock_items', 'events_dispatch');
-- 2) Las restricciones nuevas (4 filas):
--      select conname from pg_constraint
--       where conname in ('PriceVariants_id_variant_quantity_key', 'PriceVariants_price_quantity_check',
--                         'unavailability_users_id_user_date_key', 'role_name_key');
-- 3) profiles sin key, bank_account ni CC (0 filas):
--      select column_name from information_schema.columns
--       where table_schema = 'public' and table_name = 'profiles' and column_name in ('key', 'bank_account', 'CC');
-- ---------------------------------------------------------------------------------------------
