-- Revierte 20261202130000_limpieza_fase1.sql
--
-- Vuelve a crear las 10 tablas y la vista events_dispatch con sus políticas y triggers (copiados sin
-- cambios de 20260925150600_esquema.sql, 20260926140400_rls_policies.sql y
-- 20260930140400_updated_at_triggers.sql), devuelve las tres columnas de profiles y quita las
-- restricciones nuevas. Los datos de components e inventory_components se vuelven a cargar desde los
-- CSV que se exportaron antes de aplicar la Fase 1; las demás tablas estaban vacías.
--
-- No devuelve el permiso de la vista para "authenticated": la migración 20261201130000 quitó todos
-- los permisos de las claves públicas, también los de esa vista.

begin;

-- 3) Columnas de profiles (vacías, como estaban)
alter table public.profiles
    add column if not exists key text unique,
    add column if not exists bank_account text unique,
    add column if not exists "CC" double precision unique;

-- 2) Restricciones de la Fase 1
alter table public."PriceVariants" drop constraint if exists "PriceVariants_id_variant_quantity_key";
alter table public."PriceVariants" drop constraint if exists "PriceVariants_price_quantity_check";
alter table public.unavailability_users drop constraint if exists unavailability_users_id_user_date_key;
alter table public.role drop constraint if exists role_name_key;

