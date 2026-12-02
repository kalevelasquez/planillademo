-- =============================================================================
-- Dashboard: "Ventas del Dia" cuenta SOLO ventas confirmadas (D2 / QA, decision A)
--
-- PROBLEMA
--   get_dashboard_metrics contaba como venta todo pedido != 'Draft' (y get_sales_trend todo lo que no
--   fuera Draft/Cancelled). Desde que la tienda web crea pedidos 'Pending' (C1) y se pueden rechazar
--   ('Cancelled', D1), ambos inflaban las ventas, el conteo de pedidos, el top de productos / clientes
--   y la tendencia.
--
-- REGLA
--   Una venta es un pedido en estado  Approved | In Preparation | Delivered.
--   Pending, Cancelled y Draft NO son ventas.
--
-- QUE CAMBIA (solo el filtro de estado; firma, SECURITY DEFINER, search_path, GRANTs y el resto del
-- cuerpo son identicos a 20261129090000_blindar_rpcs_definer.sql):
--   get_dashboard_metrics: ventas y pedidos de hoy, ventas y pedidos de ayer (la comparativa usa la misma
--                          regla en ambos periodos), top 5 productos y top 5 clientes de hoy.
--   get_sales_trend:       serie de ventas diaria (periodo actual y espejo).
-- QUE NO CAMBIA
--   pending_orders (snapshot de pedidos Approved / In Preparation por despachar) conserva su significado.
--   get_report_sellers / get_report_products / get_report_customers (siguen con NOT IN
--   ('borrador','cancelado','Draft','Cancelled'), es decir incluyen Pending): candidatos a la misma regla,
--   decision pendiente.
--
-- AUTOVERIFICACION (cualquier fallo => RAISE EXCEPTION => rollback total)
--   A. catalogo: firma, SECURITY DEFINER, search_path, privilegios, filtro nuevo en el cuerpo
--   B. comportamiento con fixtures (todo se deshace): Pending/Cancelled/Draft no cuentan,
--      Approved/In Preparation/Delivered si; comparativa con la misma regla; pending_orders intacto;
--      top productos/clientes; tendencia.
--
-- Rollback: supabase/rollback/20261216090000_dashboard_ventas_solo_confirmadas.down.sql
-- Requiere: 20261129090000_blindar_rpcs_definer.sql (version vigente de ambas funciones)
-- =============================================================================

BEGIN;

-- >>> IMPLEMENTACION

