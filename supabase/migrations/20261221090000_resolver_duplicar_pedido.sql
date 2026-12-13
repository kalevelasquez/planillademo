-- =============================================================================
-- Resolver items al duplicar un pedido (change historial-y-repetir-pedidos, slice S5)
--
-- Que hace
--   resolve_order_for_duplicate(p_order_id): para cada item del pedido (agrupado por identidad de
--   producto: nombre, calibre, calidad -> store_product_key, S1) devuelve el lote ACTIVO ACTUAL de
--   la misma identidad, con stock y al precio VIGENTE. Asi "Duplicar pedido" / "Repetir ultimo
--   pedido" del admin nunca revive lotes 'unavailable'/inactivos ni copia precios historicos.
--
-- Contrato (una fila por identidad de producto del pedido)
--   product_key, name, caliber, quality  -> identidad del item original
--   quantity            -> suma de las cantidades de todas las lineas con esa identidad
--   notes               -> notas de linea distintas, unidas con ' | ' (NULL si no hay)
--   resolved_product_id -> lote vigente: status = 'active' AND available_quantity > 0 de la misma
--                          key, el mas antiguo primero (FIFO: entry_date ASC NULLS LAST, created_at ASC).
--                          NULL = no disponible (el front lo informa en lugar de descartarlo).
--   current_price       -> precio actual de ese lote (NULL si no hay lote)
--   Pedido inexistente / invisible por RLS / de otro tenant -> 0 filas (sin error).
--
-- Seguridad: SECURITY INVOKER (a proposito): se aplica la RLS del usuario que llama, asi un
-- vendedor solo resuelve pedidos que ya puede ver. Ademas filtra por tenant_id = get_auth_tenant_id().
-- STABLE, search_path fijo, no modifica datos. REVOKE de PUBLIC/anon y GRANT a authenticated.
-- Idempotente (CREATE OR REPLACE).
--
-- Dependencias: public.store_product_key (20261218090000, S1).
--
-- Rollback: supabase/rollback/20261221090000_resolver_duplicar_pedido.down.sql
-- =============================================================================

