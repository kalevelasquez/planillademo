-- =============================================================================
-- ROLLBACK de 20261217100000_pedidos_whatsapp_rpcs.sql (F4 / E1b)
--
-- Se aplica como MIGRACION HACIA ADELANTE o a mano en el SQL Editor. VA ANTES del down de E1a
-- (20261217090000_pedidos_whatsapp_modelo.down.sql).
--
-- ABORTA si hay pedidos por WhatsApp pendientes (channel = 'whatsapp' AND status = 'Pending'): hay que
-- aprobarlos o rechazarlos antes (la bandeja de pedidos web sigue funcionando hasta entonces).
--
-- QUE HACE
--   * DROP de store_create_guest_order y de store_place_order_internal.
--   * DROP de store_create_order(jsonb, text, text) + CREATE con el texto EXACTO de C1
--     (20261208100000_rpc_store_create_order.sql:58-235; GRANT solo authenticated).
--   * Restaura list_pending_web_orders con el texto EXACTO de D1.2
--     (20261215090000_aprobacion_pedidos_web.sql:259-321, sin channel ni source).
-- NO TOCA: orders.channel / customers.source (los quita E1a, o se dejan), pedidos ni invitados existentes.
-- Idempotente y autoverificable: una sola store_create_order con 2 argumentos y sin funcion interna.
-- =============================================================================

BEGIN;

DO $guard$
BEGIN
  IF EXISTS (SELECT 1 FROM public.orders o WHERE o.channel = 'whatsapp' AND o.status = 'Pending') THEN
    RAISE EXCEPTION 'E1b DOWN ABORT: hay pedidos por WhatsApp Pending; aprobarlos o rechazarlos antes (pedidos: %)',
      (SELECT count(*) FROM public.orders o WHERE o.channel = 'whatsapp' AND o.status = 'Pending');
  END IF;
END
$guard$;

DROP FUNCTION IF EXISTS public.store_create_guest_order(text, text, text, jsonb, text);
DROP FUNCTION IF EXISTS public.store_create_order(jsonb, text, text);

-- ---- texto EXACTO de C1 (20261208100000:58-235)
CREATE OR REPLACE FUNCTION public.store_create_order(p_items jsonb, p_notes text DEFAULT NULL)
RETURNS TABLE(order_id uuid, order_number text, total numeric)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  c_max_items   CONSTANT int := 30;
  c_max_qty     CONSTANT int := 500;
  c_max_pending CONSTANT int := 3;
  c_max_notes   CONSTANT int := 500;

  v_uid       uuid := auth.uid();
  v_cust_id   uuid;
  v_tenant    uuid;
  v_confirmed boolean;
  v_pending   int;
  v_len       int;
  v_el        jsonb;
  v_key       text;
  v_qty_num   numeric;
  i           int;

  v_req_keys  text[] := ARRAY[]::text[];
  v_req_qtys  int[]  := ARRAY[]::int[];

  v_remaining bigint;
  v_lot       record;
  v_take      bigint;
  v_name      text;

  v_pids      uuid[]    := ARRAY[]::uuid[];
  v_qtys      int[]     := ARRAY[]::int[];
  v_prices    numeric[] := ARRAY[]::numeric[];
  v_subtotal  numeric   := 0;

  v_notes     text;
  v_order     uuid;
  v_number    text;
