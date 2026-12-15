-- =============================================================================
-- R3b - Despacho en servidor (change: rediseno-r3b-despacho-servidor)
--
-- QUE HACE (solo CREATE OR REPLACE FUNCTION; sin DDL de tablas, policies ni triggers)
--   Cuatro RPC SECURITY DEFINER pasan a ser el camino de escritura de Despacho. Las cuatro:
--   search_path = public, pg_temp; assert_internal_user() (personal interno ACTIVO del tenant de las
--   claims) + has_permission(...) => si no, 42501; el pedido se bloquea FOR UPDATE ANTES de leer su
--   estado; un unico UPDATE de orders; GRANT EXECUTE solo a authenticated.
--   En las tres RPC de un pedido, p_order_id NULL => 22023 (llamada invalida, antes de bloquear).
--
--   * start_order_preparation(p_order_id uuid) RETURNS text (order_number)
--       has_permission('despacho', 'edit'). Solo Approved -> In Preparation;
--       handled_by = COALESCE(handled_by, auth.uid()) (conserva el despachador asignado);
--       shipped_at = now() (hora del servidor).
--   * confirm_order_delivery(p_order_id uuid) RETURNS text
--       has_permission('despacho', 'edit'). Solo In Preparation -> Delivered; delivered_at = now().
--   * cancel_dispatch_order(p_order_id uuid) RETURNS text
--       has_permission('despacho', 'delete'). Solo Approved / In Preparation -> Cancelled.
--       El stock lo devuelve el trigger existente on_order_cancelled, UNA vez (la RPC no lo toca;
--       Cancelled -> Cancelled no es posible: WA001 antes del UPDATE).
--   * assign_order_dispatcher(p_order_ids uuid[], p_dispatcher_id uuid) RETURNS jsonb
--       has_permission('pedidos', 'approve') (igual que asignar vendedor; un despachador no reasigna).
--       1..100 ids, ninguno NULL (si no => 22023, toda la llamada). p_dispatcher_id NULL = quitar
--       despachador (solo en Approved). Si no es NULL se valida UNA vez: perfil del mismo tenant,
--       activo y con rol despachador/admin/supervisor (si no => WA006, toda la llamada).
--       ids dedup + bloqueo ORDER BY o.id FOR UPDATE (orden deterministico, sin deadlocks).
--       Por pedido, en su propio sub-bloque (uno que falle no deshace los demas):
--         WA004 inexistente o de otro tenant (indistinguibles)
--         WA001 estado fuera de {Approved, In Preparation}, o NULL sobre In Preparation
--         mismo despachador => ok sin UPDATE (idempotente)
--         si no: UPDATE SOLO de handled_by.
--       Devuelve [{ "id", "ok", "code", "order_number" }] (un elemento por id distinto, orden por id).
--       OJO: `code` por pedido puede traer un SQLSTATE crudo FUERA del conjunto documentado (lo que
--       capture el sub-bloque EXCEPTION WHEN OTHERS, ej. 40P01, 55P03, 23xxx); el front lo mapea a
--       'generic'.
--
--   Un web Pending nunca se toca: las cuatro RPC responden WA001 ANTES de cualquier UPDATE, asi que el
--   guard WA005 (20261215100000) no interviene y no se usa su marca transaccional.
--
-- CODIGOS (SQLSTATE): 42501 sin permiso / no es personal interno, 22023 argumento invalido (lista de
--   ids invalida en assign, p_order_id NULL en las otras tres), WA001 estado invalido, WA004 pedido
--   inexistente o ajeno, WA006 despachador invalido.
--
-- CONCURRENCIA: la exclusion entre llamadas simultaneas descansa en el DISENO (FOR UPDATE antes de leer
--   el estado + UPDATE con el estado esperado en el WHERE + ROW_COUNT). La autoverificacion NO ejecuta
--   carreras reales (una migracion es una sola sesion): solo prueba la segunda llamada SECUENCIAL
--   (=> WA001) y verifica en el catalogo que el bloqueo exista y preceda al UPDATE.
--
-- LIMITE CONOCIDO (fuera de alcance, NO cerrado): un UPDATE directo por PostgREST sobre orders sigue
--   siendo posible para quien la RLS se lo permita; estas RPC no lo impiden. Se cerrara con un guard
--   de columnas en un cambio posterior.
--
-- lock_timeout 3s: CREATE OR REPLACE y la autoverificacion bloquean filas de orders; si hay trafico
--   que las retiene, la migracion falla rapido (reintentar) en vez de encolar y bloquear el panel.
--
-- AUTOVERIFICACION (cualquier fallo => RAISE EXCEPTION => rollback total)
--   A. catalogo (siempre estricta): 4 firmas exactas (una sola por nombre), DEFINER, search_path,
--      privilegios (authenticated si; anon/service_role/PUBLIC no), assert_internal_user() + permiso
--      correcto con 42501 y en ese orden antes del bloqueo, FOR UPDATE antes del UPDATE, un unico
--      UPDATE, nunca stock / marca web / metadata del JWT, COALESCE de handled_by y timestamps now(),
--      assign con ORDER BY o.id FOR UPDATE, sub-bloque, validacion de rol/activo y codigos; entorno:
--      on_order_cancelled y aa_guard_pedido_web_orders habilitados, orders_seller_required_chk existe.
--   B. comportamiento con fixtures (centinela ZZ001: todo se deshace). Solo se omite (NOTICE con el
--      motivo) si has_table_privilege(current_user, 'auth.users', 'INSERT') es falso (se decide ANTES de
--      escribir); si hay privilegio, cualquier fallo (incluido el INSERT en auth.users y sus triggers)
--      hace fallar el deploy. Las aserciones de stock son por DELTA (no dependen del trigger de alta).
--      La auditoria (tr_audit_orders) solo se informa con NOTICE 'R3B VERIFY AVISO' (fn_capture_audit
--      traga sus errores); la idempotencia se prueba estrictamente por ctid.
--
-- Rollback: supabase/rollback/20261225090000_despacho_rpcs.down.sql
-- Requiere: assert_internal_user (20261129090000), has_permission (20261124090000),
--           orders.handled_by/shipped_at/delivered_at (20260305161843), on_order_cancelled
--           (20260311030000), orders_seller_required_chk (20261208090000), guard WA005 (20261215100000).
-- =============================================================================

BEGIN;

SET LOCAL lock_timeout = '3s';

-- >>> IMPLEMENTACION

