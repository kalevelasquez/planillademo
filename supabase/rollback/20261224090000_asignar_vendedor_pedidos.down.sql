-- =============================================================================
-- ROLLBACK de 20261224090000_asignar_vendedor_pedidos.sql (change rediseno-r2b-asignar-vendedor)
--
--   * Elimina assign_order_seller(uuid[], uuid).
--   * Restaura approve_web_order y la policy orders_select_web_pending LITERALES de
--     20261215090000_aprobacion_pedidos_web.sql (seller_id = v_uid al aprobar; policy solo para web
--     Pending sin vendedor).
--   * NO deshace asignaciones ya hechas: los seller_id quedan como estan. Consecuencia: un web Pending
--     que quedo asignado deja de verse para quien solo lo veia por la policy (aprobadores con scope own);
--     admin/supervisor lo siguen viendo por rol y en list_pending_web_orders, y al aprobarlo la version
--     restaurada pisa el vendedor con el aprobador (conducta previa a R2b).
--
-- Idempotente; aplicar a mano en el SQL Editor (staging primero). Revertir el front de R2b antes o a la vez
-- (sin la RPC, "Asignar vendedor" falla con 42883).
--
-- OJO: aplicarlo a mano NO borra la fila 20261224090000 de supabase_migrations.schema_migrations: el CLI
-- seguira creyendo que la migracion esta aplicada. Preferir copiar este contenido como una migracion
-- HACIA ADELANTE con un timestamp nuevo; si se aplica a mano, dejar constancia (y no re-pushear la
-- 20261224090000 esperando que se reaplique).
-- =============================================================================

BEGIN;

SET LOCAL lock_timeout = '3s';

DROP FUNCTION IF EXISTS public.assign_order_seller(uuid[], uuid);