BEGIN
  -- 1. identidad: solo auth.uid(); el tenant y el cliente salen de la fila de customers
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'auth_required' USING ERRCODE = '42501';
  END IF;

  -- el personal interno no compra por la tienda
  IF EXISTS (SELECT 1 FROM public.user_profiles up WHERE up.id = v_uid) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  SELECT c.id, c.tenant_id INTO v_cust_id, v_tenant
    FROM public.customers c
    JOIN public.tenants t ON t.id = c.tenant_id
   WHERE c.auth_user_id = v_uid
     AND c.deleted_at IS NULL
     AND coalesce(c.status, 'activo') = 'activo'
     AND t.store_enabled
     AND coalesce(t.is_active, true);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'store_unavailable' USING ERRCODE = 'SW008';
  END IF;

  SELECT (u.email_confirmed_at IS NOT NULL) INTO v_confirmed FROM auth.users u WHERE u.id = v_uid;
  IF NOT coalesce(v_confirmed, false) THEN
    RAISE EXCEPTION 'email_unconfirmed' USING ERRCODE = 'SW007';
  END IF;

  -- 2. limite de pedidos Pending por cliente (serializado: dos envios simultaneos no lo saltan)
  PERFORM pg_advisory_xact_lock(hashtext('store_order:' || v_cust_id::text));
  SELECT count(*) INTO v_pending
    FROM public.orders o
   WHERE o.customer_id = v_cust_id AND o.origin = 'web' AND o.status = 'Pending';
  IF v_pending >= c_max_pending THEN
    RAISE EXCEPTION 'too_many_pending' USING ERRCODE = 'SW006';
  END IF;

  -- 3. estructura del payload (solo se leen product_key y quantity; el resto se ignora)
  IF p_items IS NULL OR jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'invalid_items' USING ERRCODE = 'SW005';
  END IF;
  v_len := jsonb_array_length(p_items);
  IF v_len = 0 THEN
    RAISE EXCEPTION 'invalid_items' USING ERRCODE = 'SW005';
  END IF;
  IF v_len > c_max_items THEN
    RAISE EXCEPTION 'too_many_items' USING ERRCODE = 'SW004';
  END IF;

  FOR i IN 0 .. v_len - 1 LOOP
    v_el := p_items -> i;
    IF jsonb_typeof(v_el) IS DISTINCT FROM 'object'
       OR jsonb_typeof(v_el -> 'product_key') IS DISTINCT FROM 'string'
       OR btrim(v_el ->> 'product_key') = '' THEN
      RAISE EXCEPTION 'invalid_items' USING ERRCODE = 'SW005';
    END IF;
    v_key := lower(btrim(v_el ->> 'product_key'));
    IF v_key = ANY (v_req_keys) THEN
      RAISE EXCEPTION 'invalid_items' USING ERRCODE = 'SW005';
    END IF;

    IF jsonb_typeof(v_el -> 'quantity') IS DISTINCT FROM 'number' THEN
      RAISE EXCEPTION 'invalid_quantity' USING ERRCODE = 'SW003';
    END IF;
    v_qty_num := (v_el ->> 'quantity')::numeric;
    IF v_qty_num <> trunc(v_qty_num) OR v_qty_num < 1 OR v_qty_num > c_max_qty THEN
      RAISE EXCEPTION 'invalid_quantity' USING ERRCODE = 'SW003';
    END IF;

    v_req_keys := v_req_keys || v_key;
    v_req_qtys := v_req_qtys || v_qty_num::int;
  END LOOP;

  -- 4. reparto FIFO por lotes y precio del servidor
  FOR i IN 1 .. cardinality(v_req_keys) LOOP
    v_remaining := v_req_qtys[i];

    FOR v_lot IN
      SELECT p.id, p.price, floor(p.available_quantity)::bigint AS avail
        FROM public.products p
       WHERE p.tenant_id = v_tenant
         AND p.status = 'active'
         AND p.price > 0
         AND p.available_quantity >= 1
         AND md5(lower(p.name) || '|' || coalesce(p.caliber, '') || '|' || coalesce(p.quality, '')) = v_req_keys[i]
       ORDER BY p.entry_date NULLS LAST, p.created_at, p.id
    LOOP
      v_take := least(v_remaining, v_lot.avail);
      v_pids   := v_pids   || v_lot.id;
      v_qtys   := v_qtys   || v_take::int;
      v_prices := v_prices || v_lot.price;
      v_subtotal := v_subtotal + v_take * v_lot.price;
      v_remaining := v_remaining - v_take;
      EXIT WHEN v_remaining = 0;
    END LOOP;

    IF v_remaining > 0 THEN
      SELECT p.name INTO v_name
        FROM public.products p
       WHERE p.tenant_id = v_tenant
         AND p.status = 'active'
         AND md5(lower(p.name) || '|' || coalesce(p.caliber, '') || '|' || coalesce(p.quality, '')) = v_req_keys[i]
       ORDER BY p.entry_date NULLS LAST, p.created_at, p.id
       LIMIT 1;

      IF v_name IS NULL THEN
        -- no existe (o esta inactivo / es de otro tenant) para este cliente
        RAISE EXCEPTION 'product_unavailable' USING ERRCODE = 'SW002';
      END IF;

      -- stock total del grupo menor al pedido: rechaza TODO el pedido sin revelar cantidades
      RAISE EXCEPTION 'No hay suficiente disponibilidad de %, probá con una cantidad menor', v_name
        USING ERRCODE = 'SW001', DETAIL = v_name;
    END IF;
  END LOOP;

  -- 5. todo validado: recien ahora se consume un numero de pedido (los rechazos no tocan la secuencia)
  v_number := 'PED-' || to_char(now() AT TIME ZONE 'UTC', 'YYYYMMDD') || '-'
              || lpad(nextval('public.order_number_seq')::text, 4, '0');
  v_notes := nullif(left(btrim(coalesce(p_notes, '')), c_max_notes), '');

  INSERT INTO public.orders
    (tenant_id, customer_id, seller_id, status, origin, order_number, subtotal, discount_amount, total_amount, notes)
  VALUES
    (v_tenant, v_cust_id, NULL, 'Pending', 'web', v_number, v_subtotal, 0, v_subtotal, v_notes)
  RETURNING id INTO v_order;

  -- un order_items por lote; el trigger de stock NO descuenta (el pedido no esta Approved)
  INSERT INTO public.order_items (order_id, product_id, quantity, unit_price, total_price)
  SELECT v_order, x.pid, x.q, x.pr, x.q * x.pr
    FROM unnest(v_pids, v_qtys, v_prices) AS x(pid, q, pr);

  RETURN QUERY SELECT v_order, v_number, v_subtotal;
