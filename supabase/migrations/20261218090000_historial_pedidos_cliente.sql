-- =============================================================================
-- Historial completo de pedidos del cliente (change historial-y-repetir-pedidos, slice S1)
--
-- Que hace
--   1. store_product_key(name, caliber, quality): helper IMMUTABLE con la formula EXACTA y
--      vigente de product_key (sin trim ni unaccent). Un solo lugar para derivar la clave en
--      el historial y en la futura consulta batch. NO reescribe store_catalog_groups ni
--      store_place_order_internal (hot path): un DO-block verifica que su texto siga usando la
--      misma expresion y que helper = formula inline sobre TODOS los products.
--   2. store_list_my_orders(): DROP + CREATE con columnas nuevas. Cambia la firma de
--      TABLE(order_number, status, total_amount, created_at, items, rejection_reason) a
--      TABLE(order_id, order_number, status, customer_status, awaiting_confirmation,
--             total_amount, created_at, items, rejection_reason).
--        * Ya NO filtra origin = 'web': lista tambien los pedidos creados por staff.
--          Excluye Draft. LIMIT 100.
--        * customer_status mapeado en el servidor: Pending/Approved -> received;
--          'In Preparation' -> in_preparation; Delivered -> delivered; Cancelled -> cancelled;
--          cualquier otro -> NULL (el front lo muestra como "unknown").
--        * awaiting_confirmation = pedido WEB en Pending (el interno Pending no es "a confirmar").
--        * items agrupados por store_product_key(...) e incluyen product_key.
--        * rejection_reason solo para pedidos WEB Cancelled. Nunca devuelve notas, vendedor ni
--          descuentos.
--        * `status` (crudo) se CONSERVA para que el front viejo siga funcionando mientras se
--          despliega (migracion y front salen en el mismo push, pero hay cache/pestanas viejas).
--
-- Seguridad: SECURITY DEFINER + search_path fijo; mismas guardas que antes (42501 sin sesion o
-- personal interno); REVOKE de PUBLIC/anon/service_role y GRANT solo a authenticated.
--
-- No modifica datos existentes (ni pedidos ni clientes). Idempotente: CREATE OR REPLACE para el
-- helper; DROP IF EXISTS + CREATE para la RPC (la firma cambia).
--
-- Rollback: supabase/rollback/20261218090000_historial_pedidos_cliente.down.sql
-- (si S2 ya esta desplegado, revertir S2 antes: el front de S2 depende de product_key).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Helper de product_key
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.store_product_key(p_name text, p_caliber text, p_quality text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = public, pg_temp
AS $$
  SELECT md5(lower(p_name) || '|' || coalesce(p_caliber, '') || '|' || coalesce(p_quality, ''))
$$;

REVOKE ALL ON FUNCTION public.store_product_key(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.store_product_key(text, text, text) TO anon, authenticated;

-- -----------------------------------------------------------------------------
-- 2. store_list_my_orders con historial completo
-- -----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.store_list_my_orders();

CREATE FUNCTION public.store_list_my_orders()
RETURNS TABLE(order_id uuid, order_number text, status text, customer_status text, awaiting_confirmation boolean,
              total_amount numeric, created_at timestamptz, items jsonb, rejection_reason text)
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
  SELECT o.id,
         o.order_number,
         o.status,
         CASE
           WHEN o.status IN ('Pending', 'Approved') THEN 'received'
           WHEN o.status = 'In Preparation'         THEN 'in_preparation'
           WHEN o.status = 'Delivered'              THEN 'delivered'
           WHEN o.status = 'Cancelled'              THEN 'cancelled'
           ELSE NULL
         END,
         (o.origin = 'web' AND o.status = 'Pending'),
         o.total_amount,
         o.created_at,
         coalesce((
           SELECT jsonb_agg(jsonb_build_object(
                    'product_key', g.product_key,
                    'name',        g.name,
                    'caliber',     g.caliber,
                    'quality',     g.quality,
                    'quantity',    g.qty,
                    'unit_price',  round(g.total / nullif(g.qty, 0), 2),
                    'total_price', g.total)
                  ORDER BY lower(g.name), g.caliber, g.quality)
             FROM (
               SELECT public.store_product_key(p.name, p.caliber, p.quality) AS product_key,
                      min(p.name) AS name, min(p.caliber) AS caliber, min(p.quality) AS quality,
                      sum(oi.quantity)::int AS qty, sum(oi.total_price) AS total
                 FROM public.order_items oi
                 JOIN public.products p ON p.id = oi.product_id
                WHERE oi.order_id = o.id
                GROUP BY public.store_product_key(p.name, p.caliber, p.quality)
             ) g
         ), '[]'::jsonb),
         -- solo un pedido WEB rechazado lleva motivo; el cliente nunca ve notas internas
         CASE WHEN o.origin = 'web' AND o.status = 'Cancelled' THEN o.rejection_reason END
    FROM public.orders o
   WHERE o.customer_id = v_cust_id AND o.status <> 'Draft'
   ORDER BY o.created_at DESC, o.order_number DESC
   LIMIT 100;
END;
$$;

REVOKE ALL ON FUNCTION public.store_list_my_orders() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.store_list_my_orders() TO authenticated;

-- >>> AUTOVERIFICACION

-- -----------------------------------------------------------------------------
-- AUTOVERIFICACION A: catalogo (firmas, privilegios, texto, equivalencia del helper)
-- -----------------------------------------------------------------------------
DO $verify_catalog$
DECLARE
  v_src  text;
  v_n    int;
  c_expr CONSTANT text := replace('md5(lower(p.name) || ''|'' || coalesce(p.caliber, '''') || ''|'' || coalesce(p.quality, ''''))', ' ', '');
  r      record;
BEGIN
  -- helper: existe una vez, IMMUTABLE, con search_path fijo, ejecutable por anon y authenticated
  SELECT count(*) INTO v_n
    FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
   WHERE ns.nspname = 'public' AND p.proname = 'store_product_key';
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'S1 VERIFY FAIL: store_product_key debe existir exactamente una vez (hay %)', v_n;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
     WHERE ns.nspname = 'public' AND p.proname = 'store_product_key'
       AND pg_get_function_arguments(p.oid) = 'p_name text, p_caliber text, p_quality text'
       AND pg_get_function_result(p.oid) = 'text'
       AND p.provolatile = 'i'
       AND p.proconfig IS NOT NULL
       AND EXISTS (SELECT 1 FROM unnest(p.proconfig) c WHERE c ILIKE 'search_path=%public%pg_temp%')
  ) THEN
    RAISE EXCEPTION 'S1 VERIFY FAIL: store_product_key no es IMMUTABLE con search_path fijo y la firma esperada';
  END IF;
  IF NOT has_function_privilege('anon', 'public.store_product_key(text, text, text)'::regprocedure, 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.store_product_key(text, text, text)'::regprocedure, 'EXECUTE') THEN
    RAISE EXCEPTION 'S1 VERIFY FAIL: store_product_key debe ser ejecutable por anon y authenticated';
  END IF;

  -- helper = formula inline sobre TODOS los productos (D1: la formula no cambia)
  SELECT count(*) INTO v_n
    FROM public.products p
   WHERE public.store_product_key(p.name, p.caliber, p.quality)
         IS DISTINCT FROM md5(lower(p.name) || '|' || coalesce(p.caliber, '') || '|' || coalesce(p.quality, ''));
  IF v_n <> 0 THEN
    RAISE EXCEPTION 'S1 VERIFY FAIL: store_product_key difiere de la formula inline en % producto(s)', v_n;
  END IF;

  -- los consumidores existentes siguen usando la MISMA expresion (si alguien la cambia, la clave se rompe)
  FOR r IN SELECT p.proname, p.prosrc FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
            WHERE ns.nspname = 'public' AND p.proname IN ('store_catalog_groups', 'store_place_order_internal')
  LOOP
    IF position(c_expr IN replace(r.prosrc, ' ', '')) = 0 THEN
      RAISE EXCEPTION 'S1 VERIFY FAIL: % ya no contiene la expresion literal de product_key; revisar el helper', r.proname;
    END IF;
  END LOOP;

  -- store_list_my_orders: firma/retorno exactos, DEFINER, STABLE, search_path fijo
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
     WHERE ns.nspname = 'public' AND p.proname = 'store_list_my_orders'
       AND pg_get_function_arguments(p.oid) = ''
       AND pg_get_function_result(p.oid) =
           'TABLE(order_id uuid, order_number text, status text, customer_status text, awaiting_confirmation boolean, total_amount numeric, created_at timestamp with time zone, items jsonb, rejection_reason text)'
       AND p.prosecdef AND p.provolatile = 's'
       AND EXISTS (SELECT 1 FROM unnest(p.proconfig) c WHERE c ILIKE 'search_path=%public%pg_temp%')
  ) THEN
    RAISE EXCEPTION 'S1 VERIFY FAIL: store_list_my_orders no tiene la firma nueva o perdio SECURITY DEFINER/STABLE/search_path';
  END IF;
  IF (SELECT count(*) FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
       WHERE ns.nspname = 'public' AND p.proname = 'store_list_my_orders') <> 1 THEN
    RAISE EXCEPTION 'S1 VERIFY FAIL: store_list_my_orders debe existir exactamente una vez (sin sobrecargas)';
  END IF;

  -- privilegios: solo authenticated
  IF EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace,
           LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
     WHERE ns.nspname = 'public' AND p.proname = 'store_list_my_orders' AND a.privilege_type = 'EXECUTE'
       AND (a.grantee = 0 OR a.grantee IN (SELECT oid FROM pg_roles WHERE rolname IN ('anon', 'service_role')))
  ) OR NOT has_function_privilege('authenticated', 'public.store_list_my_orders()'::regprocedure, 'EXECUTE') THEN
    RAISE EXCEPTION 'S1 VERIFY FAIL: privilegios de store_list_my_orders (solo authenticated con EXECUTE)';
  END IF;

  -- texto: sin el filtro viejo por origin web, sin Draft, con LIMIT 100, items por helper,
  -- y nunca notas ni vendedor
  SELECT p.prosrc INTO v_src FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
   WHERE ns.nspname = 'public' AND p.proname = 'store_list_my_orders';
  IF v_src ~* 'customer_id\s*=\s*v_cust_id\s+AND\s+o\.origin\s*=\s*''web''' THEN
    RAISE EXCEPTION 'S1 VERIFY FAIL: store_list_my_orders sigue filtrando por origin = web (debe listar tambien pedidos de staff)';
  END IF;
  IF v_src !~* 'o\.status\s*<>\s*''Draft''' OR v_src !~* 'LIMIT\s+100' OR v_src !~* 'store_product_key' THEN
    RAISE EXCEPTION 'S1 VERIFY FAIL: store_list_my_orders debe excluir Draft, limitar a 100 y agrupar con store_product_key';
  END IF;
  IF v_src ~* '\ynotes\y' OR v_src ~* 'seller' OR v_src ~* 'discount' THEN
    RAISE EXCEPTION 'S1 VERIFY FAIL: store_list_my_orders no debe tocar notas, vendedor ni descuentos';
  END IF;
  IF v_src ~* 'user_metadata' OR v_src ~* 'app_metadata' THEN
    RAISE EXCEPTION 'S1 VERIFY FAIL: store_list_my_orders lee metadata del JWT directamente';
  END IF;