-- approve_web_order original (20261215090000, seccion 3)
CREATE OR REPLACE FUNCTION public.approve_web_order(p_order_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  v_tenant  uuid;
  v_uid     uuid := auth.uid();
  v_order   record;
  v_n       int;
  v_short   text;
BEGIN
  -- personal interno ACTIVO del tenant de las claims (cliente de tienda / anon => 42501)
  v_tenant := public.assert_internal_user();
  IF NOT public.has_permission('pedidos', 'approve') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  -- 1. el pedido, bloqueado: una segunda aprobacion espera aqui, lee 'Approved' y falla (WA001).
  --    El filtro de tenant hace que un pedido ajeno sea indistinguible de uno inexistente.
  SELECT o.id, o.order_number, o.origin, o.status INTO v_order
    FROM public.orders o
   WHERE o.id = p_order_id AND o.tenant_id = v_tenant
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'order_not_found' USING ERRCODE = 'WA004';
  END IF;
  IF v_order.origin <> 'web' OR v_order.status <> 'Pending' THEN
    RAISE EXCEPTION 'invalid_state: el pedido % no es un pedido web pendiente', v_order.order_number
      USING ERRCODE = 'WA001';
  END IF;

  SELECT count(*) INTO v_n FROM public.order_items oi WHERE oi.order_id = p_order_id;
  IF v_n = 0 THEN
    RAISE EXCEPTION 'invalid_state: el pedido % no tiene items', v_order.order_number USING ERRCODE = 'WA001';
  END IF;

  -- 2. lotes involucrados, bloqueados en orden deterministico (sin deadlocks entre aprobaciones)
  PERFORM 1
     FROM public.products p
    WHERE p.id IN (SELECT oi.product_id FROM public.order_items oi WHERE oi.order_id = p_order_id)
    ORDER BY p.id
      FOR UPDATE;

  -- 3. stock por lote AL MOMENTO de aprobar (puede haber cambiado desde que el cliente pidio)
  SELECT string_agg(
           format('%s %s/%s lote %s (pedido %s, disponible %s)',
                  coalesce(p.name, '?'), coalesce(p.caliber, '-'), coalesce(p.quality, '-'),
                  coalesce(p.shipment_number, '-'), i.q, coalesce(p.available_quantity, 0)),
           '; ' ORDER BY p.name, p.shipment_number)
    INTO v_short
    FROM (SELECT oi.product_id, sum(oi.quantity) AS q
            FROM public.order_items oi WHERE oi.order_id = p_order_id GROUP BY oi.product_id) i
    LEFT JOIN public.products p ON p.id = i.product_id AND p.tenant_id = v_tenant
   WHERE p.id IS NULL OR p.status IS DISTINCT FROM 'active' OR coalesce(p.available_quantity, 0) < i.q;

  IF v_short IS NOT NULL THEN
    -- no se cambio nada: la transaccion entera se revierte al propagar el error
    RAISE EXCEPTION 'Stock insuficiente para aprobar el pedido %: %', v_order.order_number, v_short
      USING ERRCODE = 'WA002';
  END IF;

  -- 4. aprobar. El trigger on_order_approved descuenta el stock UNA vez (Pending->Approved web).
  --    La marca transaccional autoriza ESTE UPDATE frente al bloqueo D1.5; se limpia al terminar.
  PERFORM set_config('teknergy.web_order_op', p_order_id::text, true);
  UPDATE public.orders
     SET status = 'Approved', seller_id = v_uid
   WHERE id = p_order_id AND tenant_id = v_tenant AND origin = 'web' AND status = 'Pending';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  PERFORM set_config('teknergy.web_order_op', '', true);
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'invalid_state: no se pudo aprobar el pedido %', v_order.order_number USING ERRCODE = 'WA001';
  END IF;

  RETURN v_order.order_number;
END;
$$;

REVOKE ALL ON FUNCTION public.approve_web_order(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.approve_web_order(uuid) TO authenticated;

-- policy original (20261215090000, seccion 6)
DROP POLICY IF EXISTS orders_select_web_pending ON public.orders;
CREATE POLICY orders_select_web_pending ON public.orders
  FOR SELECT TO authenticated
  USING (
    tenant_id = public.get_auth_tenant_id()
    AND origin = 'web'
    AND status = 'Pending'
    AND seller_id IS NULL
    AND public.has_permission('pedidos', 'view')
  );

-- comprobacion: estado ANTERIOR a 20261224090000
DO $down_verify$
DECLARE
  v_src text;
  v_def text;
BEGIN
  IF to_regprocedure('public.assign_order_seller(uuid[],uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'R2B DOWN VERIFY FAIL: assign_order_seller sigue existiendo';
  END IF;
  SELECT p.prosrc INTO v_src FROM pg_proc p WHERE p.oid = to_regprocedure('public.approve_web_order(uuid)');
  IF v_src IS NULL OR v_src NOT ILIKE '%seller_id = v_uid%' OR v_src ILIKE '%COALESCE(seller_id%' THEN
    RAISE EXCEPTION 'R2B DOWN VERIFY FAIL: approve_web_order no quedo en la version de 20261215090000';
  END IF;
  IF NOT has_function_privilege('authenticated', 'public.approve_web_order(uuid)'::regprocedure, 'EXECUTE')
     OR has_function_privilege('anon', 'public.approve_web_order(uuid)'::regprocedure, 'EXECUTE') THEN
    RAISE EXCEPTION 'R2B DOWN VERIFY FAIL: privilegios de approve_web_order';
  END IF;
  SELECT coalesce(qual, '') INTO v_def
    FROM pg_policies WHERE schemaname = 'public' AND tablename = 'orders' AND policyname = 'orders_select_web_pending';
  IF v_def IS NULL OR v_def NOT ILIKE '%seller_id IS NULL%' OR v_def ~* 'approve' THEN
    RAISE EXCEPTION 'R2B DOWN VERIFY FAIL: policy orders_select_web_pending no quedo en la version de 20261215090000: %', coalesce(v_def, 'NULL');
  END IF;
END
$down_verify$;

COMMIT;