END;
$$;

REVOKE ALL ON FUNCTION public.store_create_order(jsonb, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.store_create_order(jsonb, text) TO authenticated;

DROP FUNCTION IF EXISTS public.store_place_order_internal(uuid, uuid, jsonb, text, text);

-- ---- texto EXACTO de D1.2 (20261215090000:259-321)
CREATE OR REPLACE FUNCTION public.list_pending_web_orders()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  c_limit CONSTANT int := 200;
  v_tenant uuid;
BEGIN
  v_tenant := public.assert_internal_user();
  IF NOT public.has_permission('pedidos', 'approve') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object(
             'id',           w.id,
             'order_number', w.order_number,
             'created_at',   w.created_at,
             'notes',        w.notes,
             'subtotal',     w.subtotal,
             'total_amount', w.total_amount,
             'customer', jsonb_build_object(
                'id',            c.id,
                'name',          coalesce(c.contact_name, c.business_name),
                'business_name', c.business_name,
                'phone',         c.phone,
                'email',         c.email,
                'address',       c.address,
                'department',    c.department,
                'municipality',  c.municipality),
             'items', coalesce((
                SELECT jsonb_agg(jsonb_build_object(
                         'id',                 oi.id,
                         'product_id',         oi.product_id,
                         'name',               p.name,
                         'caliber',            p.caliber,
                         'quality',            p.quality,
                         'lot',                p.shipment_number,
                         'quantity',           oi.quantity,
                         'unit_price',         oi.unit_price,
                         'total_price',        oi.total_price,
                         'available_quantity', p.available_quantity)
                       ORDER BY lower(p.name), p.entry_date NULLS LAST, p.created_at, oi.id)
                  FROM public.order_items oi
                  JOIN public.products p ON p.id = oi.product_id
                 WHERE oi.order_id = w.id), '[]'::jsonb))
           ORDER BY w.created_at, w.order_number)
      FROM (SELECT o.id, o.order_number, o.created_at, o.notes, o.subtotal, o.total_amount, o.customer_id
              FROM public.orders o
             WHERE o.tenant_id = v_tenant AND o.origin = 'web' AND o.status = 'Pending'
             ORDER BY o.created_at, o.order_number
             LIMIT c_limit) w
      JOIN public.customers c ON c.id = w.customer_id
  ), '[]'::jsonb);
END;
$$;

REVOKE ALL ON FUNCTION public.list_pending_web_orders() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.list_pending_web_orders() TO authenticated;

DO $verify$
DECLARE
  v_n int;
BEGIN
  SELECT count(*) INTO v_n FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
   WHERE ns.nspname = 'public' AND p.proname = 'store_create_order';
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'E1b DOWN VERIFY FAIL: store_create_order debe existir una sola vez (hay %)', v_n;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
                  WHERE ns.nspname = 'public' AND p.proname = 'store_create_order'
                    AND pg_get_function_arguments(p.oid) = 'p_items jsonb, p_notes text DEFAULT NULL::text'
                    AND p.prosecdef AND p.prosrc NOT ILIKE '%store_place_order_internal%'
                    AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
                    AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
                    AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE')) THEN
    RAISE EXCEPTION 'E1b DOWN VERIFY FAIL: store_create_order no volvio a la version de C1 (2 argumentos, DEFINER, solo authenticated)';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
              WHERE ns.nspname = 'public' AND p.proname IN ('store_place_order_internal', 'store_create_guest_order')) THEN
    RAISE EXCEPTION 'E1b DOWN VERIFY FAIL: quedan funciones de E1b';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
                  WHERE ns.nspname = 'public' AND p.proname = 'list_pending_web_orders'
                    AND p.prosrc NOT ILIKE '%channel%' AND p.prosrc NOT ILIKE '%c.source%'
                    AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
                    AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')) THEN
    RAISE EXCEPTION 'E1b DOWN VERIFY FAIL: list_pending_web_orders no volvio a la version de D1.2';
  END IF;
END
$verify$;

COMMIT;
