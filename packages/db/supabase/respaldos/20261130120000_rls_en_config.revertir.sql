-- Revierte 20261130120000_rls_en_config.sql
-- Quita las políticas y desactiva RLS en config. CUIDADO: config vuelve a quedar abierta a la clave
-- pública (anon) para leer, modificar y borrar las reglas del negocio.
DROP POLICY IF EXISTS config_admin_all ON public.config;
DROP POLICY IF EXISTS config_lectura_con_sesion ON public.config;
ALTER TABLE public.config DISABLE ROW LEVEL SECURITY;

NOTIFY pgrst, 'reload schema';