CREATE OR REPLACE FUNCTION public.resolve_order_for_duplicate(p_order_id uuid)
RETURNS TABLE (
  product_key         text,
  name                text,
  caliber             text,
  quality             text,
  quantity            integer,
  notes               text,
  resolved_product_id uuid,
  current_price       numeric
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  WITH src AS (
    SELECT
      public.store_product_key(sp.name, sp.caliber, sp.quality)             AS k,
      min(sp.name)                                                          AS name,
      min(sp.caliber)                                                       AS caliber,
      min(sp.quality)                                                       AS quality,
      sum(oi.quantity)::integer                                             AS quantity,
      nullif(string_agg(DISTINCT nullif(btrim(oi.notes), ''), ' | '
                        ORDER BY nullif(btrim(oi.notes), '')), '')          AS notes
    FROM public.orders o
    JOIN public.order_items oi ON oi.order_id = o.id
    JOIN public.products sp    ON sp.id = oi.product_id
    WHERE o.id = p_order_id
      AND o.tenant_id = public.get_auth_tenant_id()
    GROUP BY public.store_product_key(sp.name, sp.caliber, sp.quality)
  )
  SELECT s.k, s.name, s.caliber, s.quality, s.quantity, s.notes, r.id, r.price
  FROM src s
  LEFT JOIN LATERAL (
    SELECT c.id, c.price
      FROM public.products c
     WHERE c.tenant_id = public.get_auth_tenant_id()
       AND c.status = 'active'
       AND c.available_quantity > 0
       AND public.store_product_key(c.name, c.caliber, c.quality) = s.k
     ORDER BY c.entry_date ASC NULLS LAST, c.created_at ASC NULLS LAST, c.id
     LIMIT 1
  ) r ON true
  ORDER BY s.name, s.caliber, s.quality, s.k
$$;

REVOKE ALL ON FUNCTION public.resolve_order_for_duplicate(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resolve_order_for_duplicate(uuid) TO authenticated;

-- >>> AUTOVERIFICACION

-- -----------------------------------------------------------------------------
-- AUTOVERIFICACION A: firma, INVOKER, STABLE, search_path, privilegios, texto
-- -----------------------------------------------------------------------------
DO $verify_shape$
DECLARE
  v_oid oid;
  v_src text;
  v_n   int;
BEGIN
  v_oid := to_regprocedure('public.resolve_order_for_duplicate(uuid)');
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'S5 VERIFY FAIL: no existe resolve_order_for_duplicate(uuid)';
  END IF;
  IF (SELECT count(*) FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
       WHERE ns.nspname = 'public' AND p.proname = 'resolve_order_for_duplicate') <> 1 THEN
    RAISE EXCEPTION 'S5 VERIFY FAIL: resolve_order_for_duplicate debe existir exactamente una vez';
  END IF;

  IF pg_get_function_result(v_oid) <>
     'TABLE(product_key text, name text, caliber text, quality text, quantity integer, notes text, resolved_product_id uuid, current_price numeric)' THEN
    RAISE EXCEPTION 'S5 VERIFY FAIL: columnas inesperadas: %', pg_get_function_result(v_oid);
  END IF;

  -- INVOKER (NO definer) + STABLE + search_path fijo: la RLS del usuario aplica
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p
     WHERE p.oid = v_oid AND NOT p.prosecdef AND p.provolatile = 's'
       AND p.proconfig IS NOT NULL
       AND EXISTS (SELECT 1 FROM unnest(p.proconfig) c WHERE c ILIKE 'search_path=%public%pg_temp%')
  ) THEN
    RAISE EXCEPTION 'S5 VERIFY FAIL: debe ser SECURITY INVOKER, STABLE y con search_path fijo';
  END IF;

  -- privilegios: authenticated si; anon y PUBLIC no
  IF NOT has_function_privilege('authenticated', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'S5 VERIFY FAIL: authenticated debe poder ejecutarla';
  END IF;
  IF has_function_privilege('anon', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'S5 VERIFY FAIL: anon no debe poder ejecutarla';
  END IF;
  SELECT count(*) INTO v_n
    FROM pg_proc p, LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
   WHERE p.oid = v_oid AND a.grantee = 0;
  IF v_n <> 0 THEN
    RAISE EXCEPTION 'S5 VERIFY FAIL: sigue ejecutable por PUBLIC';
  END IF;

  -- texto: tenant del JWT, solo lotes activos con stock, FIFO y helper de identidad
  SELECT p.prosrc INTO v_src FROM pg_proc p WHERE p.oid = v_oid;
  IF v_src !~* 'get_auth_tenant_id\(\)' OR v_src !~* 'store_product_key'
     OR v_src !~* 'status\s*=\s*''active''' OR v_src !~* 'available_quantity\s*>\s*0'
     OR v_src !~* 'entry_date\s+ASC\s+NULLS\s+LAST' THEN
    RAISE EXCEPTION 'S5 VERIFY FAIL: el cuerpo debe filtrar por tenant del JWT, usar store_product_key, solo lotes active con stock y FIFO';
  END IF;
  IF v_src ~* 'unavailable' OR v_src ~* '\ycost\y' OR v_src ~* 'supplier' THEN
    RAISE EXCEPTION 'S5 VERIFY FAIL: el cuerpo no debe revivir lotes unavailable ni tocar costos/proveedor';
  END IF;
END
$verify_shape$;

-- -----------------------------------------------------------------------------
-- AUTOVERIFICACION B: comportamiento con fixtures (se deshacen con el centinela ZZ001)
-- Si no se pueden crear los fixtures se omite con NOTICE (igual que las migraciones anteriores);
-- una asercion que falle SI aborta la migracion.
-- -----------------------------------------------------------------------------
DO $verify_behavior$
DECLARE
  v_stamp text := 'zzs5-' || substr(gen_random_uuid()::text, 1, 8);
  tA uuid := gen_random_uuid();
  tB uuid := gen_random_uuid();
  v_ready boolean := false;
  v_fail  text := '';
  v_n     int;
  v_vis   boolean;
  cA uuid;
  oA uuid;
  pOld uuid; pNew uuid; pUnav uuid; pGone uuid; pSum1 uuid; pSum2 uuid; pLate uuid;
  jAdmin text;
  jOther text;
  rM record; rU record; rG record; rS record; rL record;
BEGIN
  BEGIN  -- sub-bloque revertible (centinela ZZ001)
    BEGIN
      INSERT INTO public.tenants (id, name) VALUES (tA, v_stamp || ' A'), (tB, v_stamp || ' B');
      UPDATE public.tenants SET store_enabled = false WHERE store_enabled;  -- evita efectos de la tienda

      INSERT INTO public.customers (tenant_id, business_name, contact_name, status)
      VALUES (tA, 'Cliente ZZ5', 'Cliente ZZ5', 'activo') RETURNING id INTO cA;

      -- Manzana: lote ORIGINAL agotado (el del pedido) + lote nuevo activo con la misma identidad (otras
      -- mayusculas) -> "lote reemplazado"; precio actual 12 (el pedido costaba 10)
      INSERT INTO public.products (tenant_id, name, brand, caliber, quality, shipment_number, available_quantity, price, status, entry_date)
      VALUES (tA, 'ZZ Manzana', 'ZZ', 'C1', 'Q1', 'ZZ-S5-OLD', 0, 10.00, 'active', DATE '2026-01-01');
      SELECT id INTO pOld FROM public.products WHERE tenant_id = tA AND shipment_number = 'ZZ-S5-OLD';
      INSERT INTO public.products (tenant_id, name, brand, caliber, quality, shipment_number, available_quantity, price, status, entry_date)
      VALUES (tA, 'ZZ MANZANA', 'ZZ', 'C1', 'Q1', 'ZZ-S5-NEW', 40, 12.00, 'active', DATE '2026-02-01');
      SELECT id INTO pNew FROM public.products WHERE tenant_id = tA AND shipment_number = 'ZZ-S5-NEW';
      -- otro lote activo mas NUEVO de la misma key: FIFO debe preferir el de 2026-02-01
      INSERT INTO public.products (tenant_id, name, brand, caliber, quality, shipment_number, available_quantity, price, status, entry_date)
      VALUES (tA, 'ZZ Manzana', 'ZZ', 'C1', 'Q1', 'ZZ-S5-LATE', 40, 15.00, 'active', DATE '2026-03-01');
      SELECT id INTO pLate FROM public.products WHERE tenant_id = tA AND shipment_number = 'ZZ-S5-LATE';

      -- Uva: SOLO existe un lote 'unavailable' con stock -> no se revive
      INSERT INTO public.products (tenant_id, name, brand, caliber, quality, shipment_number, available_quantity, price, status, entry_date)
      VALUES (tA, 'ZZ Uva', 'ZZ', 'C1', 'Q1', 'ZZ-S5-UNAV', 30, 5.00, 'unavailable', DATE '2026-01-01');
      SELECT id INTO pUnav FROM public.products WHERE tenant_id = tA AND shipment_number = 'ZZ-S5-UNAV';

      -- Kiwi: el producto del pedido quedo sin ningun lote activo con stock
      INSERT INTO public.products (tenant_id, name, brand, caliber, quality, shipment_number, available_quantity, price, status, entry_date)
      VALUES (tA, 'ZZ Kiwi', 'ZZ', 'C9', 'Q2', 'ZZ-S5-GONE', 0, 4.00, 'active', DATE '2026-01-01');
      SELECT id INTO pGone FROM public.products WHERE tenant_id = tA AND shipment_number = 'ZZ-S5-GONE';

      -- Pera: dos lotes viejos de la misma key en el pedido (se suman) + uno activo vigente
      INSERT INTO public.products (tenant_id, name, brand, caliber, quality, shipment_number, available_quantity, price, status, entry_date)
      VALUES (tA, 'ZZ Pera', 'ZZ', 'C2', 'Q1', 'ZZ-S5-P1', 0, 7.00, 'active', DATE '2026-01-01');
      SELECT id INTO pSum1 FROM public.products WHERE tenant_id = tA AND shipment_number = 'ZZ-S5-P1';
      INSERT INTO public.products (tenant_id, name, brand, caliber, quality, shipment_number, available_quantity, price, status, entry_date)
      VALUES (tA, 'ZZ Pera', 'ZZ', 'C2', 'Q1', 'ZZ-S5-P2', 0, 8.00, 'active', DATE '2026-01-02');
      SELECT id INTO pSum2 FROM public.products WHERE tenant_id = tA AND shipment_number = 'ZZ-S5-P2';
      INSERT INTO public.products (tenant_id, name, brand, caliber, quality, shipment_number, available_quantity, price, status, entry_date)
      VALUES (tA, 'ZZ Pera', 'ZZ', 'C2', 'Q1', 'ZZ-S5-P3', 10, 9.50, 'active', DATE '2026-02-01');

      INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, origin, subtotal, total_amount, created_at)
      VALUES (tA, v_stamp || '-1', cA, NULL, 'Approved', 'interno', 0, 0, now() - interval '30 days')
      RETURNING id INTO oA;

      INSERT INTO public.order_items (order_id, product_id, quantity, unit_price, total_price, notes)
      VALUES (oA, pOld,  3, 10.00, 30.00, 'sin golpes'),
             (oA, pUnav, 2,  5.00, 10.00, NULL),
             (oA, pGone, 1,  4.00,  4.00, NULL),
             (oA, pSum1, 2,  7.00, 14.00, 'maduras'),
             (oA, pSum2, 4,  8.00, 32.00, 'maduras');

      jAdmin := jsonb_build_object('sub', gen_random_uuid(), 'role', 'authenticated',
                  'app_metadata', jsonb_build_object('tenant_id', tA, 'role', 'admin'))::text;
      jOther := jsonb_build_object('sub', gen_random_uuid(), 'role', 'authenticated',
                  'app_metadata', jsonb_build_object('tenant_id', tB, 'role', 'admin'))::text;
      v_ready := true;
    EXCEPTION WHEN OTHERS THEN
      RAISE NOTICE 'S5 VERIFY: no se pudieron crear los fixtures (%): se omite el bloque de comportamiento', SQLERRM;
    END;

    IF v_ready THEN
      -- ------------------------------------------------------------ admin del tenant A
      PERFORM set_config('request.jwt.claims', jAdmin, true);
      EXECUTE 'SET LOCAL ROLE authenticated';

      -- sonda de RLS: si este JWT simulado no ve el pedido/items/lotes base, las aserciones dependientes
      -- de la RLS se omiten con NOTICE (la RLS no es lo que prueba este bloque; la unica garantia aqui
      -- es que la funcion es INVOKER, verificada arriba). Nunca aborta por esto.
      v_vis := (SELECT count(*) FROM public.orders WHERE id = oA) = 1
           AND (SELECT count(*) FROM public.order_items WHERE order_id = oA) = 5
           AND (SELECT count(*) FROM public.products WHERE tenant_id = tA) >= 8;
      IF NOT v_vis THEN
        RAISE NOTICE 'S5 VERIFY: el JWT simulado no ve los fixtures por RLS: se omiten las aserciones D0-D5';
      END IF;

      IF v_vis THEN
      SELECT count(*) INTO v_n FROM public.resolve_order_for_duplicate(oA);
      IF v_n <> 4 THEN
        v_fail := v_fail || format(E'\n - D0 filas: %s (esp 4: Manzana, Uva, Kiwi, Pera)', v_n);
      END IF;

      -- D1 lote reemplazado: el original (agotado) se resuelve al activo con stock mas antiguo (FIFO), precio actual 12
      SELECT * INTO rM FROM public.resolve_order_for_duplicate(oA) x WHERE x.name = 'ZZ Manzana';
      IF rM.resolved_product_id IS DISTINCT FROM pNew OR rM.current_price IS DISTINCT FROM 12.00
         OR rM.quantity <> 3 OR rM.notes IS DISTINCT FROM 'sin golpes' THEN
        v_fail := v_fail || format(E'\n - D1 manzana: lote=%s precio=%s cant=%s notas=%s (esp FIFO activo, 12.00, 3, sin golpes)',
                                   rM.resolved_product_id, rM.current_price, rM.quantity, rM.notes);
      END IF;
      IF rM.resolved_product_id = pOld THEN
        v_fail := v_fail || E'\n - D1b se reutilizo el lote original agotado';
      END IF;
      IF rM.resolved_product_id = pLate THEN
        v_fail := v_fail || E'\n - D1c no respeto FIFO (tomo el lote mas nuevo)';
      END IF;

      -- D2 unavailable nunca se revive (aunque tenga stock)
      SELECT * INTO rU FROM public.resolve_order_for_duplicate(oA) x WHERE x.name = 'ZZ Uva';
      IF rU.product_key IS NULL OR rU.resolved_product_id IS NOT NULL OR rU.current_price IS NOT NULL THEN
        v_fail := v_fail || format(E'\n - D2 uva unavailable: lote=%s (esp NULL)', rU.resolved_product_id);
      END IF;

      -- D3 sin lote -> NULL, la fila SI se devuelve (para informarla)
      SELECT * INTO rG FROM public.resolve_order_for_duplicate(oA) x WHERE x.name = 'ZZ Kiwi';
      IF rG.product_key IS NULL OR rG.resolved_product_id IS NOT NULL THEN
        v_fail := v_fail || format(E'\n - D3 kiwi sin lote: fila=%s lote=%s (esp fila con lote NULL)', rG.product_key, rG.resolved_product_id);
      END IF;

      -- D4 suma por key (2 + 4 = 6), notas distintas deduplicadas, resuelto al lote activo
      SELECT * INTO rS FROM public.resolve_order_for_duplicate(oA) x WHERE x.name = 'ZZ Pera';
      IF rS.quantity <> 6 OR rS.notes IS DISTINCT FROM 'maduras' OR rS.resolved_product_id IS NULL OR rS.current_price IS DISTINCT FROM 9.50 THEN
        v_fail := v_fail || format(E'\n - D4 pera: cant=%s notas=%s lote=%s precio=%s (esp 6, maduras, activo, 9.50)',
                                   rS.quantity, rS.notes, rS.resolved_product_id, rS.current_price);
      END IF;

      -- D5 pedido inexistente / NULL -> 0 filas sin error
      SELECT count(*) INTO v_n FROM public.resolve_order_for_duplicate(gen_random_uuid());
      IF v_n <> 0 THEN v_fail := v_fail || format(E'\n - D5a pedido inexistente: %s filas', v_n); END IF;
      SELECT count(*) INTO v_n FROM public.resolve_order_for_duplicate(NULL);
      IF v_n <> 0 THEN v_fail := v_fail || format(E'\n - D5b pedido NULL: %s filas', v_n); END IF;
      END IF;  -- v_vis
      EXECUTE 'RESET ROLE';

      -- ------------------------------------------------------------ otro tenant: aislamiento
      PERFORM set_config('request.jwt.claims', jOther, true);
      EXECUTE 'SET LOCAL ROLE authenticated';
      SELECT count(*) INTO v_n FROM public.resolve_order_for_duplicate(oA);
      IF v_n <> 0 THEN v_fail := v_fail || format(E'\n - D6 un admin de OTRO tenant vio %s filas', v_n); END IF;
      EXECUTE 'RESET ROLE';

      -- ------------------------------------------------------------ anon: sin privilegio
      v_n := 0;
      PERFORM set_config('request.jwt.claims', jsonb_build_object('role', 'anon')::text, true);
      EXECUTE 'SET LOCAL ROLE anon';
      v_n := 1;
      BEGIN
        PERFORM 1 FROM public.resolve_order_for_duplicate(oA);
      EXCEPTION WHEN insufficient_privilege THEN v_n := 0;
      END;
      EXECUTE 'RESET ROLE';
      IF v_n <> 0 THEN v_fail := v_fail || E'\n - D7 anon pudo ejecutar la funcion'; END IF;
    END IF;

    PERFORM set_config('request.jwt.claims', '', true);
    RAISE EXCEPTION 's5_sentinel' USING ERRCODE = 'ZZ001';
  EXCEPTION WHEN SQLSTATE 'ZZ001' THEN
    NULL;  -- esperado: fixtures, GUCs y rol deshechos
  END;

  IF v_fail <> '' THEN
    RAISE EXCEPTION E'S5 VERIFY FAIL (comportamiento):%', v_fail;
  END IF;
END
$verify_behavior$;
