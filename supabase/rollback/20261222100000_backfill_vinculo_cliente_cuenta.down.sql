-- =============================================================================
-- ROLLBACK de 20261222100000_backfill_vinculo_cliente_cuenta.sql (change historial-y-repetir-pedidos, S3)
--
--   * Elimina fn_backfill_link_customers(uuid[], int).
--   * NO deshace los vinculos ya hechos por el backfill (source = 'backfill' en customer_account_links):
--     para revertir uno, usar el unlink de S4 o SQL manual con moved_order_ids / source_customer_id.
--
-- Idempotente; aplicar a mano en el SQL Editor (staging primero).
-- =============================================================================

BEGIN;

DROP FUNCTION IF EXISTS public.fn_backfill_link_customers(uuid[], integer);

DO $down_verify$
BEGIN
  IF to_regprocedure('public.fn_backfill_link_customers(uuid[],integer)') IS NOT NULL THEN
    RAISE EXCEPTION 'S3b DOWN VERIFY FAIL: fn_backfill_link_customers sigue existiendo';
  END IF;
END
$down_verify$;

COMMIT;
