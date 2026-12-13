-- =============================================================================
-- ROLLBACK de 20261218100000_rpc_productos_por_keys.sql (change historial-y-repetir-pedidos, S2)
--
--   * Elimina store_get_products_by_keys(uuid, text[]).
--   * No toca store_catalog_groups, store_get_product, store_list_products ni store_product_key (S1).
--
-- ORDEN: revertir S2 ANTES que S1 (el front de S2 solo oculta "Repetir pedido" si el RPC falla,
-- pero este down deja esa llamada sin funcion: revertir tambien el front de S2).
-- No toca datos. Idempotente; aplicar a mano en el SQL Editor (staging primero).
-- =============================================================================

BEGIN;

DROP FUNCTION IF EXISTS public.store_get_products_by_keys(uuid, text[]);

DO $down_verify$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
              WHERE ns.nspname = 'public' AND p.proname = 'store_get_products_by_keys') THEN
    RAISE EXCEPTION 'S2 DOWN VERIFY FAIL: store_get_products_by_keys sigue existiendo';
  END IF;
  -- el catalogo existente quedo intacto
  IF to_regprocedure('public.store_get_product(uuid,text)') IS NULL
     OR to_regprocedure('public.store_list_products(uuid,text,integer,integer)') IS NULL
     OR to_regprocedure('public.store_catalog_groups(uuid)') IS NULL THEN
    RAISE EXCEPTION 'S2 DOWN VERIFY FAIL: faltan funciones del catalogo';
  END IF;
END
$down_verify$;

COMMIT;
