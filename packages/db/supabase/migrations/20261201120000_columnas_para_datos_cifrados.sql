-- Columnas para guardar los datos sensibles cifrados - Planet Producciones
--
-- Tarea: "Encriptación de datos sensibles" (seguridad). Autorizada por el equipo el 2026-12-01.
--
-- El servidor cifra con AES-256-GCM, antes de guardarlos, los documentos, teléfonos, cuentas
-- bancarias y salarios (ver packages/db/src/cifrado.ts). Un dato cifrado es un texto como
-- "enc:v1:Qm9…" de unos 60 a 90 caracteres, así que estas columnas tienen que ser de texto libre:
--   - users.phone             varchar(30) -> text
--   - quote.cliente_telefono  varchar(30) -> text
--   - empleados.salario       numeric     -> text  (los valores actuales pasan a texto: 1500000 -> '1500000')
-- Las demás columnas que se cifran ya son text: users.documento, quote.cliente_documento,
-- empleados.documento / telefono / numero_cuenta / banco y pqrs.telefono.
--
-- Esta migración NO cifra los datos existentes: eso lo hace `npm run cifrar:datos` (apps/server),
-- que necesita la clave y por eso no puede ir en SQL. Mientras tanto la app sigue leyendo bien los
-- datos sin cifrar.
--
-- Es idempotente: se puede ejecutar más de una vez.
-- Para volver atrás: respaldos/20261201120000_columnas_para_datos_cifrados.revertir.sql
-- (primero hay que descifrar los datos con `npm run cifrar:datos -- --revertir`).

ALTER TABLE public.users ALTER COLUMN phone TYPE text;
ALTER TABLE public.quote ALTER COLUMN cliente_telefono TYPE text;
ALTER TABLE public.empleados ALTER COLUMN salario TYPE text USING salario::text;

COMMENT ON COLUMN public.users.phone IS 'Teléfono del cliente, cifrado por el servidor (enc:v1:...).';
COMMENT ON COLUMN public.users.documento IS 'Documento del cliente, cifrado por el servidor (enc:v1:...).';
COMMENT ON COLUMN public.quote.cliente_telefono IS 'Teléfono que dio quien pidió esta cotización, cifrado por el servidor (enc:v1:...).';
COMMENT ON COLUMN public.quote.cliente_documento IS 'Documento que dio quien pidió esta cotización, cifrado por el servidor (enc:v1:...).';
COMMENT ON COLUMN public.empleados.documento IS 'Cifrado por el servidor (enc:v1:...).';
COMMENT ON COLUMN public.empleados.telefono IS 'Cifrado por el servidor (enc:v1:...).';
COMMENT ON COLUMN public.empleados.salario IS 'Salario, cifrado por el servidor (enc:v1:...). Texto porque un número no puede guardarse cifrado.';
COMMENT ON COLUMN public.empleados.numero_cuenta IS 'Cifrado por el servidor (enc:v1:...).';
COMMENT ON COLUMN public.empleados.banco IS 'Cifrado por el servidor (enc:v1:...).';
COMMENT ON COLUMN public.pqrs.telefono IS 'Cifrado por el servidor (enc:v1:...).';

NOTIFY pgrst, 'reload schema';