END
$verify_catalog$;

-- -----------------------------------------------------------------------------
-- AUTOVERIFICACION B: comportamiento (JWT simulados + SET LOCAL ROLE; todo se deshace)
-- Si no se pueden crear los fixtures (p. ej. auth.users no es escribible) se omite con NOTICE,
-- igual que las migraciones anteriores; una asercion que falle SI aborta la migracion.
-- -----------------------------------------------------------------------------
DO $verify_behavior$
DECLARE
  v_stamp text := 'zzs1-' || substr(gen_random_uuid()::text, 1, 8);
  v_ready boolean := false;
  v_fail  text := '';
  v_res   jsonb;
  v_row   jsonb;
  v_state text;
  tA uuid := gen_random_uuid();
  uC uuid := gen_random_uuid();   -- cliente de la prueba
  uO uuid := gen_random_uuid();   -- otro cliente (mismo tenant)
  cC uuid; cO uuid;
  uS uuid;                        -- un vendedor real (o NULL)
  o1 uuid; o2 uuid; o3 uuid; o4 uuid; o5 uuid; o6 uuid; o7 uuid; o8 uuid;
  pM1 uuid; pM2 uuid; pP uuid;
  kM text := md5(lower('ZZ Manzana') || '|C1|Q1');
  jC text;
  v_keys text[];