CREATE OR REPLACE FUNCTION public.get_dashboard_metrics(
    p_tenant_id UUID,
    p_user_id UUID,
    p_roles TEXT[],
    p_start_today TIMESTAMPTZ,
    p_end_today TIMESTAMPTZ,
    p_start_yesterday TIMESTAMPTZ,
    p_end_yesterday TIMESTAMPTZ
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_tenant UUID;
    v_uid UUID := auth.uid();
    v_is_admin BOOLEAN;
    v_t_sales NUMERIC := 0; v_t_count INT := 0;
    v_y_sales NUMERIC := 0; v_y_count INT := 0;
    v_pending INT := 0;
    v_top_prod JSONB; v_top_cust JSONB;
BEGIN
    v_tenant := public.assert_internal_user(p_tenant_id);
    v_is_admin := ('admin' = ANY(public.get_auth_roles())) OR ('supervisor' = ANY(public.get_auth_roles()));

    -- 1. Metricas de Hoy (solo ventas confirmadas: Approved / In Preparation / Delivered)
    SELECT COALESCE(SUM(total_amount), 0), COUNT(id)
    INTO v_t_sales, v_t_count
    FROM public.orders
    WHERE tenant_id = v_tenant AND created_at BETWEEN p_start_today AND p_end_today
      AND status IN ('Approved', 'In Preparation', 'Delivered') AND (v_is_admin OR seller_id = v_uid);

    -- 2. Metricas de Ayer (Comparativa)
    SELECT COALESCE(SUM(total_amount), 0), COUNT(id)
    INTO v_y_sales, v_y_count
    FROM public.orders
    WHERE tenant_id = v_tenant AND created_at BETWEEN p_start_yesterday AND p_end_yesterday
      AND status IN ('Approved', 'In Preparation', 'Delivered') AND (v_is_admin OR seller_id = v_uid);

    -- 3. Pedidos Pendientes (Snapshot actual)
    SELECT COUNT(id) INTO v_pending FROM public.orders
    WHERE tenant_id = v_tenant AND status IN ('Approved', 'In Preparation')
      AND (v_is_admin OR seller_id = v_uid);

    -- 4. Top 5 Productos Hoy
    SELECT jsonb_agg(t) INTO v_top_prod FROM (
        SELECT p.name, SUM(oi.quantity) as quantity, SUM(oi.total_price) as total
        FROM public.order_items oi
        JOIN public.products p ON oi.product_id = p.id
        JOIN public.orders o ON oi.order_id = o.id
        WHERE o.tenant_id = v_tenant AND o.created_at BETWEEN p_start_today AND p_end_today
          AND o.status IN ('Approved', 'In Preparation', 'Delivered') AND (v_is_admin OR o.seller_id = v_uid)
        GROUP BY p.name ORDER BY total DESC LIMIT 5
    ) t;

    -- 5. Top 5 Clientes Hoy
    SELECT jsonb_agg(t) INTO v_top_cust FROM (
        SELECT c.business_name as name, SUM(o.total_amount) as total, COUNT(o.id) as orders_count
        FROM public.orders o
        JOIN public.customers c ON o.customer_id = c.id
        WHERE o.tenant_id = v_tenant AND o.created_at BETWEEN p_start_today AND p_end_today
          AND o.status IN ('Approved', 'In Preparation', 'Delivered') AND (v_is_admin OR o.seller_id = v_uid)
        GROUP BY c.business_name ORDER BY total DESC LIMIT 5
    ) t;

    -- 6. Resultado con calculo de tendencia normalizado
    RETURN jsonb_build_object(
        'today', jsonb_build_object(
            'total_sales', v_t_sales,
            'orders_count', v_t_count,
            'pending_orders', v_pending
        ),
        'comparison', jsonb_build_object(
            'previous_sales', v_y_sales,
            'previous_orders', v_y_count,
            'sales_trend', CASE
                WHEN v_y_sales = 0 THEN (CASE WHEN v_t_sales > 0 THEN 100 ELSE 0 END)
                ELSE ((v_t_sales - v_y_sales) / v_y_sales) * 100
            END,
            'orders_trend', CASE
                WHEN v_y_count = 0 THEN (CASE WHEN v_t_count > 0 THEN 100 ELSE 0 END)
                ELSE ((v_t_count - v_y_count)::numeric / v_y_count) * 100
            END
        ),
        'top_products', COALESCE(v_top_prod, '[]'::jsonb),
        'top_customers', COALESCE(v_top_cust, '[]'::jsonb)
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_sales_trend(
    p_tenant_id UUID,
    p_user_id UUID,
    p_roles TEXT[],
    p_days INT -- Generalmente 7, 30 o 90
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_tenant UUID;
    v_uid UUID := auth.uid();
    v_is_admin BOOLEAN;
    v_timezone TEXT := '-06:00'; -- Zona horaria de El Salvador/Centroamerica
    v_result JSONB;
BEGIN
    v_tenant := public.assert_internal_user(p_tenant_id);
    v_is_admin := ('admin' = ANY(public.get_auth_roles())) OR ('supervisor' = ANY(public.get_auth_roles()));

    WITH RECURSIVE day_series AS (
        -- Generamos la serie de fechas para el periodo actual
        SELECT (CURRENT_DATE AT TIME ZONE v_timezone)::date - (p_days - 1) as day_date, 0 as idx
        UNION ALL
        SELECT (day_date + 1)::date, idx + 1
        FROM day_series
        WHERE idx < (p_days - 1)
    ),
    orders_data AS (
        -- Pedidos de ambos periodos (Actual y Espejo) de una sola vez
        SELECT
            (created_at AT TIME ZONE 'UTC' AT TIME ZONE v_timezone)::date as order_date,
            total_amount
        FROM public.orders
        WHERE tenant_id = v_tenant
          AND status IN ('Approved', 'In Preparation', 'Delivered')
          AND created_at >= (CURRENT_DATE AT TIME ZONE 'UTC' AT TIME ZONE v_timezone)::date - (2 * p_days - 1)
          AND (v_is_admin OR seller_id = v_uid)
    ),
    current_agg AS (
        SELECT order_date, SUM(total_amount) as total
        FROM orders_data
        WHERE order_date >= (CURRENT_DATE AT TIME ZONE 'UTC' AT TIME ZONE v_timezone)::date - (p_days - 1)
        GROUP BY 1
    ),
    previous_agg AS (
        SELECT (order_date + p_days)::date as matching_date, SUM(total_amount) as total
        FROM orders_data
        WHERE order_date < (CURRENT_DATE AT TIME ZONE 'UTC' AT TIME ZONE v_timezone)::date - (p_days - 1)
        GROUP BY 1
    )
    SELECT jsonb_agg(jsonb_build_object(
        'fullDate', ds.day_date::text,
        'label', to_char(ds.day_date, 'DD Mon'), -- Formato ej: "18 Mar"
        'current', COALESCE(ca.total, 0),
        'previous', COALESCE(pa.total, 0)
    )) INTO v_result
    FROM day_series ds
    LEFT JOIN current_agg ca ON ds.day_date = ca.order_date
    LEFT JOIN previous_agg pa ON ds.day_date = pa.matching_date;

    RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.get_dashboard_metrics(UUID, UUID, TEXT[], TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_sales_trend(UUID, UUID, TEXT[], INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_dashboard_metrics(UUID, UUID, TEXT[], TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_sales_trend(UUID, UUID, TEXT[], INT) TO authenticated, service_role;

-- >>> AUTOVERIFICACION

DO $verify_catalog$
DECLARE
  r record;
  v_src text;
  v_oid oid;
BEGIN
  FOR r IN SELECT * FROM (VALUES
      ('get_dashboard_metrics', 'p_tenant_id uuid, p_user_id uuid, p_roles text[], p_start_today timestamp with time zone, p_end_today timestamp with time zone, p_start_yesterday timestamp with time zone, p_end_yesterday timestamp with time zone', 'jsonb'),
      ('get_sales_trend',       'p_tenant_id uuid, p_user_id uuid, p_roles text[], p_days integer', 'jsonb')
    ) AS t(fname, fargs, fret)
  LOOP
    IF (SELECT count(*) FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
         WHERE ns.nspname = 'public' AND p.proname = r.fname) <> 1 THEN
      RAISE EXCEPTION 'D2-QA VERIFY FAIL: % debe existir exactamente una vez', r.fname;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
       WHERE ns.nspname = 'public' AND p.proname = r.fname
         AND pg_get_function_arguments(p.oid) = r.fargs
         AND pg_get_function_result(p.oid) = r.fret
         AND p.prosecdef
         AND p.proconfig @> ARRAY['search_path=public, pg_temp']
    ) THEN
      RAISE EXCEPTION 'D2-QA VERIFY FAIL: % cambio de firma, retorno, SECURITY DEFINER o search_path', r.fname;
    END IF;
    -- privilegios: sin PUBLIC/anon; authenticated y service_role pueden ejecutar
    v_oid := (SELECT p.oid FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
               WHERE ns.nspname = 'public' AND p.proname = r.fname);
    IF has_function_privilege('anon', v_oid, 'EXECUTE')
       OR has_function_privilege('public', v_oid, 'EXECUTE')
       OR NOT has_function_privilege('authenticated', v_oid, 'EXECUTE')
       OR NOT has_function_privilege('service_role', v_oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'D2-QA VERIFY FAIL: % privilegios EXECUTE incorrectos', r.fname;
    END IF;
  END LOOP;

  SELECT prosrc INTO v_src FROM pg_proc WHERE oid = 'public.get_dashboard_metrics(uuid,uuid,text[],timestamptz,timestamptz,timestamptz,timestamptz)'::regprocedure;
  IF position('status IN (''Approved'', ''In Preparation'', ''Delivered'')' in v_src) = 0 OR position('!= ''Draft''' in v_src) > 0
     OR position('status IN (''Approved'', ''In Preparation'')' in v_src) = 0 THEN
    RAISE EXCEPTION 'D2-QA VERIFY FAIL: get_dashboard_metrics no filtra por ventas confirmadas (o cambio pending_orders)';
  END IF;
  SELECT prosrc INTO v_src FROM pg_proc WHERE oid = 'public.get_sales_trend(uuid,uuid,text[],integer)'::regprocedure;
  IF position('status IN (''Approved'', ''In Preparation'', ''Delivered'')' in v_src) = 0 OR position('NOT IN' in v_src) > 0 THEN
    RAISE EXCEPTION 'D2-QA VERIFY FAIL: get_sales_trend no filtra por ventas confirmadas';
  END IF;
END
$verify_catalog$;

-- -----------------------------------------------------------------------------
-- AUTOVERIFICACION B: comportamiento con fixtures (JWT simulado + SET LOCAL ROLE; todo se deshace)
--   hoy:  Approved 10, In Preparation 20, Delivered 40, Pending web 100, Cancelled web 200,
--         Pending interno 500, Draft 1000
--   ayer: Approved 50, Pending 300, Cancelled 400
--   tendencia (tenant aparte, hace 3 dias): Approved 7, Delivered 3, In Preparation 5,
--         Pending 1000, Cancelled 2000, Draft 4000
-- -----------------------------------------------------------------------------
DO $verify_behavior$
DECLARE
  v_stamp text := 'zzdash-' || substr(gen_random_uuid()::text, 1, 8);
  v_fail  text := '';
  v_ready boolean := false;
  tA uuid := gen_random_uuid();  tT uuid := gen_random_uuid();
  uA uuid := gen_random_uuid();  uT uuid := gen_random_uuid();
  cR uuid;  cP uuid;  cT uuid;
  pP uuid;  pU uuid;
  oAppr uuid; oPendW uuid; oDraft uuid;
  jA text;  jT text;
  v_j jsonb;
  v_sum numeric;
BEGIN
  BEGIN  -- sub-bloque revertible (centinela ZZ001)
    UPDATE public.tenants SET store_enabled = false WHERE store_enabled;   -- handle_new_user no crea customers
    INSERT INTO public.tenants (id, name) VALUES (tA, v_stamp || ' A'), (tT, v_stamp || ' T');

    BEGIN
      INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, email_confirmed_at)
      SELECT x.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v_stamp || '-' || x.tag || '@test.invalid',
             '', '{}'::jsonb, '{}'::jsonb, now(), now(), now()
        FROM (VALUES (uA, 'a'), (uT, 't')) AS x(id, tag);
      INSERT INTO public.user_profiles (id, tenant_id, role, full_name, email, is_active)
      VALUES (uA, tA, ARRAY['admin'], 'ZZ Admin',  v_stamp || '-a@test.invalid', true),
             (uT, tT, ARRAY['admin'], 'ZZ AdminT', v_stamp || '-t@test.invalid', true);
      v_ready := true;
    EXCEPTION WHEN OTHERS THEN
      RAISE NOTICE 'D2-QA VERIFY: no se pudieron crear fixtures de usuarios (%): se omite el bloque de comportamiento', SQLERRM;
    END;

    IF v_ready THEN
      INSERT INTO public.customers (tenant_id, business_name, status) VALUES (tA, 'ZZ Cliente Real', 'activo');
      INSERT INTO public.customers (tenant_id, business_name, status) VALUES (tA, 'ZZ Cliente Pend', 'activo');
      INSERT INTO public.customers (tenant_id, business_name, status) VALUES (tT, 'ZZ Cliente T', 'activo');
      SELECT id INTO cR FROM public.customers WHERE tenant_id = tA AND business_name = 'ZZ Cliente Real';
      SELECT id INTO cP FROM public.customers WHERE tenant_id = tA AND business_name = 'ZZ Cliente Pend';
      SELECT id INTO cT FROM public.customers WHERE tenant_id = tT;

      INSERT INTO public.products (tenant_id, name, brand, caliber, quality, shipment_number, available_quantity, price, status, entry_date, created_at)
      VALUES (tA, 'ZZ Pera', 'ZZ', 'C1', 'Q1', 'ZZD-L1', 1000, 5.00, 'active', DATE '2026-01-01', now() - interval '9 days'),
             (tA, 'ZZ Uva',  'ZZ', 'C2', 'Q1', 'ZZD-L2', 1000, 4.00, 'active', DATE '2026-01-01', now() - interval '8 days');
      SELECT id INTO pP FROM public.products WHERE tenant_id = tA AND shipment_number = 'ZZD-L1';
      SELECT id INTO pU FROM public.products WHERE tenant_id = tA AND shipment_number = 'ZZD-L2';

      jA := jsonb_build_object('sub', uA, 'role', 'authenticated', 'app_metadata', jsonb_build_object('tenant_id', tA, 'roles', jsonb_build_array('admin')))::text;
      jT := jsonb_build_object('sub', uT, 'role', 'authenticated', 'app_metadata', jsonb_build_object('tenant_id', tT, 'roles', jsonb_build_array('admin')))::text;

      -- pedidos como duenio (contexto de confianza). Hoy:
      INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, origin, subtotal, created_at) VALUES
        (tA, v_stamp || '-h1', cR, uA,   'Approved',       'interno',   10.00, now()),
        (tA, v_stamp || '-h2', cR, uA,   'In Preparation', 'interno',   20.00, now()),
        (tA, v_stamp || '-h3', cR, uA,   'Delivered',      'interno',   40.00, now()),
        (tA, v_stamp || '-h4', cP, NULL, 'Pending',        'web',      100.00, now()),
        (tA, v_stamp || '-h5', cP, NULL, 'Cancelled',      'web',      200.00, now()),
        (tA, v_stamp || '-h6', cP, uA,   'Pending',        'interno',  500.00, now()),
        (tA, v_stamp || '-h7', cP, uA,   'Draft',          'interno', 1000.00, now());
      -- ayer (26 h atras, fuera de la ventana de hoy):
      INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, origin, subtotal, created_at) VALUES
        (tA, v_stamp || '-y1', cR, uA,   'Approved',  'interno', 50.00,  now() - interval '26 hours'),
        (tA, v_stamp || '-y2', cP, NULL, 'Pending',   'web',    300.00,  now() - interval '26 hours'),
        (tA, v_stamp || '-y3', cP, NULL, 'Cancelled', 'web',    400.00,  now() - interval '26 hours');
      SELECT id INTO oAppr  FROM public.orders WHERE order_number = v_stamp || '-h1';
      SELECT id INTO oPendW FROM public.orders WHERE order_number = v_stamp || '-h4';
      SELECT id INTO oDraft FROM public.orders WHERE order_number = v_stamp || '-h7';
      INSERT INTO public.order_items (order_id, product_id, quantity, unit_price, total_price) VALUES
        (oAppr,  pP, 2, 5.00,   10.00),     -- confirmada: cuenta
        (oPendW, pU, 25, 4.00, 100.00),     -- pendiente: NO cuenta
        (oDraft, pU, 5,  4.00,  20.00);     -- borrador: NO cuenta

      -- tenant de tendencia (hace 3 dias)
      INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, origin, subtotal, created_at) VALUES
        (tT, v_stamp || '-t1', cT, uT,   'Approved',       'interno',    7.00, now() - interval '3 days'),
        (tT, v_stamp || '-t2', cT, uT,   'Delivered',      'interno',    3.00, now() - interval '3 days'),
        (tT, v_stamp || '-t3', cT, uT,   'In Preparation', 'interno',    5.00, now() - interval '3 days'),
        (tT, v_stamp || '-t4', cT, NULL, 'Pending',        'web',     1000.00, now() - interval '3 days'),
        (tT, v_stamp || '-t5', cT, NULL, 'Cancelled',      'web',     2000.00, now() - interval '3 days'),
        (tT, v_stamp || '-t6', cT, uT,   'Draft',          'interno', 4000.00, now() - interval '3 days');

      -- ================================================================ get_dashboard_metrics (admin de A)
      PERFORM set_config('request.jwt.claims', jA, true);
      SET LOCAL ROLE authenticated;
      v_j := public.get_dashboard_metrics(tA, uA, ARRAY['admin'], now() - interval '2 hours', now() + interval '1 hour',
                                          now() - interval '30 hours', now() - interval '24 hours');
      RESET ROLE;

      IF (v_j -> 'today' ->> 'total_sales')::numeric IS DISTINCT FROM 70 THEN
        v_fail := v_fail || format(E'\n  B1 today.total_sales = %s (esperado 70)', v_j -> 'today' ->> 'total_sales');
      END IF;
      IF (v_j -> 'today' ->> 'orders_count')::int IS DISTINCT FROM 3 THEN
        v_fail := v_fail || format(E'\n  B2 today.orders_count = %s (esperado 3)', v_j -> 'today' ->> 'orders_count');
      END IF;
      -- pending_orders NO cambia de significado: Approved + In Preparation del tenant (snapshot, no por fecha)
      IF (v_j -> 'today' ->> 'pending_orders')::int IS DISTINCT FROM 3 THEN
        v_fail := v_fail || format(E'\n  B3 today.pending_orders = %s (esperado 3: h1, h2 e y1)', v_j -> 'today' ->> 'pending_orders');
      END IF;
      IF (v_j -> 'comparison' ->> 'previous_sales')::numeric IS DISTINCT FROM 50 THEN
        v_fail := v_fail || format(E'\n  B4 comparison.previous_sales = %s (esperado 50)', v_j -> 'comparison' ->> 'previous_sales');
      END IF;
      IF (v_j -> 'comparison' ->> 'previous_orders')::int IS DISTINCT FROM 1 THEN
        v_fail := v_fail || format(E'\n  B5 comparison.previous_orders = %s (esperado 1)', v_j -> 'comparison' ->> 'previous_orders');
      END IF;
      IF round((v_j -> 'comparison' ->> 'sales_trend')::numeric, 6) IS DISTINCT FROM round(40::numeric, 6) THEN
        v_fail := v_fail || format(E'\n  B6 comparison.sales_trend = %s (esperado 40)', v_j -> 'comparison' ->> 'sales_trend');
      END IF;
      IF round((v_j -> 'comparison' ->> 'orders_trend')::numeric, 6) IS DISTINCT FROM round(200::numeric, 6) THEN
        v_fail := v_fail || format(E'\n  B7 comparison.orders_trend = %s (esperado 200)', v_j -> 'comparison' ->> 'orders_trend');
      END IF;
      IF jsonb_array_length(v_j -> 'top_products') IS DISTINCT FROM 1
         OR (v_j -> 'top_products' -> 0 ->> 'name') IS DISTINCT FROM 'ZZ Pera'
         OR (v_j -> 'top_products' -> 0 ->> 'total')::numeric IS DISTINCT FROM 10 THEN
        v_fail := v_fail || format(E'\n  B8 top_products = %s (solo ZZ Pera con 10)', v_j -> 'top_products');
      END IF;
      IF jsonb_array_length(v_j -> 'top_customers') IS DISTINCT FROM 1
         OR (v_j -> 'top_customers' -> 0 ->> 'name') IS DISTINCT FROM 'ZZ Cliente Real' THEN
        v_fail := v_fail || format(E'\n  B9 top_customers = %s (solo ZZ Cliente Real)', v_j -> 'top_customers');
      END IF;

      -- ================================================================ get_sales_trend (admin de T)
      PERFORM set_config('request.jwt.claims', jT, true);
      SET LOCAL ROLE authenticated;
      v_j := public.get_sales_trend(tT, uT, ARRAY['admin'], 7);
      RESET ROLE;
      SELECT coalesce(sum((e ->> 'current')::numeric + (e ->> 'previous')::numeric), 0) INTO v_sum FROM jsonb_array_elements(v_j) e;
      IF v_sum IS DISTINCT FROM 15 THEN
        v_fail := v_fail || format(E'\n  B10 get_sales_trend suma = %s (esperado 15)', v_sum);
      END IF;
    END IF;

    IF v_fail <> '' THEN
      RAISE EXCEPTION 'D2-QA VERIFY FAIL:%', v_fail;
    END IF;
    RAISE EXCEPTION 'zz_sentinel' USING ERRCODE = 'ZZ001';
  EXCEPTION WHEN SQLSTATE 'ZZ001' THEN
    NULL;  -- todo lo creado se deshace
  END;
END
$verify_behavior$;

COMMIT;
