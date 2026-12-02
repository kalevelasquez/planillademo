-- =============================================================================
-- ROLLBACK de 20261215090000_aprobacion_pedidos_web.sql (F3 / D1.2)
--
-- Se aplica como MIGRACION HACIA ADELANTE (copiar a supabase/migrations con un timestamp nuevo).
-- Quita approve_web_order / reject_web_order / list_pending_web_orders, la policy
-- orders_select_web_pending y el trigger de notificacion; restaura el trigger de stock ORIGINAL
-- (solo Draft->Approved) y store_list_my_orders SIN rejection_reason (firma de C1.3).
--
-- NO revierte el seed de pedidos.can_approve (las filas insertadas coinciden con el seed por defecto
-- de admin/supervisor; no se distinguen de las previas) ni borra notificaciones ya creadas.
--
-- ORDEN: revertir ANTES 20261215100000 (bloqueo D1.5). Aborta si el bloqueo sigue instalado o si
-- hay pedidos web Pending: sin approve_web_order un web Pending no tendria como aprobarse con
-- descuento de stock (un UPDATE manual a Approved NO descontaria). Aprobalos o rechazalos antes.
-- Idempotente y autoverificable.
-- =============================================================================

BEGIN;

DO $guard$
DECLARE v_n int;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_trigger t WHERE NOT t.tgisinternal AND t.tgname IN ('aa_guard_pedido_web_orders', 'aa_guard_pedido_web_items')) THEN
    RAISE EXCEPTION 'D1.2 DOWN ABORTADO: revertir primero 20261215100000 (bloqueo de pedidos web Pending). No se cambio nada.';
  END IF;
  SELECT count(*) INTO v_n FROM public.orders WHERE origin = 'web' AND status = 'Pending';
  IF v_n > 0 THEN
    RAISE EXCEPTION 'D1.2 DOWN ABORTADO: hay % pedido(s) web Pending. Aprobalos o rechazalos antes de revertir; no se cambio nada.', v_n;
  END IF;
END
$guard$;

DROP TRIGGER IF EXISTS trg_notificar_pedido_web ON public.orders;
DROP FUNCTION IF EXISTS public.fn_notificar_pedido_web();
DROP POLICY IF EXISTS orders_select_web_pending ON public.orders;
DROP FUNCTION IF EXISTS public.approve_web_order(uuid);
DROP FUNCTION IF EXISTS public.reject_web_order(uuid, text);
DROP FUNCTION IF EXISTS public.list_pending_web_orders();

-- trigger de stock original (20260305143525, parte 3)
CREATE OR REPLACE FUNCTION public.deduct_inventory_on_approval()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
    -- Solo actuar cuando el status cambia de Draft a Approved
    IF OLD.status = 'Draft' AND NEW.status = 'Approved' THEN
        UPDATE public.products p
        SET available_quantity = p.available_quantity - oi.quantity
        FROM public.order_items oi
        WHERE oi.order_id = NEW.id
          AND p.id = oi.product_id;
    END IF;

    RETURN NEW;
END;
$$;

-- store_list_my_orders original (20261208100000, sin rejection_reason)
DROP FUNCTION IF EXISTS public.store_list_my_orders();

CREATE FUNCTION public.store_list_my_orders()
RETURNS TABLE(order_number text, status text, total_amount numeric, created_at timestamptz, items jsonb)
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
         ), '[]'::jsonb)
    FROM public.orders o
   WHERE o.customer_id = v_cust_id AND o.origin = 'web'
   ORDER BY o.created_at DESC, o.order_number DESC
   LIMIT 100;
END;
$$;

REVOKE ALL ON FUNCTION public.store_list_my_orders() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.store_list_my_orders() TO authenticated;

DO $verify$
DECLARE v_src text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
              WHERE n.nspname = 'public'
                AND p.proname IN ('approve_web_order', 'reject_web_order', 'list_pending_web_orders', 'fn_notificar_pedido_web')) THEN
    RAISE EXCEPTION 'D1.2 DOWN VERIFY FAIL: quedan funciones de aprobacion';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_notificar_pedido_web' AND NOT tgisinternal)
     OR EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'orders' AND policyname = 'orders_select_web_pending') THEN
    RAISE EXCEPTION 'D1.2 DOWN VERIFY FAIL: quedan el trigger de notificacion o la policy';
  END IF;
  SELECT p.prosrc INTO v_src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'deduct_inventory_on_approval';
  IF v_src IS NULL OR v_src ILIKE '%web%' OR v_src NOT ILIKE '%OLD.status = ''Draft''%' THEN
    RAISE EXCEPTION 'D1.2 DOWN VERIFY FAIL: el trigger de stock no volvio a su version original';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                  WHERE n.nspname = 'public' AND p.proname = 'store_list_my_orders'
                    AND pg_get_function_result(p.oid) =
                        'TABLE(order_number text, status text, total_amount numeric, created_at timestamp with time zone, items jsonb)') THEN
    RAISE EXCEPTION 'D1.2 DOWN VERIFY FAIL: store_list_my_orders no volvio a su firma original';
  END IF;
  IF has_function_privilege('anon', 'public.store_list_my_orders()'::regprocedure, 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.store_list_my_orders()'::regprocedure, 'EXECUTE') THEN
    RAISE EXCEPTION 'D1.2 DOWN VERIFY FAIL: privilegios de store_list_my_orders';
  END IF;
END
$verify$;

COMMIT;