BEGIN
  BEGIN  -- sub-bloque revertible (centinela ZZ001)
    INSERT INTO public.tenants (id, name) VALUES (tA, v_stamp || ' A');
    UPDATE public.tenants SET store_enabled = false WHERE store_enabled;  -- evita que handle_new_user cree customers

    BEGIN
      INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, email_confirmed_at)
      VALUES
        (uC, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v_stamp || '-c@test.invalid', '', '{}'::jsonb, '{}'::jsonb, now(), now(), now()),
        (uO, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v_stamp || '-o@test.invalid', '', '{}'::jsonb, '{}'::jsonb, now(), now(), now());

      DELETE FROM public.customers WHERE auth_user_id IN (uC, uO);
      INSERT INTO public.customers (tenant_id, auth_user_id, email, business_name, contact_name, status)
      VALUES (tA, uC, v_stamp || '-c@test.invalid', 'Cliente C', 'Cliente C', 'activo'),
             (tA, uO, v_stamp || '-o@test.invalid', 'Cliente O', 'Cliente O', 'activo');
      SELECT id INTO cC FROM public.customers WHERE auth_user_id = uC;
      SELECT id INTO cO FROM public.customers WHERE auth_user_id = uO;

      SELECT p.id INTO uS FROM public.user_profiles p WHERE coalesce(p.is_active, true) ORDER BY p.created_at NULLS LAST LIMIT 1;

      -- dos lotes de la misma key (mayusculas distintas) + otro producto
      INSERT INTO public.products (tenant_id, name, brand, caliber, quality, shipment_number, available_quantity, price, status, entry_date, created_at)
      VALUES (tA, 'ZZ Manzana', 'ZZ', 'C1', 'Q1', 'ZZ-S1-A', 50, 10.00, 'active', DATE '2026-01-01', now() - interval '9 days'),
             (tA, 'ZZ MANZANA', 'ZZ', 'C1', 'Q1', 'ZZ-S1-B', 50, 12.00, 'active', DATE '2026-02-01', now() - interval '8 days'),
             (tA, 'ZZ Pera',    'ZZ', 'C2', 'Q1', 'ZZ-S1-C', 50,  5.00, 'active', DATE '2026-01-01', now() - interval '7 days');
      SELECT id INTO pM1 FROM public.products WHERE tenant_id = tA AND shipment_number = 'ZZ-S1-A';
      SELECT id INTO pM2 FROM public.products WHERE tenant_id = tA AND shipment_number = 'ZZ-S1-B';
      SELECT id INTO pP  FROM public.products WHERE tenant_id = tA AND shipment_number = 'ZZ-S1-C';

      -- pedidos del cliente C (created_at escalonado: o1 el mas reciente)
      INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, origin, subtotal, total_amount, notes, created_at)
      VALUES (tA, v_stamp || '-1', cC, NULL, 'Pending',        'web',     54, 54, 'NOTA INTERNA ZZ web',      now() - interval '1 day')
      RETURNING id INTO o1;
      INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, origin, subtotal, total_amount, notes, created_at)
      VALUES (tA, v_stamp || '-2', cC, uS, 'Approved',         'interno', 10, 10, 'NOTA INTERNA ZZ interno',  now() - interval '2 days')
      RETURNING id INTO o2;
      INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, origin, subtotal, total_amount, notes, created_at)
      VALUES (tA, v_stamp || '-3', cC, uS, 'In Preparation',   'interno', 10, 10, NULL,                       now() - interval '3 days')
      RETURNING id INTO o3;
      INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, origin, subtotal, total_amount, notes, created_at)
      VALUES (tA, v_stamp || '-4', cC, uS, 'Draft',            'interno', 10, 10, NULL,                       now() - interval '4 days')
      RETURNING id INTO o4;
      INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, origin, subtotal, total_amount, notes, rejection_reason, created_at)
      VALUES (tA, v_stamp || '-5', cC, uS, 'Cancelled',        'interno', 10, 10, NULL, 'MOTIVO INTERNO ZZ',  now() - interval '5 days')
      RETURNING id INTO o5;
      INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, origin, subtotal, total_amount, notes, rejection_reason, created_at)
      VALUES (tA, v_stamp || '-6', cC, NULL, 'Cancelled',      'web',     10, 10, NULL, 'Sin stock ZZ',       now() - interval '6 days')
      RETURNING id INTO o6;
      INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, origin, subtotal, total_amount, notes, created_at)
      VALUES (tA, v_stamp || '-7', cC, uS, 'Delivered',        'interno', 10, 10, NULL,                       now() - interval '7 days')
      RETURNING id INTO o7;
      -- pedido de OTRO cliente: no debe aparecer
      INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, origin, subtotal, total_amount, notes, created_at)
      VALUES (tA, v_stamp || '-8', cO, uS, 'Approved',         'interno', 10, 10, NULL,                       now() - interval '1 day')
      RETURNING id INTO o8;

      -- o1: 3 unidades del lote A + 2 del lote B (misma key, lotes distintos) => un solo item de 5 / 54.00
      INSERT INTO public.order_items (order_id, product_id, quantity, unit_price, total_price)
      VALUES (o1, pM1, 3, 10, 30), (o1, pM2, 2, 12, 24), (o2, pP, 2, 5, 10);

      jC := jsonb_build_object('sub', uC, 'role', 'authenticated')::text;
      v_ready := true;
    EXCEPTION WHEN OTHERS THEN
      RAISE NOTICE 'S1 VERIFY: no se pudieron crear los fixtures (%): se omite el bloque de comportamiento', SQLERRM;
    END;

    IF v_ready THEN
      -- el cliente C llama la RPC
      PERFORM set_config('request.jwt.claims', jC, true);
      EXECUTE 'SET LOCAL ROLE authenticated';
      SELECT coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) INTO v_res FROM public.store_list_my_orders() r;
      RESET ROLE;

      -- cobertura: 6 pedidos de C (Draft y el del otro cliente fuera)
      IF jsonb_array_length(v_res) <> 6 THEN
        v_fail := v_fail || format(E'\n - S1 cantidad: se esperaban 6 pedidos y llegaron %', jsonb_array_length(v_res));
      END IF;
      IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_res) e WHERE e ->> 'order_number' IN (v_stamp || '-4', v_stamp || '-8')) THEN
        v_fail := v_fail || E'\n - S2 aparecio un Draft o un pedido de otro cliente';
      END IF;

      -- orden: mas reciente primero
      IF (SELECT array_agg(e ->> 'order_number' ORDER BY ord) FROM jsonb_array_elements(v_res) WITH ORDINALITY AS t(e, ord))
         IS DISTINCT FROM ARRAY[v_stamp || '-1', v_stamp || '-2', v_stamp || '-3', v_stamp || '-5', v_stamp || '-6', v_stamp || '-7'] THEN
        v_fail := v_fail || E'\n - S3 orden created_at DESC';
      END IF;

      -- mapeo de estados + awaiting + motivo: [orden, customer_status, awaiting, rejection_reason, status crudo]
      FOR v_keys IN
        SELECT ARRAY[v_stamp || '-1', 'received', 'true', '', 'Pending'] UNION ALL
        SELECT ARRAY[v_stamp || '-2', 'received', 'false', '', 'Approved'] UNION ALL
        SELECT ARRAY[v_stamp || '-3', 'in_preparation', 'false', '', 'In Preparation'] UNION ALL
        SELECT ARRAY[v_stamp || '-5', 'cancelled', 'false', '', 'Cancelled'] UNION ALL
        SELECT ARRAY[v_stamp || '-6', 'cancelled', 'false', 'Sin stock ZZ', 'Cancelled'] UNION ALL
        SELECT ARRAY[v_stamp || '-7', 'delivered', 'false', '', 'Delivered']
      LOOP
        SELECT e INTO v_row FROM jsonb_array_elements(v_res) e WHERE e ->> 'order_number' = v_keys[1];
        IF v_row IS NULL
           OR v_row ->> 'customer_status' IS DISTINCT FROM v_keys[2]
           OR (v_row ->> 'awaiting_confirmation')::boolean IS DISTINCT FROM v_keys[3]::boolean
           OR coalesce(v_row ->> 'rejection_reason', '') IS DISTINCT FROM v_keys[4]
           OR v_row ->> 'status' IS DISTINCT FROM v_keys[5] THEN
          v_fail := v_fail || format(E'\n - S4 mapeo %s: %s', v_keys[1], coalesce(v_row::text, 'ausente'));
        END IF;
      END LOOP;

      -- order_id real y columnas exactas
      SELECT e INTO v_row FROM jsonb_array_elements(v_res) e WHERE e ->> 'order_number' = v_stamp || '-1';
      IF (v_row ->> 'order_id')::uuid IS DISTINCT FROM o1 THEN
        v_fail := v_fail || E'\n - S5 order_id no coincide con el pedido';
      END IF;
      IF (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(v_row) k)
         IS DISTINCT FROM ARRAY['awaiting_confirmation', 'created_at', 'customer_status', 'items', 'order_id', 'order_number', 'rejection_reason', 'status', 'total_amount'] THEN
        v_fail := v_fail || E'\n - S6 columnas de la respuesta fuera de contrato';
      END IF;

      -- items: lotes distintos con la misma key se agrupan; product_key = helper = formula del catalogo
      IF jsonb_array_length(v_row -> 'items') <> 1
         OR (v_row -> 'items' -> 0 ->> 'quantity')::int <> 5
         OR (v_row -> 'items' -> 0 ->> 'total_price')::numeric <> 54.00
         OR (v_row -> 'items' -> 0 ->> 'unit_price')::numeric <> 10.80
         OR v_row -> 'items' -> 0 ->> 'product_key' IS DISTINCT FROM kM
         OR v_row -> 'items' -> 0 ->> 'product_key' IS DISTINCT FROM public.store_product_key('ZZ Manzana', 'C1', 'Q1') THEN
        v_fail := v_fail || format(E'\n - S7 items agrupados por key: %s', v_row -> 'items');
      END IF;
      IF (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(v_row -> 'items' -> 0) k)
         IS DISTINCT FROM ARRAY['caliber', 'name', 'product_key', 'quality', 'quantity', 'total_price', 'unit_price'] THEN
        v_fail := v_fail || E'\n - S8 llaves de items fuera de contrato';
      END IF;

      -- privacidad: ni notas internas ni el motivo de un pedido interno
      IF v_res::text ILIKE '%NOTA INTERNA%' OR v_res::text ILIKE '%MOTIVO INTERNO%' OR v_res::text ILIKE '%seller%' THEN
        v_fail := v_fail || E'\n - S9 la respuesta filtra notas internas, motivo interno o vendedor';
      END IF;

      -- el otro cliente solo ve lo suyo
      PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', uO, 'role', 'authenticated')::text, true);
      EXECUTE 'SET LOCAL ROLE authenticated';
      SELECT coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) INTO v_res FROM public.store_list_my_orders() r;
      RESET ROLE;
      IF jsonb_array_length(v_res) <> 1 OR v_res -> 0 ->> 'order_number' IS DISTINCT FROM v_stamp || '-8' THEN
        v_fail := v_fail || format(E'\n - S10 aislamiento: el otro cliente ve %s', v_res);
      END IF;

      -- anon: 42501
      v_state := 'OK';
      BEGIN
        PERFORM set_config('request.jwt.claims', '{"role": "anon"}', true);
        EXECUTE 'SET LOCAL ROLE anon';
        PERFORM 1 FROM public.store_list_my_orders();
      EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
      END;
      RESET ROLE;
      IF v_state IS DISTINCT FROM '42501' THEN
        v_fail := v_fail || format(E'\n - S11 anon debia recibir 42501 y recibio %s', v_state);
      END IF;
    END IF;

    RAISE EXCEPTION 's1_sentinel' USING ERRCODE = 'ZZ001';
  EXCEPTION WHEN SQLSTATE 'ZZ001' THEN
    NULL;  -- esperado: fixtures, GUCs y rol deshechos
  END;

  PERFORM set_config('request.jwt.claims', '', true);

  IF v_fail <> '' THEN
    RAISE EXCEPTION E'S1 VERIFY FAIL (comportamiento):%', v_fail;
  END IF;
END
$verify_behavior$;
