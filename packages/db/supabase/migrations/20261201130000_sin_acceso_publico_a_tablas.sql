-- Sin acceso a las tablas con las claves públicas de Supabase - Planet Producciones
--
-- Tarea: "Seguridad en la base de datos" (seguridad). Autorizada por el equipo el 2026-12-01.
--
-- Problema: los roles anon (clave pública) y authenticated (cualquier cuenta de Supabase Auth, y el
-- registro de cuentas está abierto) tenían TODOS los permisos (select, insert, update, delete,
-- truncate...) sobre todas las tablas de public. Lo único que los frenaba era RLS, y tres políticas
-- dejaban a cualquiera con la clave pública insertar directamente, sin pasar por el servidor (sin
-- límite de peticiones, sin validación):
--   - users_public_insert        clientes falsos
--   - quote_public_insert        cotizaciones falsas
--   - quote_items_public_insert  servicios en cualquier cotización
-- Una política mal escrita en el futuro, o una tabla nueva sin RLS, quedaba expuesta a internet.
--
-- Nadie usa esos roles: el servidor entra con el rol postgres (pool de pg) y con la clave
-- service_role (supabase-js), que no cambian. Las cotizaciones públicas y los PQRS se guardan por
-- el servidor (POST /api/cotizaciones y POST /api/pqrs).
--
-- Ahora:
--   - anon y authenticated no tienen ningún permiso sobre las tablas ni secuencias de public.
--   - Las tablas que se creen en adelante tampoco se les dan automáticamente.
--   - Se borran las tres políticas de inserción pública.
--   - RLS y las demás políticas se dejan como están (segunda barrera si algún día se vuelve a dar
--     permiso a esos roles).
--
-- No cambia columnas ni datos. Es idempotente: se puede ejecutar más de una vez.
-- Para volver atrás: respaldos/20261201130000_sin_acceso_publico_a_tablas.revertir.sql

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;

DROP POLICY IF EXISTS users_public_insert ON public.users;
DROP POLICY IF EXISTS quote_public_insert ON public.quote;
DROP POLICY IF EXISTS quote_items_public_insert ON public.quote_items;

NOTIFY pgrst, 'reload schema';
