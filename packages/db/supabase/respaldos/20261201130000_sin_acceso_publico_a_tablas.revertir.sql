-- Revierte 20261201130000_sin_acceso_publico_a_tablas.sql: devuelve a anon y authenticated los
-- permisos que tenían y vuelve a crear las tres políticas de inserción pública.
-- (Antes, convocatorias, event_staff y mensajes_whatsapp_entrantes no le daban nada a anon y a
-- authenticated solo select/insert/update/delete: se respeta esa diferencia.)

BEGIN;

GRANT ALL ON ALL TABLES IN SCHEMA public TO anon, authenticated;
REVOKE ALL ON public.convocatorias, public.event_staff, public.mensajes_whatsapp_entrantes FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.convocatorias, public.event_staff, public.mensajes_whatsapp_entrantes TO authenticated;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated;

CREATE POLICY users_public_insert ON public.users FOR INSERT TO anon WITH CHECK (true);
CREATE POLICY quote_public_insert ON public.quote FOR INSERT TO anon WITH CHECK (true);
CREATE POLICY quote_items_public_insert ON public.quote_items FOR INSERT TO anon WITH CHECK (true);

COMMIT;

NOTIFY pgrst, 'reload schema';