-- 1) Tablas (20260925150600_esquema.sql)
CREATE TABLE IF NOT EXISTS public.components (
    id          BIGSERIAL      PRIMARY KEY,
    name        VARCHAR(100)   NOT NULL,
    description TEXT,
    price       NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (price >= 0),
    created_at  TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ    NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.vehicles (
    id    BIGSERIAL    PRIMARY KEY,
    plate VARCHAR(20)  NOT NULL UNIQUE,
    type  VARCHAR(50)  NOT NULL
);

CREATE TABLE IF NOT EXISTS public.inventory_components (
    component_id BIGINT NOT NULL REFERENCES public.components (id) ON DELETE CASCADE,
    inventory_id BIGINT NOT NULL REFERENCES public.inventory (id) ON DELETE CASCADE,
    PRIMARY KEY (component_id, inventory_id)
);

CREATE TABLE IF NOT EXISTS public.unavailability_inventory (
    id                   BIGSERIAL PRIMARY KEY,
    id_inventory_variant BIGINT    NOT NULL REFERENCES public.inventory_variants (id) ON DELETE CASCADE,
    date                 DATE      NOT NULL
);

CREATE TABLE IF NOT EXISTS public.package (
    id      BIGSERIAL    PRIMARY KEY,
    barcode VARCHAR(100) UNIQUE
);

CREATE TABLE IF NOT EXISTS public.package_items (
    package_id BIGINT NOT NULL REFERENCES public.package (id) ON DELETE CASCADE,
    variant_id BIGINT NOT NULL REFERENCES public.inventory_variants (id) ON DELETE CASCADE,
    quantity   INT    NOT NULL CHECK (quantity > 0),
    PRIMARY KEY (package_id, variant_id)
);

CREATE TABLE IF NOT EXISTS public.dispatch (
    id              BIGSERIAL PRIMARY KEY,
    vehicle_id      BIGINT    NOT NULL REFERENCES public.vehicles (id) ON DELETE CASCADE,
    event_id        BIGINT    NOT NULL REFERENCES public.events (id) ON DELETE CASCADE,
    user_id         UUID      NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
    programmed_date DATE      NOT NULL,
    date_dispatched DATE,
    state           TEXT      NOT NULL DEFAULT 'programado'
                CHECK (state IN ('programado','en_transito','entregado','cancelado'))
);

CREATE TABLE IF NOT EXISTS public.dispatch_audit (
    id          BIGSERIAL   PRIMARY KEY,
    dispatch_id BIGINT      NOT NULL REFERENCES public.dispatch (id) ON DELETE CASCADE,
    user_id     UUID        NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
    action      TEXT        NOT NULL CHECK (action IN ('programado','en_transito','entregado','cancelado')),
    action_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    notes       TEXT
);

CREATE TABLE IF NOT EXISTS public.dispatch_items (
    dispatch_id BIGINT  NOT NULL REFERENCES public.dispatch (id) ON DELETE CASCADE,
    package_id  BIGINT  NOT NULL REFERENCES public.package (id) ON DELETE CASCADE,
    registered  BOOLEAN NOT NULL DEFAULT FALSE,
    PRIMARY KEY (dispatch_id, package_id)
);

CREATE TABLE IF NOT EXISTS public.dispatch_stock_items (
    dispatch_id BIGINT NOT NULL,
    package_id  BIGINT NOT NULL,
    stock_id    BIGINT NOT NULL REFERENCES public.stock (id) ON DELETE CASCADE,
    PRIMARY KEY (dispatch_id, package_id, stock_id),
    FOREIGN KEY (dispatch_id, package_id)
        REFERENCES public.dispatch_items (dispatch_id, package_id) ON DELETE CASCADE
);

-- Seguridad de esas tablas y la vista (20260926140400_rls_policies.sql)
ALTER TABLE public.components               ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.vehicles                 ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.inventory_components     ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.unavailability_inventory ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.package                  ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.package_items            ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.dispatch                 ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.dispatch_audit           ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.dispatch_items           ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.dispatch_stock_items     ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "components_dev_all" ON public.components;

CREATE POLICY "components_dev_all" ON public.components               FOR ALL TO authenticated USING (public.is_developer()) WITH CHECK (public.is_developer());

DROP POLICY IF EXISTS "vehicles_dev_all" ON public.vehicles;

CREATE POLICY "vehicles_dev_all" ON public.vehicles                 FOR ALL TO authenticated USING (public.is_developer()) WITH CHECK (public.is_developer());

DROP POLICY IF EXISTS "inventory_components_dev_all" ON public.inventory_components;

CREATE POLICY "inventory_components_dev_all" ON public.inventory_components     FOR ALL TO authenticated USING (public.is_developer()) WITH CHECK (public.is_developer());

DROP POLICY IF EXISTS "unavailability_inventory_dev_all" ON public.unavailability_inventory;

CREATE POLICY "unavailability_inventory_dev_all" ON public.unavailability_inventory FOR ALL TO authenticated USING (public.is_developer()) WITH CHECK (public.is_developer());

DROP POLICY IF EXISTS "package_dev_all" ON public.package;

CREATE POLICY "package_dev_all" ON public.package                  FOR ALL TO authenticated USING (public.is_developer()) WITH CHECK (public.is_developer());

DROP POLICY IF EXISTS "package_items_dev_all" ON public.package_items;

CREATE POLICY "package_items_dev_all" ON public.package_items            FOR ALL TO authenticated USING (public.is_developer()) WITH CHECK (public.is_developer());

DROP POLICY IF EXISTS "dispatch_dev_all" ON public.dispatch;

CREATE POLICY "dispatch_dev_all" ON public.dispatch                 FOR ALL TO authenticated USING (public.is_developer()) WITH CHECK (public.is_developer());

DROP POLICY IF EXISTS "dispatch_audit_dev_all" ON public.dispatch_audit;

CREATE POLICY "dispatch_audit_dev_all" ON public.dispatch_audit           FOR ALL TO authenticated USING (public.is_developer()) WITH CHECK (public.is_developer());

DROP POLICY IF EXISTS "dispatch_items_dev_all" ON public.dispatch_items;

CREATE POLICY "dispatch_items_dev_all" ON public.dispatch_items           FOR ALL TO authenticated USING (public.is_developer()) WITH CHECK (public.is_developer());

DROP POLICY IF EXISTS "dispatch_stock_items_dev_all" ON public.dispatch_stock_items;

CREATE POLICY "dispatch_stock_items_dev_all" ON public.dispatch_stock_items     FOR ALL TO authenticated USING (public.is_developer()) WITH CHECK (public.is_developer());

DROP POLICY IF EXISTS "components_admin_all" ON public.components;

CREATE POLICY "components_admin_all" ON public.components
    FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "components_staff_select" ON public.components;

CREATE POLICY "components_staff_select" ON public.components
    FOR SELECT TO authenticated USING (public.is_staff());

DROP POLICY IF EXISTS "vehicles_admin_all" ON public.vehicles;

CREATE POLICY "vehicles_admin_all" ON public.vehicles
    FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "vehicles_staff_select" ON public.vehicles;

CREATE POLICY "vehicles_staff_select" ON public.vehicles
    FOR SELECT TO authenticated USING (public.is_staff());

DROP POLICY IF EXISTS "inventory_components_admin_all" ON public.inventory_components;

CREATE POLICY "inventory_components_admin_all" ON public.inventory_components
    FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "inventory_components_staff_select" ON public.inventory_components;

CREATE POLICY "inventory_components_staff_select" ON public.inventory_components
    FOR SELECT TO authenticated USING (public.is_staff());

CREATE OR REPLACE VIEW public.events_dispatch
WITH (security_invoker = false) AS
SELECT
    id,
    venue_id,
    transportation_id,
    event_type,
    address,
    date,
    hour,
    confirmed
FROM public.events
WHERE public.is_staff();

DROP POLICY IF EXISTS "package_admin_all" ON public.package;

CREATE POLICY "package_admin_all" ON public.package
    FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "package_staff_select" ON public.package;

CREATE POLICY "package_staff_select" ON public.package
    FOR SELECT TO authenticated USING (public.is_staff());

DROP POLICY IF EXISTS "package_staff_insert" ON public.package;

CREATE POLICY "package_staff_insert" ON public.package
    FOR INSERT TO authenticated WITH CHECK (public.is_staff());

DROP POLICY IF EXISTS "package_staff_update" ON public.package;

CREATE POLICY "package_staff_update" ON public.package
    FOR UPDATE TO authenticated USING (public.is_staff()) WITH CHECK (public.is_staff());

DROP POLICY IF EXISTS "package_items_admin_all" ON public.package_items;

CREATE POLICY "package_items_admin_all" ON public.package_items
    FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "package_items_staff_select" ON public.package_items;

CREATE POLICY "package_items_staff_select" ON public.package_items
    FOR SELECT TO authenticated USING (public.is_staff());

DROP POLICY IF EXISTS "package_items_staff_insert" ON public.package_items;

CREATE POLICY "package_items_staff_insert" ON public.package_items
    FOR INSERT TO authenticated WITH CHECK (public.is_staff());

DROP POLICY IF EXISTS "package_items_staff_update" ON public.package_items;

CREATE POLICY "package_items_staff_update" ON public.package_items
    FOR UPDATE TO authenticated USING (public.is_staff()) WITH CHECK (public.is_staff());

DROP POLICY IF EXISTS "dispatch_admin_all" ON public.dispatch;

CREATE POLICY "dispatch_admin_all" ON public.dispatch
    FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "dispatch_staff_select" ON public.dispatch;

CREATE POLICY "dispatch_staff_select" ON public.dispatch
    FOR SELECT TO authenticated USING (public.is_staff());

DROP POLICY IF EXISTS "dispatch_staff_insert" ON public.dispatch;

CREATE POLICY "dispatch_staff_insert" ON public.dispatch
    FOR INSERT TO authenticated WITH CHECK (public.is_staff());

DROP POLICY IF EXISTS "dispatch_staff_update" ON public.dispatch;

CREATE POLICY "dispatch_staff_update" ON public.dispatch
    FOR UPDATE TO authenticated USING (public.is_staff()) WITH CHECK (public.is_staff());

DROP POLICY IF EXISTS "dispatch_items_admin_all" ON public.dispatch_items;

CREATE POLICY "dispatch_items_admin_all" ON public.dispatch_items
    FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "dispatch_items_staff_select" ON public.dispatch_items;

CREATE POLICY "dispatch_items_staff_select" ON public.dispatch_items
    FOR SELECT TO authenticated USING (public.is_staff());

DROP POLICY IF EXISTS "dispatch_items_staff_insert" ON public.dispatch_items;

CREATE POLICY "dispatch_items_staff_insert" ON public.dispatch_items
    FOR INSERT TO authenticated WITH CHECK (public.is_staff());

DROP POLICY IF EXISTS "dispatch_items_staff_update" ON public.dispatch_items;

CREATE POLICY "dispatch_items_staff_update" ON public.dispatch_items
    FOR UPDATE TO authenticated USING (public.is_staff()) WITH CHECK (public.is_staff());

DROP POLICY IF EXISTS "dispatch_stock_items_admin_all" ON public.dispatch_stock_items;

CREATE POLICY "dispatch_stock_items_admin_all" ON public.dispatch_stock_items
    FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "dispatch_stock_items_staff_select" ON public.dispatch_stock_items;

CREATE POLICY "dispatch_stock_items_staff_select" ON public.dispatch_stock_items
    FOR SELECT TO authenticated USING (public.is_staff());

DROP POLICY IF EXISTS "dispatch_stock_items_staff_insert" ON public.dispatch_stock_items;

CREATE POLICY "dispatch_stock_items_staff_insert" ON public.dispatch_stock_items
    FOR INSERT TO authenticated WITH CHECK (public.is_staff());

DROP POLICY IF EXISTS "dispatch_stock_items_staff_delete" ON public.dispatch_stock_items;

CREATE POLICY "dispatch_stock_items_staff_delete" ON public.dispatch_stock_items
    FOR DELETE TO authenticated USING (public.is_staff());

DROP POLICY IF EXISTS "dispatch_audit_admin_all" ON public.dispatch_audit;

CREATE POLICY "dispatch_audit_admin_all" ON public.dispatch_audit
    FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "dispatch_audit_staff_select" ON public.dispatch_audit;

CREATE POLICY "dispatch_audit_staff_select" ON public.dispatch_audit
    FOR SELECT TO authenticated USING (public.is_staff());

DROP POLICY IF EXISTS "dispatch_audit_staff_insert" ON public.dispatch_audit;

CREATE POLICY "dispatch_audit_staff_insert" ON public.dispatch_audit
    FOR INSERT TO authenticated WITH CHECK (public.is_staff());

DROP POLICY IF EXISTS "unavailability_inventory_admin_all" ON public.unavailability_inventory;

CREATE POLICY "unavailability_inventory_admin_all" ON public.unavailability_inventory
    FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "unavailability_inventory_staff_select" ON public.unavailability_inventory;

CREATE POLICY "unavailability_inventory_staff_select" ON public.unavailability_inventory
    FOR SELECT TO authenticated USING (public.is_staff());

DROP POLICY IF EXISTS "unavailability_inventory_staff_insert" ON public.unavailability_inventory;

CREATE POLICY "unavailability_inventory_staff_insert" ON public.unavailability_inventory
    FOR INSERT TO authenticated WITH CHECK (public.is_staff());

DROP POLICY IF EXISTS "unavailability_inventory_staff_delete" ON public.unavailability_inventory;

CREATE POLICY "unavailability_inventory_staff_delete" ON public.unavailability_inventory
    FOR DELETE TO authenticated USING (public.is_staff());

-- Triggers de esas tablas (20260930140400_updated_at_triggers.sql)
CREATE OR REPLACE TRIGGER set_updated_at
    BEFORE UPDATE ON public.components
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE TRIGGER set_created_at
    BEFORE INSERT ON public.components
    FOR EACH ROW
    EXECUTE FUNCTION public.set_created_at();

commit;

NOTIFY pgrst, 'reload schema';
