-- =============================================================================
-- R2b - Asignar vendedor a pedidos (change: rediseno-r2b-asignar-vendedor)
--
-- QUE HACE
--   * assign_order_seller(p_order_ids uuid[], p_seller_id uuid) RETURNS jsonb
--       UNICO camino de escritura para asignar / reasignar el vendedor de 1..100 pedidos.
--       SECURITY DEFINER, GRANT solo a authenticated; la autorizacion va ADENTRO:
--       assert_internal_user() + has_permission('pedidos', 'approve') (si no => 42501).
--       Llamada invalida (NULL, vacio, > 100 ids o algun id NULL) => 22023 (toda la llamada).
--       Vendedor invalido (NULL, inexistente, de otro tenant, inactivo o sin rol admin/supervisor/
--       vendedor) => WA006 (toda la llamada; se valida una sola vez).
--       Pedidos: dedup + bloqueo FOR UPDATE ORDER BY id (sin deadlocks contra approve_web_order ni
--       otra asignacion). Por pedido, en su propio sub-bloque (uno que falle no deshace los demas):
--         WA004 inexistente o de otro tenant (indistinguibles)
--         WA001 estado fuera de {Pending (web o interno legacy), Approved, In Preparation}
--         mismo vendedor => ok sin UPDATE (idempotente)
--         si no: marca teknergy.web_order_op = id (guard WA005 de 20261215100000), UPDATE SOLO de
--         seller_id, limpia la marca. Estado, items y stock NO cambian.
--       Devuelve [{ "id", "ok", "code", "order_number" }] (un elemento por id distinto, orden por id).
--       OJO: `code` por pedido puede traer un SQLSTATE crudo FUERA del conjunto documentado (lo que
--       capture el sub-bloque EXCEPTION WHEN OTHERS, ej. 40P01, 55P03, WA005, 23xxx); el front mapea
--       cualquier codigo desconocido a 'generic'.
--   * approve_web_order: identica a 20261215090000 salvo  seller_id = COALESCE(seller_id, v_uid)
--       (conserva el vendedor asignado; si es NULL, el aprobador). Misma firma, DEFINER, search_path
--       y privilegios. El stock lo sigue descontando el trigger, UNA vez.
--   * Policy orders_select_web_pending: igual que 20261215090000 salvo
--       AND (seller_id IS NULL OR has_permission('pedidos', 'approve'))
--       => quien aprueba ve los web Pending ya asignados; un vendedor own sin aprobar solo ve los sin
--       vendedor (y los suyos por la policy de scope existente).
--
-- CODIGOS (SQLSTATE): 42501 sin permiso / no es personal interno, 22023 lista de ids invalida,
--   WA006 vendedor invalido, WA004 pedido inexistente o ajeno, WA001 estado no asignable.
--
-- lock_timeout 3s: el DROP/CREATE POLICY y el CREATE OR REPLACE necesitan locks sobre orders /
--   approve_web_order; si hay trafico que los retiene, la migracion falla rapido (reintentar) en vez de
--   encolar y bloquear el panel.
--
-- AUTOVERIFICACION (cualquier fallo => RAISE EXCEPTION => rollback total)
--   A. catalogo: firmas, DEFINER, search_path, privilegios (authenticated si; anon/service_role/PUBLIC
--      no), FOR UPDATE ORDER BY id antes del UPDATE, marca web_order_op fijada y limpiada, UPDATE solo de
--      seller_id, nunca products, COALESCE(seller_id, v_uid) en approve_web_order, texto de la policy,
--      guard WA005 intacto.
--   B. comportamiento con fixtures (centinela ZZ001). Solo se omite (NOTICE con el motivo) si no hay
--      privilegio para escribir en auth.users (42501); cualquier otro fallo de fixtures hace fallar el deploy:
--      42501 (anon, cliente de tienda, vendedor, despachador, inactivo), 22023, WA006 (NULL, despachador,
--      inactivo, otro tenant, inexistente, cliente), asignacion OK (web Pending, legacy Pending, Approved,
--      In Preparation) sin tocar estado/stock, dedup/idempotencia, lote parcial, WA001 (Draft/Delivered/
--      Cancelled), WA004 (otro tenant / inexistente / admin de otro tenant), visibilidad por la policy,
--      ataques WA005 sobre un web Pending asignado (authenticated y service_role, con y sin marca),
--      aprobar conserva el vendedor asignado / sin asignar => aprobador, stock descontado una sola vez.
--
-- Rollback: supabase/rollback/20261224090000_asignar_vendedor_pedidos.down.sql
-- Requiere: 20261215090000_aprobacion_pedidos_web.sql, 20261215100000_bloqueo_pedidos_web_pending.sql,
--           assert_internal_user (20261129090000).
-- =============================================================================

BEGIN;

SET LOCAL lock_timeout = '3s';

-- >>> IMPLEMENTACION

