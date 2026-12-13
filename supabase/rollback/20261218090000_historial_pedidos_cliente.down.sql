-- =============================================================================
-- ROLLBACK de 20261218090000_historial_pedidos_cliente.sql
--
--   * Restaura store_list_my_orders a la version de 20261215090000 (solo pedidos web, sin
--     order_id / customer_status / awaiting_confirmation / product_key, con rejection_reason).
--   * Elimina el helper store_product_key.
--
-- ORDEN: si S2 (repetir pedido) ya se desplego, revertirlo ANTES (usa product_key y,
-- en su migracion, el helper). El front de S1 tolera la forma vieja del RPC (cae al mapeo
-- local), asi que este down no rompe la tienda aunque el front siga desplegado.
-- No toca datos. Idempotente; aplicar a mano en el SQL Editor (staging primero).
-- =============================================================================

BEGIN;

DROP FUNCTION IF EXISTS public.store_list_my_orders();

CREATE FUNCTION public.store_list_my_orders()
RETURNS TABLE(order_number text, status text, total_amount numeric, created_at timestamptz, items jsonb,
              rejection_reason text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  v_uid     uuid := auth.uid();
  v_cust_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'auth_required' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.user_profiles up WHERE up.id = v_uid) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  SELECT c.id INTO v_cust_id
    FROM public.customers c
   WHERE c.auth_user_id = v_uid AND c.deleted_at IS NULL;
  IF v_cust_id IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT o.order_number, o.status, o.total_amount, o.created_at,
         coalesce((
           SELECT jsonb_agg(jsonb_build_object(
                    'name',        g.name,
                    'caliber',     g.caliber,
                    'quality',     g.quality,
                    'quantity',    g.qty,
                    'unit_price',  round(g.total / nullif(g.qty, 0), 2),
                    'total_price', g.total)
                  ORDER BY lower(g.name), g.caliber, g.quality)
             FROM (
               SELECT min(p.name) AS name, p.caliber, p.quality,
                      sum(oi.quantity)::int AS qty, sum(oi.total_price) AS total
                 FROM public.order_items oi
                 JOIN public.products p ON p.id = oi.product_id
                WHERE oi.order_id = o.id
                GROUP BY lower(p.name), p.caliber, p.quality
             ) g
         ), '[]'::jsonb),
         -- solo un pedido rechazado lleva motivo; el cliente nunca ve notas internas
         CASE WHEN o.status = 'Cancelled' THEN o.rejection_reason END
    FROM public.orders o
   WHERE o.customer_id = v_cust_id AND o.origin = 'web'
   ORDER BY o.created_at DESC, o.order_number DESC
   LIMIT 100;
END;
$$;

REVOKE ALL ON FUNCTION public.store_list_my_orders() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.store_list_my_orders() TO authenticated;

-- El helper ya no lo usa nadie (la version restaurada agrupa con lower(name), caliber, quality).
DROP FUNCTION IF EXISTS public.store_product_key(text, text, text);

-- Comprobacion: debe devolver el estado ANTERIOR a la migracion
DO $down_verify$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
     WHERE ns.nspname = 'public' AND p.proname = 'store_list_my_orders'
       AND pg_get_function_result(p.oid) =
           'TABLE(order_number text, status text, total_amount numeric, created_at timestamp with time zone, items jsonb, rejection_reason text)'
  ) THEN
    RAISE EXCEPTION 'S1 DOWN VERIFY FAIL: store_list_my_orders no volvio a su firma anterior';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
              WHERE ns.nspname = 'public' AND p.proname = 'store_product_key') THEN
    RAISE EXCEPTION 'S1 DOWN VERIFY FAIL: store_product_key sigue existiendo';
  END IF;
  IF has_function_privilege('anon', 'public.store_list_my_orders()'::regprocedure, 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.store_list_my_orders()'::regprocedure, 'EXECUTE') THEN
    RAISE EXCEPTION 'S1 DOWN VERIFY FAIL: privilegios de store_list_my_orders';
  END IF;
END
$down_verify$;

COMMIT;
