-- =============================================================================
-- ROLLBACK de 20261221090000_resolver_duplicar_pedido.sql (change historial-y-repetir-pedidos, S5)
--
--   * Elimina resolve_order_for_duplicate(uuid).
--   * No toca store_product_key (S1) ni datos.
--
-- ORDEN: revertir tambien el front de S5 (orderStore.duplicateSpecificOrder llama a esta RPC; sin ella
-- "Duplicar pedido" fallaria). Idempotente; aplicar a mano en el SQL Editor (staging primero).
-- =============================================================================

BEGIN;

DROP FUNCTION IF EXISTS public.resolve_order_for_duplicate(uuid);

DO $down_verify$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
              WHERE ns.nspname = 'public' AND p.proname = 'resolve_order_for_duplicate') THEN
    RAISE EXCEPTION 'S5 DOWN VERIFY FAIL: resolve_order_for_duplicate sigue existiendo';
  END IF;
  IF to_regprocedure('public.store_product_key(text,text,text)') IS NULL THEN
    RAISE EXCEPTION 'S5 DOWN VERIFY FAIL: falta store_product_key (S1)';
  END IF;
END
$down_verify$;

COMMIT;