-- -----------------------------------------------------------------------------
-- 1. assign_order_seller
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.assign_order_seller(p_order_ids uuid[], p_seller_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  c_max_ids CONSTANT int := 100;
  v_tenant  uuid;
  v_ids     uuid[];
  v_id      uuid;
  v_order   record;
  v_code    text;
  v_number  text;
  v_n       int;
  v_result  jsonb := '[]'::jsonb;
BEGIN
  -- personal interno ACTIVO del tenant de las claims + permiso de aprobar (cliente de tienda / anon => 42501)
  v_tenant := public.assert_internal_user();
  IF NOT public.has_permission('pedidos', 'approve') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  -- 1..100 ids y ninguno NULL: es un error de la llamada, no de un pedido
  IF p_order_ids IS NULL OR cardinality(p_order_ids) = 0 OR cardinality(p_order_ids) > c_max_ids
     OR EXISTS (SELECT 1 FROM unnest(p_order_ids) AS x WHERE x IS NULL) THEN
    RAISE EXCEPTION 'invalid_order_ids: se esperan entre 1 y % pedidos', c_max_ids USING ERRCODE = '22023';
  END IF;

  -- el vendedor (uno para todo el lote): activo, del tenant de la sesion y con rol de venta
  IF p_seller_id IS NULL OR NOT EXISTS (
       SELECT 1 FROM public.user_profiles up
        WHERE up.id = p_seller_id
          AND up.tenant_id = v_tenant
          AND coalesce(up.is_active, true)
          AND up.role && ARRAY['admin', 'supervisor', 'vendedor']::text[]
     ) THEN
    RAISE EXCEPTION 'invalid_seller: el vendedor no es valido para este tenant' USING ERRCODE = 'WA006';
  END IF;

  -- ids sin repetir y ordenados: mismo orden de bloqueo que cualquier otra asignacion (sin deadlocks)
  SELECT array_agg(DISTINCT x ORDER BY x) INTO v_ids FROM unnest(p_order_ids) AS x;

  -- los pedidos del tenant, bloqueados ANTES de leer su estado. Un id ajeno o inexistente no se
  -- bloquea y es indistinguible (WA004).
  PERFORM 1
     FROM public.orders o
    WHERE o.id = ANY (v_ids) AND o.tenant_id = v_tenant
    ORDER BY o.id
      FOR UPDATE;

  FOREACH v_id IN ARRAY v_ids LOOP
    v_code   := NULL;
    v_number := NULL;
    -- sub-bloque por pedido: un fallo inesperado en uno no deshace los demas
    BEGIN
      SELECT o.order_number, o.status, o.seller_id INTO v_order
        FROM public.orders o
       WHERE o.id = v_id AND o.tenant_id = v_tenant;
      IF NOT FOUND THEN
        v_code := 'WA004';
      ELSE
        v_number := v_order.order_number;
        IF v_order.status NOT IN ('Pending', 'Approved', 'In Preparation') THEN
          v_code := 'WA001';
        ELSIF v_order.seller_id IS DISTINCT FROM p_seller_id THEN
          -- solo cambia el vendedor. La marca transaccional autoriza ESTE cambio frente al bloqueo
          -- WA005 de un web Pending (20261215100000); se limpia enseguida.
          PERFORM set_config('teknergy.web_order_op', v_id::text, true);
          UPDATE public.orders SET seller_id = p_seller_id
           WHERE id = v_id AND tenant_id = v_tenant AND status IN ('Pending', 'Approved', 'In Preparation');
          GET DIAGNOSTICS v_n = ROW_COUNT;
          PERFORM set_config('teknergy.web_order_op', '', true);
          IF v_n <> 1 THEN
            v_code := 'WA001';
          END IF;
        END IF;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      v_code := SQLSTATE;
    END;
    PERFORM set_config('teknergy.web_order_op', '', true);

    v_result := v_result || jsonb_build_array(jsonb_build_object(
                  'id', v_id, 'ok', v_code IS NULL, 'code', v_code, 'order_number', v_number));
  END LOOP;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.assign_order_seller(uuid[], uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.assign_order_seller(uuid[], uuid) TO authenticated;

-- -----------------------------------------------------------------------------
-- 2. approve_web_order: copia literal de 20261215090000 salvo seller_id = COALESCE(seller_id, v_uid)
-- -----------------------------------------------------------------------------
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
     SET status = 'Approved', seller_id = COALESCE(seller_id, v_uid)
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

-- -----------------------------------------------------------------------------
-- 3. Policy: web Pending visible para quien ve Pedidos en su tenant; los ya asignados, solo para
--    quien ademas puede aprobar (el vendedor asignado los ve por la policy de scope existente)
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS orders_select_web_pending ON public.orders;
CREATE POLICY orders_select_web_pending ON public.orders
  FOR SELECT TO authenticated
  USING (
    tenant_id = public.get_auth_tenant_id()
    AND origin = 'web'
    AND status = 'Pending'
    AND (seller_id IS NULL OR public.has_permission('pedidos', 'approve'))
    AND public.has_permission('pedidos', 'view')
  );

-- >>> AUTOVERIFICACION

-- -----------------------------------------------------------------------------
-- AUTOVERIFICACION A: catalogo
-- -----------------------------------------------------------------------------
DO $verify_catalog$
DECLARE
  r      record;
  v_oid  oid;
  v_n    int;
  v_src  text;
  v_def  text;
BEGIN
  SELECT count(*) INTO v_n
    FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
   WHERE ns.nspname = 'public' AND p.proname = 'assign_order_seller';
  IF v_n <> 1 OR to_regprocedure('public.assign_order_seller(uuid[],uuid)') IS NULL THEN
    RAISE EXCEPTION 'R2B VERIFY FAIL: assign_order_seller(uuid[], uuid) debe existir exactamente una vez (hay %)', v_n;
  END IF;

  -- comun a las dos RPC: DEFINER, search_path fijo, firma, privilegios, autorizacion, marca WA005
  FOR r IN SELECT * FROM (VALUES
      ('assign_order_seller(uuid[],uuid)', 'p_order_ids uuid[], p_seller_id uuid', 'jsonb'),
      ('approve_web_order(uuid)',          'p_order_id uuid',                      'text')
    ) AS t(sig, fargs, fret)
  LOOP
    v_oid := to_regprocedure('public.' || r.sig);
    IF v_oid IS NULL OR NOT EXISTS (
      SELECT 1 FROM pg_proc p
       WHERE p.oid = v_oid
         AND pg_get_function_arguments(p.oid) = r.fargs
         AND pg_get_function_result(p.oid) = r.fret
         AND p.prosecdef
         AND p.proconfig IS NOT NULL
         AND EXISTS (SELECT 1 FROM unnest(p.proconfig) c WHERE c ILIKE 'search_path=%public%pg_temp%')
    ) THEN
      RAISE EXCEPTION 'R2B VERIFY FAIL: % debe ser SECURITY DEFINER con search_path fijo y firma (%) -> %', r.sig, r.fargs, r.fret;
    END IF;

    IF NOT has_function_privilege('authenticated', v_oid, 'EXECUTE')
       OR has_function_privilege('anon', v_oid, 'EXECUTE')
       OR has_function_privilege('service_role', v_oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'R2B VERIFY FAIL: % solo debe ser ejecutable por authenticated', r.sig;
    END IF;
    SELECT count(*) INTO v_n
      FROM pg_proc p, LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
     WHERE p.oid = v_oid AND a.grantee = 0 AND a.privilege_type = 'EXECUTE';
    IF v_n <> 0 THEN
      RAISE EXCEPTION 'R2B VERIFY FAIL: % sigue ejecutable por PUBLIC', r.sig;
    END IF;

    SELECT p.prosrc INTO v_src FROM pg_proc p WHERE p.oid = v_oid;
    IF v_src NOT ILIKE '%assert_internal_user()%' OR v_src NOT ILIKE '%has_permission(''pedidos'', ''approve'')%'
       OR v_src !~ '42501' THEN
      RAISE EXCEPTION 'R2B VERIFY FAIL: % no exige assert_internal_user() + has_permission(pedidos, approve) con 42501', r.sig;
    END IF;
    IF v_src ILIKE '%user_metadata%' OR v_src ILIKE '%app_metadata%' THEN
      RAISE EXCEPTION 'R2B VERIFY FAIL: % lee metadata del JWT directamente', r.sig;
    END IF;
    IF v_src ~* 'update\s+(public\.)?products' THEN
      RAISE EXCEPTION 'R2B VERIFY FAIL: % no debe actualizar products (el stock lo mueve solo el trigger)', r.sig;
    END IF;
    IF v_src NOT ILIKE '%set_config(''teknergy.web_order_op'', %::text, true)%'
       OR v_src NOT ILIKE '%set_config(''teknergy.web_order_op'', '''', true)%' THEN
      RAISE EXCEPTION 'R2B VERIFY FAIL: % debe fijar la marca teknergy.web_order_op = id y limpiarla despues', r.sig;
    END IF;
    IF strpos(v_src, 'FOR UPDATE') = 0 OR strpos(v_src, 'FOR UPDATE') > strpos(v_src, 'UPDATE public.orders') THEN
      RAISE EXCEPTION 'R2B VERIFY FAIL: % debe bloquear con FOR UPDATE antes de actualizar el pedido', r.sig;
    END IF;
  END LOOP;

  -- assign_order_seller: lock deterministico, UPDATE solo de seller_id, codigos, sub-bloque por pedido,
  -- validacion del vendedor por rol, sin tocar products
  SELECT p.prosrc INTO v_src FROM pg_proc p WHERE p.oid = to_regprocedure('public.assign_order_seller(uuid[],uuid)');
  IF v_src !~* 'ORDER BY o\.id\s+FOR UPDATE' THEN
    RAISE EXCEPTION 'R2B VERIFY FAIL: assign_order_seller debe bloquear los pedidos ORDER BY o.id FOR UPDATE (sin deadlocks)';
  END IF;
  IF (SELECT count(*) FROM regexp_matches(v_src, 'update\s+public\.', 'gi')) <> 1
     OR v_src !~* 'UPDATE\s+public\.orders\s+SET\s+seller_id\s*=\s*p_seller_id\s+WHERE' THEN
    RAISE EXCEPTION 'R2B VERIFY FAIL: assign_order_seller debe tener un unico UPDATE y solo de orders.seller_id';
  END IF;
  IF v_src ~* 'products' THEN
    RAISE EXCEPTION 'R2B VERIFY FAIL: assign_order_seller no debe referenciar products';
  END IF;
  IF v_src !~ 'WA006' OR v_src !~ 'WA004' OR v_src !~ 'WA001' OR v_src !~ '22023' THEN
    RAISE EXCEPTION 'R2B VERIFY FAIL: assign_order_seller debe usar los codigos WA006 / WA004 / WA001 / 22023';
  END IF;
  IF v_src !~* 'EXCEPTION\s+WHEN\s+OTHERS' THEN
    RAISE EXCEPTION 'R2B VERIFY FAIL: assign_order_seller debe aislar cada pedido en un sub-bloque con EXCEPTION';
  END IF;
  IF v_src !~* 'role\s*&&\s*ARRAY\[''admin'',\s*''supervisor'',\s*''vendedor''\]' OR v_src !~* 'is_active' THEN
    RAISE EXCEPTION 'R2B VERIFY FAIL: assign_order_seller debe validar el vendedor (activo, rol admin/supervisor/vendedor)';
  END IF;

  -- approve_web_order: conserva el vendedor asignado y el resto de garantias de D1.2 / D1.3
  SELECT p.prosrc INTO v_src FROM pg_proc p WHERE p.oid = to_regprocedure('public.approve_web_order(uuid)');
  IF v_src NOT ILIKE '%seller_id = COALESCE(seller_id, v_uid)%' OR v_src ILIKE '%seller_id = v_uid%' THEN
    RAISE EXCEPTION 'R2B VERIFY FAIL: approve_web_order debe fijar seller_id = COALESCE(seller_id, v_uid)';
  END IF;
  IF (length(v_src) - length(replace(v_src, 'FOR UPDATE', ''))) / length('FOR UPDATE') < 2
     OR v_src !~* 'ORDER BY p\.id\s+FOR UPDATE'
     OR position('FOR UPDATE' IN v_src) > position('Stock insuficiente' IN v_src) THEN
    RAISE EXCEPTION 'R2B VERIFY FAIL: approve_web_order perdio el bloqueo de pedido y lotes (D1.3)';
  END IF;
  IF v_src NOT ILIKE '%status = ''Pending''%' OR v_src !~ 'WA002' THEN
    RAISE EXCEPTION 'R2B VERIFY FAIL: approve_web_order perdio la condicion Pending o la verificacion de stock';
  END IF;

  -- policy orders_select_web_pending
  SELECT count(*) INTO v_n FROM pg_policies
   WHERE schemaname = 'public' AND tablename = 'orders' AND policyname = 'orders_select_web_pending';
  SELECT coalesce(qual, '') || ' ## ' || cmd || ' ## ' || permissive || ' ## ' || array_to_string(roles, ',') INTO v_def
    FROM pg_policies WHERE schemaname = 'public' AND tablename = 'orders' AND policyname = 'orders_select_web_pending';
  IF v_n <> 1 OR v_def IS NULL
     OR v_def !~* 'tenant_id = (public\.)?get_auth_tenant_id\(\)'
     OR v_def NOT ILIKE '%origin = ''web''%' OR v_def NOT ILIKE '%status = ''Pending''%'
     OR v_def !~* 'seller_id IS NULL\)?\s+OR\s+(public\.)?has_permission\(''pedidos''(::text)?,\s*''approve''(::text)?\)'
     OR v_def !~* 'has_permission\(''pedidos''(::text)?,\s*''view''(::text)?\)'
     OR v_def NOT ILIKE '%## SELECT ## PERMISSIVE ## authenticated' THEN
    RAISE EXCEPTION 'R2B VERIFY FAIL: policy orders_select_web_pending ausente o mal definida: %', coalesce(v_def, 'NULL');
  END IF;

  -- el guard WA005 (20261215100000) sigue instalado y habilitado
  IF (SELECT count(*) FROM pg_trigger t
       WHERE NOT t.tgisinternal AND t.tgenabled = 'O'
         AND ((t.tgrelid = 'public.orders'::regclass AND t.tgname = 'aa_guard_pedido_web_orders')
           OR (t.tgrelid = 'public.order_items'::regclass AND t.tgname = 'aa_guard_pedido_web_items'))) <> 2 THEN
    RAISE EXCEPTION 'R2B VERIFY FAIL: el guard WA005 (aa_guard_pedido_web_orders / _items) no esta instalado y habilitado';
  END IF;
END
$verify_catalog$;

-- -----------------------------------------------------------------------------
-- AUTOVERIFICACION B: comportamiento (JWT simulados + SET LOCAL ROLE; todo se deshace)
-- -----------------------------------------------------------------------------
DO $verify_behavior$
DECLARE
  c_anon  CONSTANT text := '{"role": "anon"}';
  c_svc   CONSTANT text := '{"role": "service_role"}';
  c_asg   CONSTANT text := 'SELECT public.assign_order_seller(%L::uuid[], %L::uuid)::text';
  c_appr  CONSTANT text := 'SELECT public.approve_web_order(%L::uuid)';
  c_see   CONSTANT text := 'SELECT count(*)::text FROM public.orders WHERE id = %L';
  v_stamp text := 'zzr2b-' || substr(gen_random_uuid()::text, 1, 8);
  v_fail  text := '';
  v_ready boolean := false;
  v_apr   boolean := false;   -- fixture del aprobador con scope own (rol sintetico; si falla, el deploy falla)
  v_err   text;               -- motivo por el que se omitio el bloque (solo 42501 en auth.users)
  v_svc   boolean := false;   -- se puede asumir service_role
  v_iso   boolean := false;   -- control: en este entorno un vendedor own NO ve pedidos ajenos
  tA uuid := gen_random_uuid();  tB uuid := gen_random_uuid();
  uAdm uuid := gen_random_uuid();   -- admin A (aprueba)
  uSup uuid := gen_random_uuid();   -- supervisor A (aprueba)
  uVen uuid := gen_random_uuid();   -- vendedor own A, sin aprobar
  uVe2 uuid := gen_random_uuid();   -- vendedor own A, sin aprobar (destino de la asignacion)
  uDes uuid := gen_random_uuid();   -- despachador A
  uIna uuid := gen_random_uuid();   -- supervisor INACTIVO A
  uApr uuid := gen_random_uuid();   -- aprobador con scope own (rol de JWT zzr2b_aprobador)
  uAdB uuid := gen_random_uuid();   -- admin tenant B
  uCus uuid := gen_random_uuid();   -- cliente de tienda (sin perfil)
  vRnd uuid := gen_random_uuid();   -- pedido inexistente
  cA uuid; cB uuid; p1 uuid;
  oW1 uuid; oW2 uuid; oL uuid; oAp uuid; oIP uuid; oDr uuid; oDe uuid; oCa uuid; oB uuid;
  jAdm text; jSup text; jVen text; jVe2 text; jDes text; jIna text; jApr text; jAdB text; jCus text;
  v_res   text;
  v_txt   text;
  v_snap1 text;
  v_snap2 text;
  v_atk   record;
BEGIN
  BEGIN  -- sub-bloque revertible (centinela ZZ001)
    -- ---------------------------------------------------------------- helpers temporales
    CREATE TEMP TABLE zz_fail (msg text) ON COMMIT DROP;

    -- ejecuta stmt bajo un rol + claims; devuelve 'OK' o 'SQLSTATE|mensaje'
    CREATE FUNCTION pg_temp.zz_try(p_claims text, p_role text, p_stmt text) RETURNS text LANGUAGE plpgsql AS $zz$
    DECLARE v_state text; v_msg text;
    BEGIN
      PERFORM set_config('request.jwt.claims', p_claims, true);
      EXECUTE format('SET LOCAL ROLE %I', p_role);
      BEGIN
        EXECUTE p_stmt;
        v_state := 'OK';
      EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
        v_state := v_state || '|' || coalesce(v_msg, '');
      END;
      RESET ROLE;
      RETURN v_state;
    END $zz$;

    -- consulta escalar bajo un rol + claims; devuelve el valor como texto o 'ERR|SQLSTATE|mensaje'
    CREATE FUNCTION pg_temp.zz_q(p_claims text, p_role text, p_sql text) RETURNS text LANGUAGE plpgsql AS $zz$
    DECLARE v_val text; v_state text; v_msg text;
    BEGIN
      PERFORM set_config('request.jwt.claims', p_claims, true);
      EXECUTE format('SET LOCAL ROLE %I', p_role);
      BEGIN
        EXECUTE p_sql INTO v_val;
      EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
        v_val := 'ERR|' || v_state || '|' || coalesce(v_msg, '');
      END;
      RESET ROLE;
      RETURN v_val;
    END $zz$;

    CREATE FUNCTION pg_temp.zz_chk(p_label text, p_ok boolean) RETURNS void LANGUAGE plpgsql AS $zz$
    BEGIN
      IF p_ok IS NOT TRUE THEN INSERT INTO zz_fail VALUES (p_label); END IF;
    END $zz$;

    -- espera SQLSTATE concreto (y, opcional, un fragmento del mensaje)
    CREATE FUNCTION pg_temp.zz_ex(p_label text, p_got text, p_state text, p_like text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $zz$
    BEGIN
      IF split_part(p_got, '|', 1) IS DISTINCT FROM p_state
         OR (p_like IS NOT NULL AND p_got NOT ILIKE '%' || p_like || '%') THEN
        INSERT INTO zz_fail VALUES (format('%s: resultado "%s" (esperado %s%s)', p_label, p_got, p_state,
                                           CASE WHEN p_like IS NULL THEN '' ELSE ' / ' || p_like END));
      END IF;
    END $zz$;

    -- huella del pedido (cabecera + items): debe quedar IDENTICA tras los ataques
    CREATE FUNCTION pg_temp.zz_snap(p_order uuid) RETURNS text LANGUAGE sql AS $zz$
      SELECT md5(coalesce((SELECT row_to_json(o)::text FROM public.orders o WHERE o.id = p_order), 'NO-ORDER')
                 || coalesce((SELECT string_agg(row_to_json(i)::text, '|' ORDER BY i.id) FROM public.order_items i WHERE i.order_id = p_order), 'NO-ITEMS'));
    $zz$;

    -- texto -> jsonb sin abortar (un 'ERR|...' o texto invalido => NULL)
    CREATE FUNCTION pg_temp.zz_json(p_res text) RETURNS jsonb LANGUAGE plpgsql AS $zz$
    BEGIN
      IF p_res IS NULL OR left(p_res, 4) = 'ERR|' THEN RETURN NULL; END IF;
      RETURN p_res::jsonb;
    EXCEPTION WHEN OTHERS THEN
      RETURN NULL;
    END $zz$;

    -- estado de UN pedido en el resultado de assign_order_seller:
    -- 'OK' (ok=true, code null) | '<code>|' (ok=false) | 'SIN-ENTRADA|...' | 'INCOHERENTE|...'
    CREATE FUNCTION pg_temp.zz_st(p_res text, p_id uuid) RETURNS text LANGUAGE plpgsql AS $zz$
    DECLARE v_j jsonb; v_e jsonb;
    BEGIN
      v_j := pg_temp.zz_json(p_res);
      IF v_j IS NULL OR jsonb_typeof(v_j) <> 'array' THEN
        RETURN 'SIN-ENTRADA|' || left(coalesce(p_res, 'NULL'), 300);
      END IF;
      SELECT e INTO v_e FROM jsonb_array_elements(v_j) e WHERE e ->> 'id' = p_id::text;
      IF v_e IS NULL THEN
        RETURN 'SIN-ENTRADA|' || left(p_res, 300);
      ELSIF v_e -> 'ok' = 'true'::jsonb AND v_e -> 'code' = 'null'::jsonb THEN
        RETURN 'OK';
      ELSIF v_e -> 'ok' = 'false'::jsonb AND jsonb_typeof(v_e -> 'code') = 'string' THEN
        RETURN (v_e ->> 'code') || '|';
      END IF;
      RETURN 'INCOHERENTE|' || v_e::text;
    END $zz$;

    -- ¿se puede asumir service_role desde el rol que ejecuta la migracion?
    BEGIN
      SET LOCAL ROLE service_role;
      RESET ROLE;
      v_svc := true;
    EXCEPTION WHEN OTHERS THEN
      v_svc := false;
      RAISE NOTICE 'R2B VERIFY: no se puede asumir service_role (%): se omiten los casos estrictos de service_role', SQLERRM;
    END;

    -- ---------------------------------------------------------------- fixtures
    -- SOLO la escritura en auth.users puede omitirse, y SOLO por falta de privilegio (42501): NOTICE y se
    -- omite el bloque de comportamiento. Cualquier otro fallo de fixtures (drift de esquema, constraint,
    -- lock_timeout) NO se captura: hace fallar el deploy en voz alta (no hay pasada vacia silenciosa).
    UPDATE public.tenants SET store_enabled = false WHERE store_enabled;   -- handle_new_user no crea customers
    INSERT INTO public.tenants (id, name) VALUES (tA, v_stamp || ' A'), (tB, v_stamp || ' B');

    BEGIN
      INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, email_confirmed_at)
      SELECT x.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v_stamp || '-' || x.tag || '@test.invalid',
             '', '{}'::jsonb, '{}'::jsonb, now(), now(), now()
        FROM (VALUES (uAdm, 'adm'), (uSup, 'sup'), (uVen, 'ven'), (uVe2, 've2'), (uDes, 'des'), (uIna, 'ina'),
                     (uApr, 'apr'), (uAdB, 'adb'), (uCus, 'cus')) AS x(id, tag);
      v_ready := true;
    EXCEPTION WHEN insufficient_privilege THEN
      v_err := SQLERRM;
      RAISE NOTICE 'R2B VERIFY: sin privilegio para crear usuarios de prueba en auth.users (%): se omite el bloque de comportamiento', v_err;
    END;

    IF v_ready THEN
      INSERT INTO public.user_profiles (id, tenant_id, role, full_name, email, is_active)
      VALUES (uAdm, tA, ARRAY['admin'],       'ZZ Admin',  v_stamp || '-adm@test.invalid', true),
             (uSup, tA, ARRAY['supervisor'],  'ZZ Super',  v_stamp || '-sup@test.invalid', true),
             (uVen, tA, ARRAY['vendedor'],    'ZZ Vend',   v_stamp || '-ven@test.invalid', true),
             (uVe2, tA, ARRAY['vendedor'],    'ZZ Vend2',  v_stamp || '-ve2@test.invalid', true),
             (uDes, tA, ARRAY['despachador'], 'ZZ Desp',   v_stamp || '-des@test.invalid', true),
             (uIna, tA, ARRAY['supervisor'],  'ZZ Inact',  v_stamp || '-ina@test.invalid', false),
             (uApr, tA, ARRAY['vendedor'],    'ZZ Aprob',  v_stamp || '-apr@test.invalid', true),
             (uAdB, tB, ARRAY['admin'],       'ZZ AdminB', v_stamp || '-adb@test.invalid', true);

      -- matriz de permisos de pedidos (como el seed por defecto)
      INSERT INTO public.permission_matrix (tenant_id, role_name, resource, can_view, can_create, can_edit, can_delete, can_export, can_approve, view_scope, edit_scope, delete_scope)
      VALUES (tA, 'admin',       'pedidos', true, true,  true,  true,  true,  true,  'all', 'all', 'all'),
             (tA, 'supervisor',  'pedidos', true, true,  true,  true,  true,  true,  'all', 'all', 'all'),
             (tA, 'vendedor',    'pedidos', true, true,  true,  false, true,  false, 'own', 'own', 'own'),
             (tA, 'despachador', 'pedidos', true, false, false, false, false, false, 'all', 'own', 'own'),
             (tB, 'admin',       'pedidos', true, true,  true,  true,  true,  true,  'all', 'all', 'all')
      ON CONFLICT (tenant_id, role_name, resource) DO UPDATE SET
        can_view = EXCLUDED.can_view, can_create = EXCLUDED.can_create, can_edit = EXCLUDED.can_edit,
        can_delete = EXCLUDED.can_delete, can_export = EXCLUDED.can_export, can_approve = EXCLUDED.can_approve,
        view_scope = EXCLUDED.view_scope, edit_scope = EXCLUDED.edit_scope, delete_scope = EXCLUDED.delete_scope;

      INSERT INTO public.customers (tenant_id, business_name, status) VALUES (tA, 'Cliente ZZ A', 'activo') RETURNING id INTO cA;
      INSERT INTO public.customers (tenant_id, business_name, status) VALUES (tB, 'Cliente ZZ B', 'activo') RETURNING id INTO cB;

      INSERT INTO public.products (tenant_id, name, brand, caliber, quality, shipment_number, available_quantity, price, status, entry_date, created_at)
      VALUES (tA, 'ZZ Pera', 'ZZ', 'C2', 'Q1', 'ZZ-L1', 10.00, 5.00, 'active', DATE '2026-01-01', now() - interval '9 days')
      RETURNING id INTO p1;

      -- pedidos: se insertan como duenio (contexto de confianza)
      INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, origin, subtotal, total_amount)
      VALUES (tA, v_stamp || '-W1', cA, NULL, 'Pending', 'web', 10.00, 10.00) RETURNING id INTO oW1;
      INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, origin, subtotal, total_amount)
      VALUES (tA, v_stamp || '-W2', cA, NULL, 'Pending', 'web', 15.00, 15.00) RETURNING id INTO oW2;
      INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, origin, subtotal, total_amount)
      VALUES (tB, v_stamp || '-B',  cB, NULL, 'Pending', 'web',  7.00,  7.00) RETURNING id INTO oB;
      INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, subtotal, total_amount)
      VALUES (tA, v_stamp || '-L',  cA, uAdm, 'Pending',        10.00, 10.00) RETURNING id INTO oL;
      INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, subtotal, total_amount)
      VALUES (tA, v_stamp || '-AP', cA, uAdm, 'Approved',       10.00, 10.00) RETURNING id INTO oAp;
      INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, subtotal, total_amount)
      VALUES (tA, v_stamp || '-IP', cA, uAdm, 'In Preparation', 10.00, 10.00) RETURNING id INTO oIP;
      INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, subtotal, total_amount)
      VALUES (tA, v_stamp || '-DR', cA, uAdm, 'Draft',          10.00, 10.00) RETURNING id INTO oDr;
      INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, subtotal, total_amount)
      VALUES (tA, v_stamp || '-DE', cA, uAdm, 'Delivered',      10.00, 10.00) RETURNING id INTO oDe;
      INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, subtotal, total_amount)
      VALUES (tA, v_stamp || '-CA', cA, uAdm, 'Cancelled',      10.00, 10.00) RETURNING id INTO oCa;

      INSERT INTO public.order_items (order_id, product_id, quantity, unit_price, total_price) VALUES
        (oW1, p1, 2, 5.00, 10.00),
        (oW2, p1, 3, 5.00, 15.00);

      -- aprobador con scope own: rol sintetico solo en la matriz y en el JWT. NO se captura: V1 es la unica
      -- prueba de comportamiento de la policy ampliada; si no se puede crear, el deploy falla.
      INSERT INTO public.permission_matrix (tenant_id, role_name, resource, can_view, can_create, can_edit, can_delete, can_export, can_approve, view_scope, edit_scope, delete_scope)
      VALUES (tA, 'zzr2b_aprobador', 'pedidos', true, false, false, false, false, true, 'own', 'own', 'own');
      v_apr := true;

      jAdm := jsonb_build_object('sub', uAdm, 'role', 'authenticated', 'app_metadata', jsonb_build_object('tenant_id', tA, 'roles', jsonb_build_array('admin')))::text;
      jSup := jsonb_build_object('sub', uSup, 'role', 'authenticated', 'app_metadata', jsonb_build_object('tenant_id', tA, 'roles', jsonb_build_array('supervisor')))::text;
      jVen := jsonb_build_object('sub', uVen, 'role', 'authenticated', 'app_metadata', jsonb_build_object('tenant_id', tA, 'roles', jsonb_build_array('vendedor')))::text;
      jVe2 := jsonb_build_object('sub', uVe2, 'role', 'authenticated', 'app_metadata', jsonb_build_object('tenant_id', tA, 'roles', jsonb_build_array('vendedor')))::text;
      jDes := jsonb_build_object('sub', uDes, 'role', 'authenticated', 'app_metadata', jsonb_build_object('tenant_id', tA, 'roles', jsonb_build_array('despachador')))::text;
      jIna := jsonb_build_object('sub', uIna, 'role', 'authenticated', 'app_metadata', jsonb_build_object('tenant_id', tA, 'roles', jsonb_build_array('supervisor')))::text;
      jApr := jsonb_build_object('sub', uApr, 'role', 'authenticated', 'app_metadata', jsonb_build_object('tenant_id', tA, 'roles', jsonb_build_array('zzr2b_aprobador')))::text;
      jAdB := jsonb_build_object('sub', uAdB, 'role', 'authenticated', 'app_metadata', jsonb_build_object('tenant_id', tB, 'roles', jsonb_build_array('admin')))::text;
      jCus := jsonb_build_object('sub', uCus, 'role', 'authenticated')::text;

      -- ================================================================ control del entorno
      -- si alguna policy extra deja a un vendedor own ver pedidos ajenos, las aserciones negativas de
      -- visibilidad no prueban nada: se omiten con NOTICE (no es un fallo de esta migracion)
      v_iso := pg_temp.zz_q(jVen, 'authenticated', format(c_see, oCa)) = '0';
      IF NOT v_iso THEN
        RAISE NOTICE 'R2B VERIFY: en este entorno un vendedor own ve pedidos ajenos: se omiten las aserciones negativas de visibilidad';
      END IF;

      -- ================================================================ permisos (nada cambia)
      PERFORM pg_temp.zz_ex('P1 anon',                    pg_temp.zz_try(c_anon, 'anon',          format(c_asg, ARRAY[oW1], uVe2)), '42501');
      PERFORM pg_temp.zz_ex('P2 cliente de tienda',       pg_temp.zz_try(jCus,   'authenticated', format(c_asg, ARRAY[oW1], uVe2)), '42501');
      PERFORM pg_temp.zz_ex('P3 vendedor sin aprobar',    pg_temp.zz_try(jVen,   'authenticated', format(c_asg, ARRAY[oW1], uVe2)), '42501');
      PERFORM pg_temp.zz_ex('P4 despachador',             pg_temp.zz_try(jDes,   'authenticated', format(c_asg, ARRAY[oW1], uVe2)), '42501');
      PERFORM pg_temp.zz_ex('P5 supervisor inactivo',     pg_temp.zz_try(jIna,   'authenticated', format(c_asg, ARRAY[oW1], uVe2)), '42501');
      PERFORM pg_temp.zz_chk('P6 nada cambio tras los rechazos de permiso',
        (SELECT seller_id IS NULL FROM public.orders WHERE id = oW1)
        AND (SELECT seller_id = uAdm FROM public.orders WHERE id = oAp));

      -- ================================================================ 22023: lista de ids invalida
      PERFORM pg_temp.zz_ex('B1 lista NULL',          pg_temp.zz_try(jAdm, 'authenticated', format(c_asg, NULL::uuid[], uVe2)), '22023');
      PERFORM pg_temp.zz_ex('B2 lista vacia',         pg_temp.zz_try(jAdm, 'authenticated', format(c_asg, '{}'::uuid[], uVe2)), '22023');
      PERFORM pg_temp.zz_ex('B3 101 ids',             pg_temp.zz_try(jAdm, 'authenticated', format(c_asg, array_fill(oW1, ARRAY[101]), uVe2)), '22023');
      PERFORM pg_temp.zz_ex('B4 lista con un id NULL', pg_temp.zz_try(jAdm, 'authenticated', format(c_asg, ARRAY[oW1, NULL]::uuid[], uVe2)), '22023');

      -- ================================================================ WA006: vendedor invalido (toda la llamada)
      PERFORM pg_temp.zz_ex('S1 vendedor NULL',          pg_temp.zz_try(jAdm, 'authenticated', format(c_asg, ARRAY[oW1, oAp], NULL::uuid)), 'WA006');
      PERFORM pg_temp.zz_ex('S2 vendedor despachador',   pg_temp.zz_try(jAdm, 'authenticated', format(c_asg, ARRAY[oW1, oAp], uDes)), 'WA006');
      PERFORM pg_temp.zz_ex('S3 vendedor inactivo',      pg_temp.zz_try(jAdm, 'authenticated', format(c_asg, ARRAY[oW1, oAp], uIna)), 'WA006');
      PERFORM pg_temp.zz_ex('S4 vendedor de otro tenant', pg_temp.zz_try(jAdm, 'authenticated', format(c_asg, ARRAY[oW1, oAp], uAdB)), 'WA006');
      PERFORM pg_temp.zz_ex('S5 vendedor inexistente',   pg_temp.zz_try(jAdm, 'authenticated', format(c_asg, ARRAY[oW1, oAp], gen_random_uuid())), 'WA006');
      PERFORM pg_temp.zz_ex('S6 cliente de tienda como vendedor', pg_temp.zz_try(jAdm, 'authenticated', format(c_asg, ARRAY[oW1, oAp], uCus)), 'WA006');
      PERFORM pg_temp.zz_chk('S7 nada cambio tras los vendedores invalidos',
        (SELECT seller_id IS NULL FROM public.orders WHERE id = oW1)
        AND (SELECT seller_id = uAdm FROM public.orders WHERE id = oAp));

      -- ================================================================ asignacion OK
      v_res := pg_temp.zz_q(jAdm, 'authenticated', format(c_asg, ARRAY[oW1, oL, oAp, oIP], uVe2));
      PERFORM pg_temp.zz_ex('H1 web Pending',      pg_temp.zz_st(v_res, oW1), 'OK');
      PERFORM pg_temp.zz_ex('H1 Pending legacy',   pg_temp.zz_st(v_res, oL),  'OK');
      PERFORM pg_temp.zz_ex('H1 Approved',         pg_temp.zz_st(v_res, oAp), 'OK');
      PERFORM pg_temp.zz_ex('H1 In Preparation',   pg_temp.zz_st(v_res, oIP), 'OK');
      PERFORM pg_temp.zz_chk('H2 vendedor asignado y estado/origen intactos',
        (SELECT count(*) = 4 FROM public.orders WHERE id IN (oW1, oL, oAp, oIP) AND seller_id = uVe2)
        AND (SELECT status = 'Pending' AND origin = 'web' FROM public.orders WHERE id = oW1)
        AND (SELECT status = 'Pending' AND origin = 'interno' FROM public.orders WHERE id = oL)
        AND (SELECT status = 'Approved' FROM public.orders WHERE id = oAp)
        AND (SELECT status = 'In Preparation' FROM public.orders WHERE id = oIP));
      PERFORM pg_temp.zz_chk('H3 stock e items sin cambios (Pera 10, item de W1 intacto)',
        (SELECT available_quantity = 10 FROM public.products WHERE id = p1)
        AND (SELECT count(*) = 1 AND bool_and(quantity = 2) FROM public.order_items WHERE order_id = oW1));
      PERFORM pg_temp.zz_chk('H4 forma del resultado: 4 entradas {id, ok, code, order_number}',
        (SELECT jsonb_array_length(j) = 4
                AND (SELECT bool_and(e ? 'id' AND e ? 'ok' AND e ? 'code' AND e ? 'order_number') FROM jsonb_array_elements(j) e)
                AND (SELECT e ->> 'order_number' FROM jsonb_array_elements(j) e WHERE e ->> 'id' = oW1::text) = v_stamp || '-W1'
           FROM (SELECT pg_temp.zz_json(v_res) AS j) s));
      PERFORM pg_temp.zz_chk('H5 la marca web_order_op quedo limpia', coalesce(current_setting('teknergy.web_order_op', true), '') = '');

      v_res := pg_temp.zz_q(jAdm, 'authenticated', format(c_asg, array_fill(oW1, ARRAY[100]), uVe2));
      PERFORM pg_temp.zz_ex('H6 100 ids repetidos + mismo vendedor (idempotente)', pg_temp.zz_st(v_res, oW1), 'OK');
      PERFORM pg_temp.zz_chk('H7 ids deduplicados: una sola entrada y el vendedor sigue',
        jsonb_array_length(pg_temp.zz_json(v_res)) = 1
        AND (SELECT seller_id = uVe2 FROM public.orders WHERE id = oW1));

      IF v_apr THEN
        v_res := pg_temp.zz_q(jApr, 'authenticated', format(c_asg, ARRAY[oL], uVen));
        PERFORM pg_temp.zz_ex('H8 aprobador con scope own asigna', pg_temp.zz_st(v_res, oL), 'OK');
        PERFORM pg_temp.zz_chk('H9 Pending legacy reasignado al vendedor', (SELECT seller_id = uVen FROM public.orders WHERE id = oL));
      END IF;

      -- ================================================================ lote parcial (el 2do no es asignable)
      v_res := pg_temp.zz_q(jSup, 'authenticated', format(c_asg, ARRAY[oAp, oDe, oIP], uVen));
      PERFORM pg_temp.zz_ex('L1 Approved en lote',       pg_temp.zz_st(v_res, oAp), 'OK');
      PERFORM pg_temp.zz_ex('L2 Delivered en lote',      pg_temp.zz_st(v_res, oDe), 'WA001');
      PERFORM pg_temp.zz_ex('L3 In Preparation en lote', pg_temp.zz_st(v_res, oIP), 'OK');
      PERFORM pg_temp.zz_chk('L4 los validos cambiaron y el entregado no',
        (SELECT seller_id = uVen FROM public.orders WHERE id = oAp)
        AND (SELECT seller_id = uVen FROM public.orders WHERE id = oIP)
        AND (SELECT seller_id = uAdm AND status = 'Delivered' FROM public.orders WHERE id = oDe));

      -- ================================================================ estados no asignables
      v_res := pg_temp.zz_q(jAdm, 'authenticated', format(c_asg, ARRAY[oDr, oDe, oCa], uVe2));
      PERFORM pg_temp.zz_ex('F1 Draft',     pg_temp.zz_st(v_res, oDr), 'WA001');
      PERFORM pg_temp.zz_ex('F2 Delivered', pg_temp.zz_st(v_res, oDe), 'WA001');
      PERFORM pg_temp.zz_ex('F3 Cancelled', pg_temp.zz_st(v_res, oCa), 'WA001');
      PERFORM pg_temp.zz_chk('F4 vendedor y estado intactos',
        (SELECT count(*) = 3 FROM public.orders WHERE id IN (oDr, oDe, oCa) AND seller_id = uAdm)
        AND (SELECT status = 'Draft' FROM public.orders WHERE id = oDr)
        AND (SELECT status = 'Cancelled' FROM public.orders WHERE id = oCa));

      -- ================================================================ WA004: ajeno o inexistente
      v_res := pg_temp.zz_q(jAdm, 'authenticated', format(c_asg, ARRAY[oB, vRnd], uVe2));
      PERFORM pg_temp.zz_ex('T1 pedido de otro tenant', pg_temp.zz_st(v_res, oB),   'WA004');
      PERFORM pg_temp.zz_ex('T2 pedido inexistente',    pg_temp.zz_st(v_res, vRnd), 'WA004');
      PERFORM pg_temp.zz_chk('T3 WA004 sin numero de pedido y el pedido ajeno intacto',
        (SELECT bool_and(e -> 'order_number' = 'null'::jsonb) FROM jsonb_array_elements(pg_temp.zz_json(v_res)) e)
        AND (SELECT seller_id IS NULL FROM public.orders WHERE id = oB));
      v_res := pg_temp.zz_q(jAdB, 'authenticated', format(c_asg, ARRAY[oW1], uAdB));
      PERFORM pg_temp.zz_ex('T4 admin de otro tenant sobre un pedido de A', pg_temp.zz_st(v_res, oW1), 'WA004');
      PERFORM pg_temp.zz_chk('T5 el pedido de A no cambio', (SELECT seller_id = uVe2 FROM public.orders WHERE id = oW1));

      -- ================================================================ policy orders_select_web_pending
      IF v_apr THEN
        PERFORM pg_temp.zz_chk('V1 aprobador con scope own ve el web Pending asignado a otro',
          pg_temp.zz_q(jApr, 'authenticated', format(c_see, oW1)) = '1');
      END IF;
      PERFORM pg_temp.zz_chk('V2 el vendedor asignado ve su web Pending',
        pg_temp.zz_q(jVe2, 'authenticated', format(c_see, oW1)) = '1');
      IF v_iso THEN
        PERFORM pg_temp.zz_chk('V3 otro vendedor own (sin aprobar) NO ve el web Pending asignado ajeno',
          pg_temp.zz_q(jVen, 'authenticated', format(c_see, oW1)) = '0');
      END IF;
      PERFORM pg_temp.zz_chk('V4 vendedor own ve el web Pending sin vendedor',
        pg_temp.zz_q(jVen, 'authenticated', format(c_see, oW2)) = '1');
      PERFORM pg_temp.zz_chk('V5 admin de otro tenant NO ve el web Pending asignado',
        pg_temp.zz_q(jAdB, 'authenticated', format(c_see, oW1)) = '0');

      -- ================================================================ WA005 intacto sobre un web Pending asignado
      v_snap1 := pg_temp.zz_snap(oW1);
      CREATE TEMP TABLE zz_atk (ord serial, label text, stmt text) ON COMMIT DROP;
      INSERT INTO zz_atk (label, stmt) VALUES
        ('k1 cambiar vendedor directo', format($q$UPDATE public.orders SET seller_id = %L WHERE id = %L$q$, uVen, oW1)),
        ('k2 quitar vendedor',          format($q$UPDATE public.orders SET seller_id = NULL WHERE id = %L$q$, oW1)),
        ('k3 notas',                    format($q$UPDATE public.orders SET notes = 'hack' WHERE id = %L$q$, oW1)),
        ('k4 aprobar por update',       format($q$UPDATE public.orders SET status = 'Approved' WHERE id = %L$q$, oW1)),
        ('k5 borrar el pedido',         format($q$DELETE FROM public.orders WHERE id = %L$q$, oW1));

      FOR v_atk IN SELECT * FROM zz_atk ORDER BY ord LOOP
        -- authenticated: la RLS puede frenarlo antes (0 filas / 42501) o el guard (WA005)
        v_txt := pg_temp.zz_try(jAdm, 'authenticated', v_atk.stmt);
        IF split_part(v_txt, '|', 1) NOT IN ('WA005', '42501', 'OK') THEN
          INSERT INTO zz_fail VALUES (format('%s como authenticated: resultado inesperado "%s"', v_atk.label, v_txt));
        END IF;
        IF v_svc THEN
          -- service_role (BYPASSRLS): solo el guard lo frena => WA005 estricto
          PERFORM pg_temp.zz_ex(v_atk.label || ' como service_role', pg_temp.zz_try(c_svc, 'service_role', v_atk.stmt), 'WA005');
        END IF;
        -- con la marca de ESE pedido fijada por el cliente: sigue bloqueado (current_user es un rol de API)
        PERFORM set_config('teknergy.web_order_op', oW1::text, true);
        v_txt := pg_temp.zz_try(jAdm, 'authenticated', v_atk.stmt);
        IF split_part(v_txt, '|', 1) NOT IN ('WA005', '42501', 'OK') THEN
          INSERT INTO zz_fail VALUES (format('%s como authenticated CON la marca: resultado inesperado "%s"', v_atk.label, v_txt));
        END IF;
        IF v_svc THEN
          PERFORM pg_temp.zz_ex(v_atk.label || ' como service_role CON la marca', pg_temp.zz_try(c_svc, 'service_role', v_atk.stmt), 'WA005');
        END IF;
        PERFORM set_config('teknergy.web_order_op', '', true);
      END LOOP;

      -- contexto de duenio: sin marca, o con la marca de OTRO pedido => WA005
      BEGIN
        UPDATE public.orders SET seller_id = uVen WHERE id = oW1;
        INSERT INTO zz_fail VALUES ('W1 el duenio SIN marca pudo cambiar el vendedor de un web Pending');
      EXCEPTION WHEN SQLSTATE 'WA005' THEN NULL; END;
      PERFORM set_config('teknergy.web_order_op', oW2::text, true);
      BEGIN
        UPDATE public.orders SET seller_id = uVen WHERE id = oW1;
        INSERT INTO zz_fail VALUES ('W2 la marca de otro pedido autorizo cambiar el vendedor');
      EXCEPTION WHEN SQLSTATE 'WA005' THEN NULL; END;
      PERFORM set_config('teknergy.web_order_op', '', true);

      v_snap2 := pg_temp.zz_snap(oW1);
      PERFORM pg_temp.zz_chk('W3 tras todos los ataques el web Pending asignado quedo IDENTICO', v_snap1 = v_snap2);
      PERFORM pg_temp.zz_chk('W4 el stock no se movio', (SELECT available_quantity = 10 FROM public.products WHERE id = p1));

      -- ================================================================ aprobar: conserva el vendedor asignado
      PERFORM pg_temp.zz_ex('A1 supervisor aprueba el web Pending asignado', pg_temp.zz_try(jSup, 'authenticated', format(c_appr, oW1)), 'OK');
      PERFORM pg_temp.zz_chk('A2 Approved, vendedor asignado conservado, stock descontado una vez (Pera 10->8)',
        (SELECT status = 'Approved' AND seller_id = uVe2 FROM public.orders WHERE id = oW1)
        AND (SELECT available_quantity = 8 FROM public.products WHERE id = p1));
      PERFORM pg_temp.zz_ex('A3 admin aprueba el web Pending sin vendedor', pg_temp.zz_try(jAdm, 'authenticated', format(c_appr, oW2)), 'OK');
      PERFORM pg_temp.zz_chk('A4 sin vendedor => vendedor = quien aprobo, stock (Pera 8->5)',
        (SELECT status = 'Approved' AND seller_id = uAdm FROM public.orders WHERE id = oW2)
        AND (SELECT available_quantity = 5 FROM public.products WHERE id = p1));
      PERFORM pg_temp.zz_ex('A5 doble aprobacion', pg_temp.zz_try(jAdm, 'authenticated', format(c_appr, oW1)), 'WA001');
      PERFORM pg_temp.zz_chk('A6 sin segundo descuento y el vendedor no cambio',
        (SELECT available_quantity = 5 FROM public.products WHERE id = p1)
        AND (SELECT seller_id = uVe2 FROM public.orders WHERE id = oW1));
      PERFORM pg_temp.zz_chk('A7 la marca web_order_op quedo limpia tras aprobar', coalesce(current_setting('teknergy.web_order_op', true), '') = '');

      -- un web ya aprobado se reasigna como cualquier Approved, sin mover stock
      v_res := pg_temp.zz_q(jAdm, 'authenticated', format(c_asg, ARRAY[oW1], uVen));
      PERFORM pg_temp.zz_ex('A8 reasignar un web Approved', pg_temp.zz_st(v_res, oW1), 'OK');
      PERFORM pg_temp.zz_chk('A9 reasignado, sigue Approved y el stock no se movio (Pera 5)',
        (SELECT status = 'Approved' AND seller_id = uVen FROM public.orders WHERE id = oW1)
        AND (SELECT available_quantity = 5 FROM public.products WHERE id = p1));

      SELECT string_agg(msg, E'\n - ') INTO v_fail FROM zz_fail;
    END IF;

    RAISE EXCEPTION 'r2b_sentinel' USING ERRCODE = 'ZZ001', DETAIL = coalesce(v_fail, '');
  EXCEPTION WHEN SQLSTATE 'ZZ001' THEN
    GET STACKED DIAGNOSTICS v_fail = PG_EXCEPTION_DETAIL;   -- fixtures, GUCs y rol deshechos
  END;

  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('teknergy.web_order_op', '', true);

  -- las variables de plpgsql sobreviven al rollback del sub-bloque: si se omitio, el log dice POR QUE
  IF NOT v_ready THEN
    RAISE NOTICE 'R2B VERIFY: bloque de comportamiento OMITIDO (no se verifico assign_order_seller / approve / policy en ejecucion). Motivo: %',
      coalesce(v_err, 'desconocido');
  END IF;

  IF coalesce(v_fail, '') <> '' THEN
    RAISE EXCEPTION E'R2B VERIFY FAIL (comportamiento):\n - %', v_fail;
  END IF;
END
$verify_behavior$;

COMMIT;
