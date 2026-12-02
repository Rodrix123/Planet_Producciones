-- Revierte 20261201120000_columnas_para_datos_cifrados.sql
--
-- ANTES de ejecutarlo hay que descifrar los datos (apps/server): npm run cifrar:datos -- --revertir
-- Si quedara algún dato cifrado o algún teléfono de más de 30 caracteres, este script falla sin
-- cambiar nada (todo va en una transacción).

BEGIN;

ALTER TABLE public.users ALTER COLUMN phone TYPE varchar(30);
ALTER TABLE public.quote ALTER COLUMN cliente_telefono TYPE varchar(30);
ALTER TABLE public.empleados ALTER COLUMN salario TYPE numeric USING nullif(salario, '')::numeric;

COMMIT;

NOTIFY pgrst, 'reload schema';
