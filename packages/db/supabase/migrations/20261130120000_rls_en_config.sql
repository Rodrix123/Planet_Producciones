-- Protección de la tabla config - Planet Producciones
--
-- Tarea: "Datos privados protegidos y seguros" (seguridad).
--
-- Problema: config era la única tabla de public sin RLS. Con la clave pública de Supabase (anon)
-- cualquiera podía leerla y también MODIFICARLA o BORRARLA por la API REST: por ejemplo, poner en 0
-- el factor mínimo del pago inicial (factor_minimo_pago_inicial) o cambiar las fechas máximas de
-- confirmación y separación de eventos.
--
-- Ahora:
--   - anon (clave pública): sin acceso, ni lectura ni escritura.
--   - authenticated: puede LEER. Hace falta porque los triggers update_initial_payment (transactions)
--     y max_date_validation (events) leen config con los permisos de quien hace la operación; sin
--     lectura, un pago o un evento registrado con una sesión de Supabase rompería esas validaciones.
--     Los valores no son secretos (son reglas del negocio).
--   - Solo la administradora (is_admin()) puede crear, cambiar o borrar, igual que en el resto de tablas.
--   - El servidor de la app usa el rol postgres, que salta RLS: no le afecta.
--
-- No cambia columnas ni datos. Es idempotente: se puede ejecutar más de una vez.
-- Para volver atrás: respaldos/20261130120000_rls_en_config.revertir.sql

ALTER TABLE public.config ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS config_lectura_con_sesion ON public.config;
CREATE POLICY config_lectura_con_sesion ON public.config
    FOR SELECT TO authenticated
    USING (true);

DROP POLICY IF EXISTS config_admin_all ON public.config;
CREATE POLICY config_admin_all ON public.config
    FOR ALL TO authenticated
    USING (public.is_admin())
    WITH CHECK (public.is_admin());

NOTIFY pgrst, 'reload schema';
