-- =============================================================================
-- ROLLBACK de 20261222090000_vinculo_cliente_cuenta.sql (change historial-y-repetir-pedidos, S3)
--
--   * Elimina los triggers on_auth_user_confirmed_link / on_auth_user_created_link de auth.users,
--     fn_link_customer_on_confirm() y link_customer_to_auth_user(...).
--   * NO toca handle_new_user ni su trigger (nunca se modifico).
--   * CONSERVA customers.merged_into, customers.linked_at, idx_customers_email_link y la tabla
--     customer_account_links: los vinculos ya hechos siguen vigentes (la cuenta sigue viendo su
--     historial). Revertir un vinculo concreto = unlink de S4, o SQL manual usando
--     customer_account_links (moved_order_ids, source_customer_id).
--
-- ORDEN: revertir antes 20261222100000 (backfill) y, si existe, S4 (usa link_customer_to_auth_user).
-- Idempotente; aplicar a mano en el SQL Editor (staging primero).
-- =============================================================================

BEGIN;

DROP TRIGGER IF EXISTS on_auth_user_confirmed_link ON auth.users;
DROP TRIGGER IF EXISTS on_auth_user_created_link ON auth.users;
DROP FUNCTION IF EXISTS public.fn_link_customer_on_confirm();
DROP FUNCTION IF EXISTS public.link_customer_to_auth_user(uuid, uuid, text, uuid);

DO $down_verify$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_trigger t
              WHERE t.tgrelid = 'auth.users'::regclass AND t.tgname IN ('on_auth_user_confirmed_link', 'on_auth_user_created_link')) THEN
    RAISE EXCEPTION 'S3 DOWN VERIFY FAIL: siguen existiendo triggers de vinculo en auth.users';
  END IF;
  IF to_regprocedure('public.fn_link_customer_on_confirm()') IS NOT NULL
     OR to_regprocedure('public.link_customer_to_auth_user(uuid,uuid,text,uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'S3 DOWN VERIFY FAIL: siguen existiendo las funciones de vinculo';
  END IF;
  -- el alta de cuentas no se toca: el trigger de handle_new_user debe seguir ahi
  IF NOT EXISTS (SELECT 1 FROM pg_trigger t
                  WHERE t.tgrelid = 'auth.users'::regclass AND t.tgname = 'on_auth_user_created' AND NOT t.tgisinternal) THEN
    RAISE EXCEPTION 'S3 DOWN VERIFY FAIL: falta on_auth_user_created (handle_new_user)';
  END IF;
END
$down_verify$;

COMMIT;
