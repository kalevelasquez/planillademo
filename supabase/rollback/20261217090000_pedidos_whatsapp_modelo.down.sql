-- =============================================================================
-- ROLLBACK de 20261217090000_pedidos_whatsapp_modelo.sql (F4 / E1a)
--
-- Se aplica como MIGRACION HACIA ADELANTE o a mano en el SQL Editor. VA DESPUES del down de E1b
-- (20261217100000_pedidos_whatsapp_rpcs.down.sql): ABORTA si E1b sigue instalado.
--
-- QUE QUITA: las 3 RPC de config (store_get_public_config, get_store_whatsapp, set_store_whatsapp),
--   el indice unico de invitados uq_customers_guest_phone, idx_orders_whatsapp_created, los 5 CHECK
--   (orders_channel_check, orders_channel_web_chk, customers_source_check, customers_guest_no_account_chk,
--   tenants_store_whatsapp_chk) y normalize_sv_phone.
-- QUE DEJA: las columnas orders.channel, customers.source y tenants.store_whatsapp (inocuas, con sus datos:
--   pedidos por WhatsApp, invitados y el numero de la tienda). Variante que tambien las dropea: ver el bloque
--   comentado "VARIANTE" al final (PIERDE datos; solo si se decide).
-- Idempotente (IF EXISTS) y autoverificable.
-- =============================================================================

BEGIN;

DO $guard$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
              WHERE n.nspname = 'public' AND p.proname IN ('store_create_guest_order', 'store_place_order_internal')) THEN
    RAISE EXCEPTION 'E1a DOWN ABORT: E1b sigue instalado; aplicar primero 20261217100000_pedidos_whatsapp_rpcs.down.sql';
  END IF;
  -- store_create_order con p_channel = E1b instalado (por si las dos funciones nuevas ya no estan)
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
              WHERE n.nspname = 'public' AND p.proname = 'store_create_order' AND pg_get_function_arguments(p.oid) ILIKE '%p_channel%') THEN
    RAISE EXCEPTION 'E1a DOWN ABORT: store_create_order sigue con p_channel (E1b); aplicar primero el down de E1b';
  END IF;
END
$guard$;

DROP FUNCTION IF EXISTS public.set_store_whatsapp(text);
DROP FUNCTION IF EXISTS public.get_store_whatsapp();
DROP FUNCTION IF EXISTS public.store_get_public_config(uuid);

DROP INDEX IF EXISTS public.uq_customers_guest_phone;
DROP INDEX IF EXISTS public.idx_orders_whatsapp_created;

ALTER TABLE public.orders    DROP CONSTRAINT IF EXISTS orders_channel_web_chk;
ALTER TABLE public.orders    DROP CONSTRAINT IF EXISTS orders_channel_check;
ALTER TABLE public.customers DROP CONSTRAINT IF EXISTS customers_guest_no_account_chk;
ALTER TABLE public.customers DROP CONSTRAINT IF EXISTS customers_source_check;
ALTER TABLE public.tenants   DROP CONSTRAINT IF EXISTS tenants_store_whatsapp_chk;

-- normalize_sv_phone va al final: el indice que la usaba ya no existe
DROP FUNCTION IF EXISTS public.normalize_sv_phone(text);

DO $verify$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
              WHERE n.nspname = 'public'
                AND p.proname IN ('normalize_sv_phone', 'store_get_public_config', 'get_store_whatsapp', 'set_store_whatsapp')) THEN
    RAISE EXCEPTION 'E1a DOWN VERIFY FAIL: quedan funciones de E1a';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
              WHERE n.nspname = 'public' AND c.relname IN ('uq_customers_guest_phone', 'idx_orders_whatsapp_created')) THEN
    RAISE EXCEPTION 'E1a DOWN VERIFY FAIL: quedan indices de E1a';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint
              WHERE conname IN ('orders_channel_check', 'orders_channel_web_chk', 'customers_source_check',
                                'customers_guest_no_account_chk', 'tenants_store_whatsapp_chk')) THEN
    RAISE EXCEPTION 'E1a DOWN VERIFY FAIL: quedan CHECK de E1a';
  END IF;
  -- las columnas se dejan (a proposito)
  IF (SELECT count(*) FROM information_schema.columns
       WHERE table_schema = 'public'
         AND ((table_name = 'orders' AND column_name = 'channel')
           OR (table_name = 'customers' AND column_name = 'source')
           OR (table_name = 'tenants' AND column_name = 'store_whatsapp'))) <> 3 THEN
    RAISE EXCEPTION 'E1a DOWN VERIFY FAIL: las columnas channel/source/store_whatsapp deben quedar';
  END IF;
END
$verify$;

-- VARIANTE (PIERDE datos): descomentar para dropear tambien las columnas.
-- ALTER TABLE public.orders    DROP COLUMN IF EXISTS channel;
-- ALTER TABLE public.customers DROP COLUMN IF EXISTS source;
-- ALTER TABLE public.tenants   DROP COLUMN IF EXISTS store_whatsapp;

COMMIT;