-- -----------------------------------------------------------------------------
-- 1. start_order_preparation: Approved -> In Preparation
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.start_order_preparation(p_order_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  v_tenant  uuid;
  v_order   record;
  v_n       int;
BEGIN
  -- personal interno ACTIVO del tenant de las claims (cliente de tienda / anon => 42501)
  v_tenant := public.assert_internal_user();
  IF NOT public.has_permission('despacho', 'edit') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_order_id IS NULL THEN
    RAISE EXCEPTION 'invalid_order_id: se esperaba un pedido' USING ERRCODE = '22023';
  END IF;

  -- el pedido, bloqueado ANTES de leer su estado: un segundo inicio espera aqui, lee
  -- 'In Preparation' y falla (WA001). Un pedido ajeno es indistinguible de uno inexistente.
  SELECT o.order_number, o.status INTO v_order
    FROM public.orders o
   WHERE o.id = p_order_id AND o.tenant_id = v_tenant
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'order_not_found' USING ERRCODE = 'WA004';
  END IF;
  IF v_order.status <> 'Approved' THEN
    RAISE EXCEPTION 'invalid_state: el pedido % no esta aprobado (estado %)', v_order.order_number, v_order.status
      USING ERRCODE = 'WA001';
  END IF;

  -- conserva el despachador asignado; si no hay, queda quien inicia. Hora del servidor.
  UPDATE public.orders
     SET status = 'In Preparation', handled_by = COALESCE(handled_by, auth.uid()), shipped_at = now()
   WHERE id = p_order_id AND tenant_id = v_tenant AND status = 'Approved';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'invalid_state: no se pudo iniciar la preparacion del pedido %', v_order.order_number
      USING ERRCODE = 'WA001';
  END IF;

  RETURN v_order.order_number;
END;
$$;

REVOKE ALL ON FUNCTION public.start_order_preparation(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.start_order_preparation(uuid) TO authenticated;

-- -----------------------------------------------------------------------------
-- 2. confirm_order_delivery: In Preparation -> Delivered
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.confirm_order_delivery(p_order_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  v_tenant  uuid;
  v_order   record;
  v_n       int;
BEGIN
  v_tenant := public.assert_internal_user();
  IF NOT public.has_permission('despacho', 'edit') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_order_id IS NULL THEN
    RAISE EXCEPTION 'invalid_order_id: se esperaba un pedido' USING ERRCODE = '22023';
  END IF;

  SELECT o.order_number, o.status INTO v_order
    FROM public.orders o
   WHERE o.id = p_order_id AND o.tenant_id = v_tenant
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'order_not_found' USING ERRCODE = 'WA004';
  END IF;
  IF v_order.status <> 'In Preparation' THEN
    RAISE EXCEPTION 'invalid_state: el pedido % no esta en preparacion (estado %)', v_order.order_number, v_order.status
      USING ERRCODE = 'WA001';
  END IF;

  UPDATE public.orders
     SET status = 'Delivered', delivered_at = now()
   WHERE id = p_order_id AND tenant_id = v_tenant AND status = 'In Preparation';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'invalid_state: no se pudo confirmar la entrega del pedido %', v_order.order_number
      USING ERRCODE = 'WA001';
  END IF;

  RETURN v_order.order_number;
END;
$$;

REVOKE ALL ON FUNCTION public.confirm_order_delivery(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.confirm_order_delivery(uuid) TO authenticated;

-- -----------------------------------------------------------------------------
-- 3. cancel_dispatch_order: Approved / In Preparation -> Cancelled
--    (la devolucion de inventario la hace el trigger on_order_cancelled, una sola vez)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cancel_dispatch_order(p_order_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  v_tenant  uuid;
  v_order   record;
  v_n       int;
BEGIN
  v_tenant := public.assert_internal_user();
  IF NOT public.has_permission('despacho', 'delete') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_order_id IS NULL THEN
    RAISE EXCEPTION 'invalid_order_id: se esperaba un pedido' USING ERRCODE = '22023';
  END IF;

  SELECT o.order_number, o.status INTO v_order
    FROM public.orders o
   WHERE o.id = p_order_id AND o.tenant_id = v_tenant
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'order_not_found' USING ERRCODE = 'WA004';
  END IF;
  IF v_order.status NOT IN ('Approved', 'In Preparation') THEN
    RAISE EXCEPTION 'invalid_state: el pedido % no se puede cancelar desde despacho (estado %)', v_order.order_number, v_order.status
      USING ERRCODE = 'WA001';
  END IF;

  UPDATE public.orders
     SET status = 'Cancelled'
   WHERE id = p_order_id AND tenant_id = v_tenant AND status IN ('Approved', 'In Preparation');
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'invalid_state: no se pudo cancelar el pedido %', v_order.order_number
      USING ERRCODE = 'WA001';
  END IF;

  RETURN v_order.order_number;
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_dispatch_order(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cancel_dispatch_order(uuid) TO authenticated;

-- -----------------------------------------------------------------------------
-- 4. assign_order_dispatcher: asignar / reasignar / quitar despachador de 1..100 pedidos
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.assign_order_dispatcher(p_order_ids uuid[], p_dispatcher_id uuid)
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
  v_tenant := public.assert_internal_user();
  IF NOT public.has_permission('pedidos', 'approve') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  -- 1..100 ids y ninguno NULL: es un error de la llamada, no de un pedido
  IF p_order_ids IS NULL OR cardinality(p_order_ids) = 0 OR cardinality(p_order_ids) > c_max_ids
     OR EXISTS (SELECT 1 FROM unnest(p_order_ids) AS x WHERE x IS NULL) THEN
    RAISE EXCEPTION 'invalid_order_ids: se esperan entre 1 y % pedidos', c_max_ids USING ERRCODE = '22023';
  END IF;

  -- el despachador (uno para todo el lote; NULL = quitar): activo, del tenant de la sesion y con rol.
  -- FOR SHARE: su perfil no puede desactivarse / cambiar de rol entre esta validacion y el COMMIT.
  IF p_dispatcher_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.user_profiles up
        WHERE up.id = p_dispatcher_id
          AND up.tenant_id = v_tenant
          AND coalesce(up.is_active, true)
          AND up.role && ARRAY['despachador', 'admin', 'supervisor']::text[]
          FOR SHARE
     ) THEN
    RAISE EXCEPTION 'invalid_dispatcher: el despachador no es valido para este tenant' USING ERRCODE = 'WA006';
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
      SELECT o.order_number, o.status, o.handled_by INTO v_order
        FROM public.orders o
       WHERE o.id = v_id AND o.tenant_id = v_tenant;
      IF NOT FOUND THEN
        v_code := 'WA004';
      ELSE
        v_number := v_order.order_number;
        IF v_order.status NOT IN ('Approved', 'In Preparation') THEN
          v_code := 'WA001';
        ELSIF p_dispatcher_id IS NULL AND v_order.status <> 'Approved' THEN
          -- un pedido en preparacion debe tener responsable
          v_code := 'WA001';
        ELSIF v_order.handled_by IS DISTINCT FROM p_dispatcher_id THEN
          UPDATE public.orders SET handled_by = p_dispatcher_id
           WHERE id = v_id AND tenant_id = v_tenant AND status IN ('Approved', 'In Preparation')
             AND (p_dispatcher_id IS NOT NULL OR status = 'Approved');
          GET DIAGNOSTICS v_n = ROW_COUNT;
          IF v_n <> 1 THEN
            v_code := 'WA001';
          END IF;
        END IF;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      v_code := SQLSTATE;
    END;

    v_result := v_result || jsonb_build_array(jsonb_build_object(
                  'id', v_id, 'ok', v_code IS NULL, 'code', v_code, 'order_number', v_number));
  END LOOP;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.assign_order_dispatcher(uuid[], uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.assign_order_dispatcher(uuid[], uuid) TO authenticated;

-- >>> AUTOVERIFICACION

-- -----------------------------------------------------------------------------
-- AUTOVERIFICACION A: catalogo (siempre estricta)
-- -----------------------------------------------------------------------------
DO $verify_catalog$
DECLARE
  r       record;
  v_oid   oid;
  v_n     int;
  v_seen  int := 0;
  v_src   text;
  v_lock  int;
  v_upd   int;
BEGIN
  FOR r IN SELECT * FROM (VALUES
      ('start_order_preparation', 'start_order_preparation(uuid)',           'p_order_id uuid',                          'text',  'despacho', 'edit'),
      ('confirm_order_delivery',  'confirm_order_delivery(uuid)',            'p_order_id uuid',                          'text',  'despacho', 'edit'),
      ('cancel_dispatch_order',   'cancel_dispatch_order(uuid)',             'p_order_id uuid',                          'text',  'despacho', 'delete'),
      ('assign_order_dispatcher', 'assign_order_dispatcher(uuid[],uuid)',    'p_order_ids uuid[], p_dispatcher_id uuid', 'jsonb', 'pedidos',  'approve')
    ) AS t(fname, sig, fargs, fret, res, act)
  LOOP
    v_seen := v_seen + 1;

    -- existe exactamente una vez (sin sobrecargas) y con la firma exacta
    SELECT count(*) INTO v_n
      FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
     WHERE ns.nspname = 'public' AND p.proname = r.fname;
    v_oid := to_regprocedure('public.' || r.sig);
    IF v_n <> 1 OR v_oid IS NULL THEN
      RAISE EXCEPTION 'R3B VERIFY FAIL: % debe existir exactamente una vez (hay %)', r.sig, v_n;
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_proc p
       WHERE p.oid = v_oid
         AND pg_get_function_arguments(p.oid) = r.fargs
         AND pg_get_function_result(p.oid) = r.fret
         AND p.prosecdef
         AND p.proconfig IS NOT NULL
         AND EXISTS (SELECT 1 FROM unnest(p.proconfig) c WHERE c ~* '^search_path="?public"?,\s*"?pg_temp"?$')
    ) THEN
      RAISE EXCEPTION 'R3B VERIFY FAIL: % debe ser SECURITY DEFINER con search_path = public, pg_temp y firma (%) -> %', r.sig, r.fargs, r.fret;
    END IF;

    -- privilegios: solo authenticated
    IF NOT has_function_privilege('authenticated', v_oid, 'EXECUTE')
       OR has_function_privilege('anon', v_oid, 'EXECUTE')
       OR has_function_privilege('service_role', v_oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'R3B VERIFY FAIL: % solo debe ser ejecutable por authenticated', r.sig;
    END IF;
    SELECT count(*) INTO v_n
      FROM pg_proc p, LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
     WHERE p.oid = v_oid AND a.grantee = 0 AND a.privilege_type = 'EXECUTE';
    IF v_n <> 0 THEN
      RAISE EXCEPTION 'R3B VERIFY FAIL: % sigue ejecutable por PUBLIC', r.sig;
    END IF;

    SELECT p.prosrc INTO v_src FROM pg_proc p WHERE p.oid = v_oid;

    -- autorizacion: assert_internal_user() -> has_permission(res, act) -> 42501, antes del bloqueo
    IF strpos(v_src, 'assert_internal_user()') = 0
       OR strpos(v_src, format('has_permission(%L, %L)', r.res, r.act)) = 0
       OR v_src !~ 'ERRCODE = ''42501''' THEN
      RAISE EXCEPTION 'R3B VERIFY FAIL: % no exige assert_internal_user() + has_permission(%, %) con 42501', r.sig, r.res, r.act;
    END IF;
    v_lock := strpos(v_src, 'FOR UPDATE');
    v_upd  := strpos(v_src, 'UPDATE public.orders');
    IF strpos(v_src, 'assert_internal_user()') > strpos(v_src, format('has_permission(%L, %L)', r.res, r.act))
       OR v_lock = 0 OR v_upd = 0
       OR strpos(v_src, format('has_permission(%L, %L)', r.res, r.act)) > v_lock
       OR v_lock > v_upd THEN
      RAISE EXCEPTION 'R3B VERIFY FAIL: % debe autorizar, luego bloquear (FOR UPDATE) y recien despues actualizar', r.sig;
    END IF;

    -- exactamente un UPDATE y solo de orders
    IF (SELECT count(*) FROM regexp_matches(v_src, 'update\s+public\.', 'gi')) <> 1
       OR (SELECT count(*) FROM regexp_matches(v_src, 'update\s+public\.orders\s', 'gi')) <> 1
       OR (SELECT count(*) FROM regexp_matches(v_src, '\mupdate\s+("?[a-z_]+"?\.)?"?[a-z_]+"?\s+set\M', 'gi')) <> 1 THEN
      RAISE EXCEPTION 'R3B VERIFY FAIL: % debe tener un unico UPDATE y solo de public.orders', r.sig;
    END IF;

    -- nunca stock, marca WA005 ni metadata del JWT
    IF v_src ~* 'products' THEN
      RAISE EXCEPTION 'R3B VERIFY FAIL: % no debe referenciar el inventario (lo mueve solo el trigger)', r.sig;
    END IF;
    IF v_src ~* 'web_order_op' THEN
      RAISE EXCEPTION 'R3B VERIFY FAIL: % no debe usar la marca transaccional del guard WA005', r.sig;
    END IF;
    IF v_src ~* '_metadata' THEN
      RAISE EXCEPTION 'R3B VERIFY FAIL: % lee metadata del JWT directamente', r.sig;
    END IF;

    IF v_src !~ 'WA004' OR v_src !~ 'WA001' OR v_src !~ '#variable_conflict use_column' THEN
      RAISE EXCEPTION 'R3B VERIFY FAIL: % debe usar WA004 / WA001 y #variable_conflict use_column', r.sig;
    END IF;

    -- RPC de un pedido: p_order_id NULL => 22023, despues de autorizar y antes de bloquear
    IF r.fret = 'text' AND (
         strpos(v_src, 'IF p_order_id IS NULL THEN') = 0
         OR v_src !~ 'ERRCODE = ''22023'''
         OR strpos(v_src, 'IF p_order_id IS NULL THEN') < strpos(v_src, format('has_permission(%L, %L)', r.res, r.act))
         OR strpos(v_src, 'IF p_order_id IS NULL THEN') > v_lock) THEN
      RAISE EXCEPTION 'R3B VERIFY FAIL: % debe rechazar p_order_id NULL con 22023 entre la autorizacion y el bloqueo', r.sig;
    END IF;
  END LOOP;

  IF v_seen <> 4 THEN
    RAISE EXCEPTION 'R3B VERIFY FAIL: se esperaban 4 funciones verificadas (hubo %)', v_seen;
  END IF;

  -- start_order_preparation: COALESCE del despachador + shipped_at del servidor, solo desde Approved
  SELECT p.prosrc INTO v_src FROM pg_proc p WHERE p.oid = to_regprocedure('public.start_order_preparation(uuid)');
  IF strpos(v_src, 'handled_by = COALESCE(handled_by, auth.uid())') = 0
     OR v_src !~* 'shipped_at\s*=\s*now\(\)'
     OR v_src !~* 'SET\s+status\s*=\s*''In Preparation'''
     OR v_src !~* 'status\s*=\s*''Approved'''
     OR v_src ~* 'delivered_at' THEN
    RAISE EXCEPTION 'R3B VERIFY FAIL: start_order_preparation debe pasar Approved -> In Preparation con handled_by = COALESCE(handled_by, auth.uid()) y shipped_at = now()';
  END IF;

  -- confirm_order_delivery: delivered_at del servidor, solo desde In Preparation, sin tocar lo demas
  SELECT p.prosrc INTO v_src FROM pg_proc p WHERE p.oid = to_regprocedure('public.confirm_order_delivery(uuid)');
  IF v_src !~* 'delivered_at\s*=\s*now\(\)'
     OR v_src !~* 'SET\s+status\s*=\s*''Delivered'''
     OR v_src !~* 'status\s*=\s*''In Preparation'''
     OR v_src ~* 'shipped_at' OR v_src ~* 'handled_by' THEN
    RAISE EXCEPTION 'R3B VERIFY FAIL: confirm_order_delivery debe pasar In Preparation -> Delivered con delivered_at = now() y nada mas';
  END IF;

  -- cancel_dispatch_order: solo status, solo desde Approved / In Preparation
  SELECT p.prosrc INTO v_src FROM pg_proc p WHERE p.oid = to_regprocedure('public.cancel_dispatch_order(uuid)');
  IF v_src !~* 'SET\s+status\s*=\s*''Cancelled''\s+WHERE'
     OR v_src !~* 'status\s+IN\s+\(''Approved'',\s*''In Preparation''\)'
     OR v_src ~* 'shipped_at' OR v_src ~* 'delivered_at' OR v_src ~* 'handled_by' THEN
    RAISE EXCEPTION 'R3B VERIFY FAIL: cancel_dispatch_order debe pasar Approved / In Preparation -> Cancelled sin tocar otras columnas';
  END IF;

  -- assign_order_dispatcher: lock deterministico, UPDATE solo de handled_by, codigos, sub-bloque,
  -- validacion del despachador por rol y activo, NULL solo en Approved
  SELECT p.prosrc INTO v_src FROM pg_proc p WHERE p.oid = to_regprocedure('public.assign_order_dispatcher(uuid[],uuid)');
  IF v_src !~* 'ORDER BY o\.id\s+FOR UPDATE' THEN
    RAISE EXCEPTION 'R3B VERIFY FAIL: assign_order_dispatcher debe bloquear los pedidos ORDER BY o.id FOR UPDATE (sin deadlocks)';
  END IF;
  IF v_src !~* 'UPDATE\s+public\.orders\s+SET\s+handled_by\s*=\s*p_dispatcher_id\s+WHERE' THEN
    RAISE EXCEPTION 'R3B VERIFY FAIL: assign_order_dispatcher debe actualizar solo orders.handled_by';
  END IF;
  IF v_src !~ 'WA006' OR v_src !~ '22023' THEN
    RAISE EXCEPTION 'R3B VERIFY FAIL: assign_order_dispatcher debe usar los codigos WA006 / 22023';
  END IF;
  IF v_src !~* 'EXCEPTION\s+WHEN\s+OTHERS' THEN
    RAISE EXCEPTION 'R3B VERIFY FAIL: assign_order_dispatcher debe aislar cada pedido en un sub-bloque con EXCEPTION';
  END IF;
  IF v_src !~* 'role\s*&&\s*ARRAY\[''despachador'',\s*''admin'',\s*''supervisor''\]' OR v_src !~* 'is_active' THEN
    RAISE EXCEPTION 'R3B VERIFY FAIL: assign_order_dispatcher debe validar el despachador (activo, rol despachador/admin/supervisor)';
  END IF;
  IF v_src !~* 'ARRAY\[''despachador'',\s*''admin'',\s*''supervisor''\]::text\[\]\s+FOR SHARE' THEN
    RAISE EXCEPTION 'R3B VERIFY FAIL: assign_order_dispatcher debe bloquear (FOR SHARE) el perfil del despachador que valida';
  END IF;
  IF v_src !~* 'p_dispatcher_id IS NULL AND v_order\.status <> ''Approved''' THEN
    RAISE EXCEPTION 'R3B VERIFY FAIL: assign_order_dispatcher debe rechazar quitar el despachador fuera de Approved';
  END IF;

  -- entorno del que dependen las garantias (stock una vez, web Pending intocable, vendedor exigido)
  SELECT count(*) INTO v_n FROM pg_trigger t
   WHERE NOT t.tgisinternal AND t.tgenabled IN ('O', 'A')
     AND ((t.tgrelid = 'public.orders'::regclass AND t.tgname = 'on_order_cancelled')
       OR (t.tgrelid = 'public.orders'::regclass AND t.tgname = 'aa_guard_pedido_web_orders'));
  IF v_n <> 2 THEN
    RAISE EXCEPTION 'R3B VERIFY FAIL: on_order_cancelled y aa_guard_pedido_web_orders deben estar instalados y habilitados (hay %)', v_n;
  END IF;
  SELECT count(*) INTO v_n FROM pg_constraint c
   WHERE c.conrelid = 'public.orders'::regclass AND c.conname = 'orders_seller_required_chk' AND c.contype = 'c';
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'R3B VERIFY FAIL: falta el CHECK orders_seller_required_chk en orders';
  END IF;
END
$verify_catalog$;

-- -----------------------------------------------------------------------------
-- AUTOVERIFICACION B: comportamiento (JWT simulados + SET LOCAL ROLE; todo se deshace)
-- -----------------------------------------------------------------------------
DO $verify_behavior$
DECLARE
  c_anon  CONSTANT text := '{"role": "anon"}';
  c_start CONSTANT text := 'SELECT public.start_order_preparation(%L::uuid)';
  c_conf  CONSTANT text := 'SELECT public.confirm_order_delivery(%L::uuid)';
  c_canc  CONSTANT text := 'SELECT public.cancel_dispatch_order(%L::uuid)';
  c_asg   CONSTANT text := 'SELECT public.assign_order_dispatcher(%L::uuid[], %L::uuid)::text';
  c_old   CONSTANT timestamptz := timestamptz '2000-01-01 00:00:00+00';
  v_stamp text := 'zzr3b-' || substr(gen_random_uuid()::text, 1, 8);
  v_fail  text := '';
  v_ready boolean := false;
  v_err   text;               -- motivo por el que se omitio el bloque (solo sin INSERT sobre auth.users)
  tA uuid := gen_random_uuid();  tB uuid := gen_random_uuid();
  uAdm uuid := gen_random_uuid();   -- admin A
  uSup uuid := gen_random_uuid();   -- supervisor A
  uDes uuid := gen_random_uuid();   -- despachador A
  uDe2 uuid := gen_random_uuid();   -- despachador A (asignado de antemano)
  uVen uuid := gen_random_uuid();   -- vendedor A (sin permisos de despacho; vendedor de los fixtures)
  uIna uuid := gen_random_uuid();   -- despachador A INACTIVO
  uAdB uuid := gen_random_uuid();   -- admin tenant B
  uCus uuid := gen_random_uuid();   -- cliente de tienda (sin perfil)
  vRnd uuid := gen_random_uuid();   -- pedido inexistente
  cA uuid; cB uuid; p1 uuid;
  oA1 uuid; oA2 uuid; oP1 uuid; oA3 uuid; oP2 uuid; oS1 uuid; oS2 uuid;
  oDr uuid; oDe uuid; oCa uuid; oW uuid; oB uuid;
  v_all uuid[];
  jAdm text; jSup text; jDes text; jDe2 text; jVen text; jIna text; jAdB text; jCus text;
  v_res   text;
  v_snap1 text;
  v_snap2 text;
  v_snapW text;
  v_stock numeric;
  v_ctid  tid;
  v_aud   boolean := false;
  v_n     int;
BEGIN
  BEGIN  -- sub-bloque revertible (centinela ZZ001)
    -- ---------------------------------------------------------------- helpers temporales (de R2b)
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

    -- espera SQLSTATE concreto (o 'OK')
    CREATE FUNCTION pg_temp.zz_ex(p_label text, p_got text, p_state text) RETURNS void LANGUAGE plpgsql AS $zz$
    BEGIN
      IF p_got IS NULL OR split_part(p_got, '|', 1) IS DISTINCT FROM p_state THEN
        INSERT INTO zz_fail VALUES (format('%s: resultado "%s" (esperado %s)', p_label, coalesce(p_got, 'NULL'), p_state));
      END IF;
    END $zz$;

    -- huella de un conjunto de pedidos (cabeceras + items); 'SIN-PEDIDOS' si no hay ninguno
    CREATE FUNCTION pg_temp.zz_snapset(p_ids uuid[]) RETURNS text LANGUAGE sql AS $zz$
      SELECT md5(coalesce((SELECT string_agg(row_to_json(o)::text, '|' ORDER BY o.id) FROM public.orders o WHERE o.id = ANY (p_ids)), 'SIN-PEDIDOS')
                 || coalesce((SELECT string_agg(row_to_json(i)::text, '|' ORDER BY i.id) FROM public.order_items i WHERE i.order_id = ANY (p_ids)), 'SIN-ITEMS'));
    $zz$;

    -- texto -> jsonb sin abortar (un 'ERR|...' o texto invalido => NULL)
    CREATE FUNCTION pg_temp.zz_json(p_res text) RETURNS jsonb LANGUAGE plpgsql AS $zz$
    BEGIN
      IF p_res IS NULL OR left(p_res, 4) = 'ERR|' THEN RETURN NULL; END IF;
      RETURN p_res::jsonb;
    EXCEPTION WHEN OTHERS THEN
      RETURN NULL;
    END $zz$;

    -- estado de UN pedido en el resultado de assign_order_dispatcher:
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

    -- ---------------------------------------------------------------- fixtures
    -- La omision se decide ANTES de escribir nada y SOLO por falta del privilegio INSERT sobre auth.users
    -- (NOTICE OMITIDO). Con privilegio, NINGUN fallo de fixtures se captura (tampoco un 42501 que venga
    -- de los triggers de auth.users, drift de esquema, constraint o lock_timeout): hace fallar el deploy
    -- en voz alta (no hay pasada vacia silenciosa).
    v_ready := has_table_privilege(current_user, 'auth.users', 'INSERT');
    IF NOT v_ready THEN
      v_err := format('el rol %s no tiene INSERT sobre auth.users', current_user);
    END IF;

    IF v_ready THEN
      -- handle_new_user (20261127100000) da de alta un customers en EL tenant con store_enabled (indice
      -- unico: a lo sumo uno, el real de la tienda) para todo auth.users sin invitacion. Acotar este UPDATE
      -- a tA/tB NO alcanza (nunca tienen store_enabled); por eso se apaga GLOBALMENTE dentro del
      -- sub-bloque: afecta a lo sumo 1 fila, que queda bloqueada solo mientras dura la migracion y se
      -- restaura con el centinela ZZ001. Sin esto, los usuarios de prueba crearian clientes (revertidos)
      -- en el tenant real.
      UPDATE public.tenants SET store_enabled = false WHERE store_enabled;
      INSERT INTO public.tenants (id, name) VALUES (tA, v_stamp || ' A'), (tB, v_stamp || ' B');

      INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, email_confirmed_at)
      SELECT x.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v_stamp || '-' || x.tag || '@test.invalid',
             '', '{}'::jsonb, '{}'::jsonb, now(), now(), now()
        FROM (VALUES (uAdm, 'adm'), (uSup, 'sup'), (uDes, 'des'), (uDe2, 'de2'), (uVen, 'ven'), (uIna, 'ina'),
                     (uAdB, 'adb'), (uCus, 'cus')) AS x(id, tag);

      INSERT INTO public.user_profiles (id, tenant_id, role, full_name, email, is_active)
      VALUES (uAdm, tA, ARRAY['admin'],       'ZZ Admin',  v_stamp || '-adm@test.invalid', true),
             (uSup, tA, ARRAY['supervisor'],  'ZZ Super',  v_stamp || '-sup@test.invalid', true),
             (uDes, tA, ARRAY['despachador'], 'ZZ Desp',   v_stamp || '-des@test.invalid', true),
             (uDe2, tA, ARRAY['despachador'], 'ZZ Desp2',  v_stamp || '-de2@test.invalid', true),
             (uVen, tA, ARRAY['vendedor'],    'ZZ Vend',   v_stamp || '-ven@test.invalid', true),
             (uIna, tA, ARRAY['despachador'], 'ZZ Inact',  v_stamp || '-ina@test.invalid', false),
             (uAdB, tB, ARRAY['admin'],       'ZZ AdminB', v_stamp || '-adb@test.invalid', true);

      -- matriz de permisos (valores del seed: despachador sin delete en despacho; nadie de despacho aprueba pedidos)
      INSERT INTO public.permission_matrix (tenant_id, role_name, resource, can_view, can_create, can_edit, can_delete, can_export, can_approve, view_scope, edit_scope, delete_scope)
      VALUES (tA, 'admin',       'despacho', true,  true,  true,  true,  true,  true,  'all', 'all', 'all'),
             (tA, 'supervisor',  'despacho', true,  true,  true,  true,  true,  true,  'all', 'all', 'all'),
             (tA, 'despachador', 'despacho', true,  true,  true,  false, true,  true,  'all', 'all', 'all'),
             (tA, 'vendedor',    'despacho', false, false, false, false, false, false, 'own', 'own', 'own'),
             (tA, 'admin',       'pedidos',  true,  true,  true,  true,  true,  true,  'all', 'all', 'all'),
             (tA, 'supervisor',  'pedidos',  true,  true,  true,  true,  true,  true,  'all', 'all', 'all'),
             (tA, 'vendedor',    'pedidos',  true,  true,  true,  false, true,  false, 'own', 'own', 'own'),
             (tA, 'despachador', 'pedidos',  true,  false, false, false, false, false, 'all', 'own', 'own'),
             (tB, 'admin',       'despacho', true,  true,  true,  true,  true,  true,  'all', 'all', 'all'),
             (tB, 'admin',       'pedidos',  true,  true,  true,  true,  true,  true,  'all', 'all', 'all')
      ON CONFLICT (tenant_id, role_name, resource) DO UPDATE SET
        can_view = EXCLUDED.can_view, can_create = EXCLUDED.can_create, can_edit = EXCLUDED.can_edit,
        can_delete = EXCLUDED.can_delete, can_export = EXCLUDED.can_export, can_approve = EXCLUDED.can_approve,
        view_scope = EXCLUDED.view_scope, edit_scope = EXCLUDED.edit_scope, delete_scope = EXCLUDED.delete_scope;

      INSERT INTO public.customers (tenant_id, business_name, status) VALUES (tA, 'Cliente ZZ A', 'activo') RETURNING id INTO cA;
      INSERT INTO public.customers (tenant_id, business_name, status) VALUES (tB, 'Cliente ZZ B', 'activo') RETURNING id INTO cB;

      INSERT INTO public.products (tenant_id, name, brand, caliber, quality, shipment_number, available_quantity, price, status, entry_date, created_at)
      VALUES (tA, 'ZZ Pera', 'ZZ', 'C2', 'Q1', 'ZZ-L1', 10.00, 5.00, 'active', DATE '2026-01-01', now() - interval '9 days')
      RETURNING id INTO p1;

      -- pedidos (como duenio). Todos con seller_id (orders_seller_required_chk) salvo oW (web Pending).
      INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, handled_by, shipped_at, subtotal, total_amount)
      VALUES (tA, v_stamp || '-A1', cA, uVen, 'Approved',       NULL, c_old, 10.00, 10.00) RETURNING id INTO oA1;
      INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, handled_by, shipped_at, subtotal, total_amount)
      VALUES (tA, v_stamp || '-A2', cA, uVen, 'Approved',       uDe2, c_old, 10.00, 10.00) RETURNING id INTO oA2;
      INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, handled_by, shipped_at, delivered_at, subtotal, total_amount)
      VALUES (tA, v_stamp || '-P1', cA, uVen, 'In Preparation', uDes, c_old, c_old, 10.00, 10.00) RETURNING id INTO oP1;
      INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, handled_by, subtotal, total_amount)
      VALUES (tA, v_stamp || '-A3', cA, uVen, 'Approved',       NULL, 15.00, 15.00) RETURNING id INTO oA3;
      INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, handled_by, subtotal, total_amount)
      VALUES (tA, v_stamp || '-P2', cA, uVen, 'In Preparation', uDes, 10.00, 10.00) RETURNING id INTO oP2;
      INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, handled_by, subtotal, total_amount)
      VALUES (tA, v_stamp || '-S1', cA, uVen, 'Approved',       NULL, 10.00, 10.00) RETURNING id INTO oS1;
      INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, handled_by, subtotal, total_amount)
      VALUES (tA, v_stamp || '-S2', cA, uVen, 'In Preparation', uDes, 10.00, 10.00) RETURNING id INTO oS2;
      INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, subtotal, total_amount)
      VALUES (tA, v_stamp || '-DR', cA, uVen, 'Draft',          10.00, 10.00) RETURNING id INTO oDr;
      INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, handled_by, subtotal, total_amount)
      VALUES (tA, v_stamp || '-DE', cA, uVen, 'Delivered',      uDes, 10.00, 10.00) RETURNING id INTO oDe;
      INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, subtotal, total_amount)
      VALUES (tA, v_stamp || '-CA', cA, uVen, 'Cancelled',      10.00, 10.00) RETURNING id INTO oCa;
      INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, origin, subtotal, total_amount)
      VALUES (tA, v_stamp || '-W',  cA, NULL, 'Pending', 'web', 10.00, 10.00) RETURNING id INTO oW;
      INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, subtotal, total_amount)
      VALUES (tB, v_stamp || '-B',  cB, uAdB, 'Approved',       10.00, 10.00) RETURNING id INTO oB;

      -- items: el de oA3 (Approved) lo descuenta el trigger de alta (Pera 10 -> 7); el de oP2 (In Preparation) no
      INSERT INTO public.order_items (order_id, product_id, quantity, unit_price, total_price) VALUES
        (oA3, p1, 3, 5.00, 15.00),
        (oP2, p1, 2, 5.00, 10.00);

      v_all := ARRAY[oA1, oA2, oP1, oA3, oP2, oS1, oS2, oDr, oDe, oCa, oW, oB];

      jAdm := jsonb_build_object('sub', uAdm, 'role', 'authenticated', 'app_metadata', jsonb_build_object('tenant_id', tA, 'roles', jsonb_build_array('admin')))::text;
      jSup := jsonb_build_object('sub', uSup, 'role', 'authenticated', 'app_metadata', jsonb_build_object('tenant_id', tA, 'roles', jsonb_build_array('supervisor')))::text;
      jDes := jsonb_build_object('sub', uDes, 'role', 'authenticated', 'app_metadata', jsonb_build_object('tenant_id', tA, 'roles', jsonb_build_array('despachador')))::text;
      jDe2 := jsonb_build_object('sub', uDe2, 'role', 'authenticated', 'app_metadata', jsonb_build_object('tenant_id', tA, 'roles', jsonb_build_array('despachador')))::text;
      jVen := jsonb_build_object('sub', uVen, 'role', 'authenticated', 'app_metadata', jsonb_build_object('tenant_id', tA, 'roles', jsonb_build_array('vendedor')))::text;
      jIna := jsonb_build_object('sub', uIna, 'role', 'authenticated', 'app_metadata', jsonb_build_object('tenant_id', tA, 'roles', jsonb_build_array('despachador')))::text;
      jAdB := jsonb_build_object('sub', uAdB, 'role', 'authenticated', 'app_metadata', jsonb_build_object('tenant_id', tB, 'roles', jsonb_build_array('admin')))::text;
      jCus := jsonb_build_object('sub', uCus, 'role', 'authenticated')::text;

      -- ================================================================ precondiciones de los fixtures
      PERFORM pg_temp.zz_chk('F0 existen los 12 pedidos de prueba',
        (SELECT count(*) = 12 FROM public.orders WHERE id = ANY (v_all)));
      PERFORM pg_temp.zz_chk('F0 oW es web Pending sin vendedor',
        (SELECT origin = 'web' AND status = 'Pending' AND seller_id IS NULL FROM public.orders WHERE id = oW));
      -- precondicion INFORMATIVA (no hace fallar el deploy): las aserciones de stock de abajo son por
      -- delta y no dependen de cuanto descuente el trigger de alta de items
      SELECT available_quantity INTO v_stock FROM public.products WHERE id = p1;
      IF v_stock IS DISTINCT FROM 7 THEN
        RAISE NOTICE 'R3B VERIFY: el trigger de alta de items no dejo Pera en 7 (quedo %); las aserciones de stock siguen siendo por delta', v_stock;
      END IF;

      v_aud := to_regclass('public.audit_log') IS NOT NULL AND EXISTS (
                 SELECT 1 FROM pg_trigger t
                  WHERE t.tgrelid = 'public.orders'::regclass AND t.tgname = 'tr_audit_orders'
                    AND NOT t.tgisinternal AND t.tgenabled IN ('O', 'A'));
      IF NOT v_aud THEN
        RAISE NOTICE 'R3B VERIFY: tr_audit_orders / audit_log no estan activos en este entorno: se omite la asercion de auditoria';
      END IF;

      -- ================================================================ 42501: permisos (nada cambia)
      v_snap1 := pg_temp.zz_snapset(v_all);
      PERFORM pg_temp.zz_ex('P1 anon start',               pg_temp.zz_try(c_anon, 'anon',          format(c_start, oA1)), '42501');
      PERFORM pg_temp.zz_ex('P1 anon confirm',             pg_temp.zz_try(c_anon, 'anon',          format(c_conf,  oP1)), '42501');
      PERFORM pg_temp.zz_ex('P1 anon cancel',              pg_temp.zz_try(c_anon, 'anon',          format(c_canc,  oA1)), '42501');
      PERFORM pg_temp.zz_ex('P1 anon assign',              pg_temp.zz_try(c_anon, 'anon',          format(c_asg, ARRAY[oS1], uDes)), '42501');
      PERFORM pg_temp.zz_ex('P2 cliente de tienda start',  pg_temp.zz_try(jCus,   'authenticated', format(c_start, oA1)), '42501');
      PERFORM pg_temp.zz_ex('P2 cliente de tienda confirm', pg_temp.zz_try(jCus,  'authenticated', format(c_conf,  oP1)), '42501');
      PERFORM pg_temp.zz_ex('P2 cliente de tienda cancel', pg_temp.zz_try(jCus,   'authenticated', format(c_canc,  oA1)), '42501');
      PERFORM pg_temp.zz_ex('P2 cliente de tienda assign', pg_temp.zz_try(jCus,   'authenticated', format(c_asg, ARRAY[oS1], uDes)), '42501');
      PERFORM pg_temp.zz_ex('P3 vendedor start',           pg_temp.zz_try(jVen,   'authenticated', format(c_start, oA1)), '42501');
      PERFORM pg_temp.zz_ex('P3 vendedor confirm',         pg_temp.zz_try(jVen,   'authenticated', format(c_conf,  oP1)), '42501');
      PERFORM pg_temp.zz_ex('P3 vendedor cancel',          pg_temp.zz_try(jVen,   'authenticated', format(c_canc,  oA1)), '42501');
      PERFORM pg_temp.zz_ex('P3 vendedor assign',          pg_temp.zz_try(jVen,   'authenticated', format(c_asg, ARRAY[oS1], uDes)), '42501');
      PERFORM pg_temp.zz_ex('P4 despachador cancel (despacho.delete = false)', pg_temp.zz_try(jDes, 'authenticated', format(c_canc, oS2)), '42501');
      PERFORM pg_temp.zz_ex('P4 despachador assign (pedidos.approve = false)', pg_temp.zz_try(jDes, 'authenticated', format(c_asg, ARRAY[oS1], uDes)), '42501');
      PERFORM pg_temp.zz_ex('P5 despachador inactivo start',  pg_temp.zz_try(jIna, 'authenticated', format(c_start, oA1)), '42501');
      PERFORM pg_temp.zz_ex('P5 despachador inactivo confirm', pg_temp.zz_try(jIna, 'authenticated', format(c_conf, oP1)), '42501');
      v_snap2 := pg_temp.zz_snapset(v_all);
      PERFORM pg_temp.zz_chk('P6 nada cambio tras los rechazos de permiso', v_snap1 = v_snap2);

      -- ================================================================ 22023 y WA006 (toda la llamada; nada cambia)
      PERFORM pg_temp.zz_ex('B1 lista NULL',           pg_temp.zz_try(jAdm, 'authenticated', format(c_asg, NULL::uuid[], uDes)), '22023');
      PERFORM pg_temp.zz_ex('B2 lista vacia',          pg_temp.zz_try(jAdm, 'authenticated', format(c_asg, '{}'::uuid[], uDes)), '22023');
      PERFORM pg_temp.zz_ex('B3 101 ids',              pg_temp.zz_try(jAdm, 'authenticated', format(c_asg, array_fill(oS1, ARRAY[101]), uDes)), '22023');
      PERFORM pg_temp.zz_ex('B4 lista con un id NULL', pg_temp.zz_try(jAdm, 'authenticated', format(c_asg, ARRAY[oS1, NULL]::uuid[], uDes)), '22023');
      PERFORM pg_temp.zz_ex('B5 start con p_order_id NULL',   pg_temp.zz_try(jAdm, 'authenticated', format(c_start, NULL::uuid)), '22023');
      PERFORM pg_temp.zz_ex('B5 confirm con p_order_id NULL', pg_temp.zz_try(jAdm, 'authenticated', format(c_conf,  NULL::uuid)), '22023');
      PERFORM pg_temp.zz_ex('B5 cancel con p_order_id NULL',  pg_temp.zz_try(jAdm, 'authenticated', format(c_canc,  NULL::uuid)), '22023');
      PERFORM pg_temp.zz_ex('B6 p_order_id NULL sin permiso sigue siendo 42501', pg_temp.zz_try(jVen, 'authenticated', format(c_start, NULL::uuid)), '42501');

      PERFORM pg_temp.zz_ex('D1 destino vendedor',          pg_temp.zz_try(jAdm, 'authenticated', format(c_asg, ARRAY[oS1, oS2], uVen)), 'WA006');
      PERFORM pg_temp.zz_ex('D2 destino despachador inactivo', pg_temp.zz_try(jAdm, 'authenticated', format(c_asg, ARRAY[oS1, oS2], uIna)), 'WA006');
      PERFORM pg_temp.zz_ex('D3 destino de otro tenant',    pg_temp.zz_try(jAdm, 'authenticated', format(c_asg, ARRAY[oS1, oS2], uAdB)), 'WA006');
      PERFORM pg_temp.zz_ex('D4 destino inexistente',       pg_temp.zz_try(jAdm, 'authenticated', format(c_asg, ARRAY[oS1, oS2], gen_random_uuid())), 'WA006');
      PERFORM pg_temp.zz_ex('D5 destino cliente de tienda', pg_temp.zz_try(jAdm, 'authenticated', format(c_asg, ARRAY[oS1, oS2], uCus)), 'WA006');
      v_snap2 := pg_temp.zz_snapset(v_all);
      PERFORM pg_temp.zz_chk('D6 nada cambio tras 22023 / WA006', v_snap1 = v_snap2);

      -- ================================================================ WA004: ajeno o inexistente (RPC de un pedido)
      PERFORM pg_temp.zz_ex('T1 start pedido de otro tenant',   pg_temp.zz_try(jAdm, 'authenticated', format(c_start, oB)),   'WA004');
      PERFORM pg_temp.zz_ex('T1 confirm pedido de otro tenant', pg_temp.zz_try(jAdm, 'authenticated', format(c_conf,  oB)),   'WA004');
      PERFORM pg_temp.zz_ex('T1 cancel pedido de otro tenant',  pg_temp.zz_try(jAdm, 'authenticated', format(c_canc,  oB)),   'WA004');
      PERFORM pg_temp.zz_ex('T2 start pedido inexistente',      pg_temp.zz_try(jAdm, 'authenticated', format(c_start, vRnd)), 'WA004');
      PERFORM pg_temp.zz_ex('T2 confirm pedido inexistente',    pg_temp.zz_try(jAdm, 'authenticated', format(c_conf,  vRnd)), 'WA004');
      PERFORM pg_temp.zz_ex('T2 cancel pedido inexistente',     pg_temp.zz_try(jAdm, 'authenticated', format(c_canc,  vRnd)), 'WA004');
      PERFORM pg_temp.zz_ex('T3 admin de B inicia un pedido de A', pg_temp.zz_try(jAdB, 'authenticated', format(c_start, oA1)), 'WA004');
      v_snap2 := pg_temp.zz_snapset(v_all);
      PERFORM pg_temp.zz_chk('T4 nada cambio tras WA004', v_snap1 = v_snap2);

      -- ================================================================ WA001: estado invalido (nada cambia)
      v_snapW := pg_temp.zz_snapset(ARRAY[oW]);
      PERFORM pg_temp.zz_ex('E1 start Draft',          pg_temp.zz_try(jAdm, 'authenticated', format(c_start, oDr)), 'WA001');
      PERFORM pg_temp.zz_ex('E1 start Delivered',      pg_temp.zz_try(jAdm, 'authenticated', format(c_start, oDe)), 'WA001');
      PERFORM pg_temp.zz_ex('E1 start Cancelled',      pg_temp.zz_try(jAdm, 'authenticated', format(c_start, oCa)), 'WA001');
      PERFORM pg_temp.zz_ex('E1 start In Preparation', pg_temp.zz_try(jAdm, 'authenticated', format(c_start, oS2)), 'WA001');
      PERFORM pg_temp.zz_ex('E1 start web Pending',    pg_temp.zz_try(jAdm, 'authenticated', format(c_start, oW)),  'WA001');
      PERFORM pg_temp.zz_ex('E2 confirm Draft',        pg_temp.zz_try(jAdm, 'authenticated', format(c_conf, oDr)),  'WA001');
      PERFORM pg_temp.zz_ex('E2 confirm Delivered',    pg_temp.zz_try(jAdm, 'authenticated', format(c_conf, oDe)),  'WA001');
      PERFORM pg_temp.zz_ex('E2 confirm Cancelled',    pg_temp.zz_try(jAdm, 'authenticated', format(c_conf, oCa)),  'WA001');
      PERFORM pg_temp.zz_ex('E2 confirm desde Approved', pg_temp.zz_try(jAdm, 'authenticated', format(c_conf, oS1)), 'WA001');
      PERFORM pg_temp.zz_ex('E2 confirm web Pending',  pg_temp.zz_try(jAdm, 'authenticated', format(c_conf, oW)),   'WA001');
      PERFORM pg_temp.zz_ex('E3 cancel Draft',         pg_temp.zz_try(jAdm, 'authenticated', format(c_canc, oDr)),  'WA001');
      PERFORM pg_temp.zz_ex('E3 cancel Delivered',     pg_temp.zz_try(jAdm, 'authenticated', format(c_canc, oDe)),  'WA001');
      PERFORM pg_temp.zz_ex('E3 cancel Cancelled',     pg_temp.zz_try(jAdm, 'authenticated', format(c_canc, oCa)),  'WA001');
      PERFORM pg_temp.zz_ex('E3 cancel web Pending',   pg_temp.zz_try(jAdm, 'authenticated', format(c_canc, oW)),   'WA001');
      v_res := pg_temp.zz_q(jAdm, 'authenticated', format(c_asg, ARRAY[oDr, oDe, oCa, oW], uDes));
      PERFORM pg_temp.zz_ex('E4 assign Draft',         pg_temp.zz_st(v_res, oDr), 'WA001');
      PERFORM pg_temp.zz_ex('E4 assign Delivered',     pg_temp.zz_st(v_res, oDe), 'WA001');
      PERFORM pg_temp.zz_ex('E4 assign Cancelled',     pg_temp.zz_st(v_res, oCa), 'WA001');
      PERFORM pg_temp.zz_ex('E4 assign web Pending',   pg_temp.zz_st(v_res, oW),  'WA001');
      v_snap2 := pg_temp.zz_snapset(v_all);
      PERFORM pg_temp.zz_chk('E5 nada cambio tras WA001 (pedidos e items)', v_snap1 = v_snap2);
      PERFORM pg_temp.zz_chk('E6 el web Pending quedo IDENTICO (sin WA005, sin vendedor)',
        v_snapW = pg_temp.zz_snapset(ARRAY[oW])
        AND (SELECT status = 'Pending' AND origin = 'web' AND seller_id IS NULL AND handled_by IS NULL FROM public.orders WHERE id = oW));
      PERFORM pg_temp.zz_chk('E7 el stock no se movio (delta 0 desde la linea base)', (SELECT available_quantity = v_stock FROM public.products WHERE id = p1));

      -- ================================================================ iniciar preparacion
      v_res := pg_temp.zz_q(jDes, 'authenticated', format(c_start, oA1));
      PERFORM pg_temp.zz_chk(format('S1 despachador inicia oA1 sin asignar y recibe el numero (obtuvo "%s")', v_res), v_res = v_stamp || '-A1');
      PERFORM pg_temp.zz_chk('S2 oA1 In Preparation, handled_by = quien inicia, shipped_at = hora del servidor',
        (SELECT status = 'In Preparation' AND handled_by = uDes AND shipped_at = now() FROM public.orders WHERE id = oA1));
      PERFORM pg_temp.zz_ex('S3 supervisor inicia oA2 asignado a otro', pg_temp.zz_try(jSup, 'authenticated', format(c_start, oA2)), 'OK');
      PERFORM pg_temp.zz_chk('S4 oA2 conserva el despachador asignado (COALESCE) y shipped_at = hora del servidor',
        (SELECT status = 'In Preparation' AND handled_by = uDe2 AND shipped_at = now() FROM public.orders WHERE id = oA2));
      PERFORM pg_temp.zz_ex('S5 segundo inicio SECUENCIAL sobre oA1 (no es una carrera real)', pg_temp.zz_try(jSup, 'authenticated', format(c_start, oA1)), 'WA001');
      PERFORM pg_temp.zz_chk('S6 tras el segundo inicio oA1 conserva el despachador',
        (SELECT status = 'In Preparation' AND handled_by = uDes FROM public.orders WHERE id = oA1));
      PERFORM pg_temp.zz_chk('S7 iniciar no mueve stock (delta 0)', (SELECT available_quantity = v_stock FROM public.products WHERE id = p1));

      -- ================================================================ confirmar entrega
      v_res := pg_temp.zz_q(jDe2, 'authenticated', format(c_conf, oP1));
      PERFORM pg_temp.zz_chk(format('C1 despachador confirma oP1 y recibe el numero (obtuvo "%s")', v_res), v_res = v_stamp || '-P1');
      PERFORM pg_temp.zz_chk('C2 oP1 Delivered, delivered_at = hora del servidor, despachador y shipped_at intactos',
        (SELECT status = 'Delivered' AND delivered_at = now() AND handled_by = uDes AND shipped_at = c_old FROM public.orders WHERE id = oP1));
      PERFORM pg_temp.zz_ex('C3 segunda confirmacion SECUENCIAL', pg_temp.zz_try(jAdm, 'authenticated', format(c_conf, oP1)), 'WA001');
      PERFORM pg_temp.zz_chk('C4 confirmar no mueve stock (delta 0)', (SELECT available_quantity = v_stock FROM public.products WHERE id = p1));

      -- ================================================================ cancelar desde despacho (stock una sola vez, por delta)
      SELECT available_quantity INTO v_stock FROM public.products WHERE id = p1;
      PERFORM pg_temp.zz_ex('K1 admin cancela oA3 (Approved, 3 u.)', pg_temp.zz_try(jAdm, 'authenticated', format(c_canc, oA3)), 'OK');
      PERFORM pg_temp.zz_chk('K2 oA3 Cancelled y Pera +3 exactamente (devuelto una vez)',
        (SELECT status = 'Cancelled' FROM public.orders WHERE id = oA3)
        AND (SELECT available_quantity = v_stock + 3 FROM public.products WHERE id = p1));
      SELECT available_quantity INTO v_stock FROM public.products WHERE id = p1;
      PERFORM pg_temp.zz_ex('K3 segunda cancelacion de oA3', pg_temp.zz_try(jAdm, 'authenticated', format(c_canc, oA3)), 'WA001');
      PERFORM pg_temp.zz_chk('K4 sin segunda devolucion (delta 0)', (SELECT available_quantity = v_stock FROM public.products WHERE id = p1));
      PERFORM pg_temp.zz_ex('K5 supervisor cancela oP2 (In Preparation, 2 u.)', pg_temp.zz_try(jSup, 'authenticated', format(c_canc, oP2)), 'OK');
      PERFORM pg_temp.zz_chk('K6 oP2 Cancelled, despachador intacto y Pera +2 exactamente',
        (SELECT status = 'Cancelled' AND handled_by = uDes FROM public.orders WHERE id = oP2)
        AND (SELECT available_quantity = v_stock + 2 FROM public.products WHERE id = p1));
      SELECT available_quantity INTO v_stock FROM public.products WHERE id = p1;
      PERFORM pg_temp.zz_ex('K7 cancelar un Delivered', pg_temp.zz_try(jAdm, 'authenticated', format(c_canc, oP1)), 'WA001');
      PERFORM pg_temp.zz_chk('K8 cancelar un Delivered no mueve stock', (SELECT available_quantity = v_stock FROM public.products WHERE id = p1));

      -- ================================================================ asignar despachador
      v_res := pg_temp.zz_q(jAdm, 'authenticated', format(c_asg, ARRAY[oS1], uDes));
      PERFORM pg_temp.zz_ex('A1 admin asigna D a oS1 (Approved)', pg_temp.zz_st(v_res, oS1), 'OK');
      PERFORM pg_temp.zz_chk('A2 oS1 handled_by = D y sigue Approved',
        (SELECT handled_by = uDes AND status = 'Approved' FROM public.orders WHERE id = oS1));
      PERFORM pg_temp.zz_chk('A3 forma del resultado: 1 entrada {id, ok, code, order_number}',
        (SELECT jsonb_array_length(j) = 1
                AND (SELECT bool_and(e ? 'id' AND e ? 'ok' AND e ? 'code' AND e ? 'order_number') FROM jsonb_array_elements(j) e)
                AND (SELECT e ->> 'order_number' FROM jsonb_array_elements(j) e WHERE e ->> 'id' = oS1::text) = v_stamp || '-S1'
           FROM (SELECT pg_temp.zz_json(v_res) AS j) s));

      v_snap1 := pg_temp.zz_snapset(ARRAY[oS1]);
      SELECT ctid INTO v_ctid FROM public.orders WHERE id = oS1;
      IF v_aud THEN
        SELECT count(*) INTO v_n FROM public.audit_log WHERE resource_type = 'orders' AND resource_id = oS1;
      END IF;
      v_res := pg_temp.zz_q(jAdm, 'authenticated', format(c_asg, ARRAY[oS1], uDes));
      PERFORM pg_temp.zz_ex('A4 reasignar el mismo despachador (idempotente)', pg_temp.zz_st(v_res, oS1), 'OK');
      PERFORM pg_temp.zz_chk('A5 idempotente: oS1 IDENTICO', v_snap1 = pg_temp.zz_snapset(ARRAY[oS1]));
      -- cualquier UPDATE (incluso HOT o sin cambios de valor) crea una version nueva => ctid distinto;
      -- el FOR UPDATE solo bloquea y no lo cambia. No depende del trigger de auditoria.
      PERFORM pg_temp.zz_chk('A5 idempotente: sin UPDATE (ctid de oS1 sin cambios)',
        v_ctid IS NOT NULL AND (SELECT ctid = v_ctid FROM public.orders WHERE id = oS1));
      -- extra INFORMATIVO (no hace fallar el deploy): la asercion estricta es la del ctid
      IF v_aud THEN
        IF (SELECT count(*) FROM public.audit_log WHERE resource_type = 'orders' AND resource_id = oS1) <> v_n THEN
          RAISE NOTICE 'R3B VERIFY AVISO: auditoria registro filas nuevas para oS1 tras una reasignacion idempotente (el ctid no cambio)';
        END IF;
      END IF;

      v_res := pg_temp.zz_q(jSup, 'authenticated', format(c_asg, ARRAY[oS2], uDe2));
      PERFORM pg_temp.zz_ex('A6 supervisor reasigna oS2 (In Preparation)', pg_temp.zz_st(v_res, oS2), 'OK');
      PERFORM pg_temp.zz_chk('A7 oS2 handled_by = Y y sigue In Preparation',
        (SELECT handled_by = uDe2 AND status = 'In Preparation' FROM public.orders WHERE id = oS2));

      v_res := pg_temp.zz_q(jAdm, 'authenticated', format(c_asg, ARRAY[oS2], NULL::uuid));
      PERFORM pg_temp.zz_ex('A8 quitar despachador en In Preparation', pg_temp.zz_st(v_res, oS2), 'WA001');
      PERFORM pg_temp.zz_chk('A9 oS2 conserva el despachador', (SELECT handled_by = uDe2 FROM public.orders WHERE id = oS2));

      v_res := pg_temp.zz_q(jAdm, 'authenticated', format(c_asg, ARRAY[oS1], NULL::uuid));
      PERFORM pg_temp.zz_ex('A10 quitar despachador en Approved', pg_temp.zz_st(v_res, oS1), 'OK');
      PERFORM pg_temp.zz_chk('A11 oS1 sin despachador y sigue Approved',
        (SELECT handled_by IS NULL AND status = 'Approved' FROM public.orders WHERE id = oS1));

      v_res := pg_temp.zz_q(jAdm, 'authenticated', format(c_asg, array_fill(oS1, ARRAY[100]), uSup));
      PERFORM pg_temp.zz_ex('A12 100 ids repetidos, destino supervisor', pg_temp.zz_st(v_res, oS1), 'OK');
      PERFORM pg_temp.zz_chk('A13 ids deduplicados: una sola entrada y oS1 asignado al supervisor',
        jsonb_array_length(pg_temp.zz_json(v_res)) = 1
        AND (SELECT handled_by = uSup FROM public.orders WHERE id = oS1));

      -- lote parcial: Approved ok, Delivered WA001, otro tenant WA004, inexistente WA004
      v_res := pg_temp.zz_q(jAdm, 'authenticated', format(c_asg, ARRAY[oS1, oDe, oB, vRnd], uDes));
      PERFORM pg_temp.zz_ex('L1 Approved en lote',        pg_temp.zz_st(v_res, oS1),  'OK');
      PERFORM pg_temp.zz_ex('L2 Delivered en lote',       pg_temp.zz_st(v_res, oDe),  'WA001');
      PERFORM pg_temp.zz_ex('L3 otro tenant en lote',     pg_temp.zz_st(v_res, oB),   'WA004');
      PERFORM pg_temp.zz_ex('L4 inexistente en lote',     pg_temp.zz_st(v_res, vRnd), 'WA004');
      PERFORM pg_temp.zz_chk('L5 4 entradas; WA004 sin numero de pedido',
        jsonb_array_length(pg_temp.zz_json(v_res)) = 4
        AND (SELECT bool_and(e -> 'order_number' = 'null'::jsonb) FROM jsonb_array_elements(pg_temp.zz_json(v_res)) e
              WHERE e ->> 'id' IN (oB::text, vRnd::text)));
      PERFORM pg_temp.zz_chk('L6 solo cambio el Approved; Delivered y el ajeno intactos',
        (SELECT handled_by = uDes FROM public.orders WHERE id = oS1)
        AND (SELECT handled_by = uDes AND status = 'Delivered' FROM public.orders WHERE id = oDe)
        AND (SELECT handled_by IS NULL AND status = 'Approved' FROM public.orders WHERE id = oB));
      PERFORM pg_temp.zz_chk('L7 asignar no mueve stock', (SELECT available_quantity = v_stock FROM public.products WHERE id = p1));

      -- ================================================================ auditoria (INFORMATIVA, no hace fallar el deploy)
      -- fn_capture_audit traga sus propios errores (WARNING): una auditoria rota en prod no es culpa de R3b
      IF v_aud THEN
        IF NOT EXISTS (SELECT 1 FROM public.audit_log
                        WHERE resource_type = 'orders' AND resource_id = oA1 AND action::text = 'UPDATE'
                          AND user_id = uDes AND new_values ->> 'status' = 'In Preparation') THEN
          RAISE NOTICE 'R3B VERIFY AVISO: auditoria no registro el inicio de preparacion de oA1 por el despachador (revisar tr_audit_orders / fn_capture_audit)';
        END IF;
      END IF;

      SELECT string_agg(msg, E'\n - ') INTO v_fail FROM zz_fail;
    END IF;

    RAISE EXCEPTION 'r3b_sentinel' USING ERRCODE = 'ZZ001', DETAIL = coalesce(v_fail, '');
  EXCEPTION
    WHEN SQLSTATE 'ZZ001' THEN
      GET STACKED DIAGNOSTICS v_fail = PG_EXCEPTION_DETAIL;   -- fixtures, GUCs y rol deshechos
    WHEN OTHERS THEN
      -- cualquier otro fallo (fixtures, drift de esquema, lock_timeout) es FATAL: nada de pasada vacia
      RAISE EXCEPTION 'R3B VERIFY FAIL (fixtures / ejecucion): % [%]', SQLERRM, SQLSTATE;
  END;

  PERFORM set_config('request.jwt.claims', '', true);

  -- las variables de plpgsql sobreviven al rollback del sub-bloque: si se omitio, el log dice POR QUE
  IF NOT v_ready THEN
    RAISE NOTICE 'R3B VERIFY: bloque de comportamiento OMITIDO (no se verificaron las RPC de despacho en ejecucion). Motivo: %',
      coalesce(v_err, 'desconocido');
  END IF;

  IF coalesce(v_fail, '') <> '' THEN
    RAISE EXCEPTION E'R3B VERIFY FAIL (comportamiento):\n - %', v_fail;
  END IF;
END
$verify_behavior$;

COMMIT;
