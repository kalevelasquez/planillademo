-- =============================================================================
-- F3 / D1.2 - Aprobacion de pedidos web (change: tienda-web-clientes)
--
-- QUE HACE
--   * approve_web_order(p_order_id uuid) RETURNS text   (numero de pedido)
--       Solo personal interno ACTIVO con pedidos.can_approve (admin y supervisor por el seed).
--       Bloquea el pedido (FOR UPDATE) y los lotes involucrados (FOR UPDATE, ORDER BY id: sin
--       deadlocks), re-verifica el stock por lote al momento de aprobar y, si alcanza, pasa el
--       pedido a 'Approved' con seller_id = quien aprueba. El descuento de stock lo hace el trigger
--       existente on_order_approved (UNA sola vez, ver mas abajo). Si algun lote no alcanza: error
--       claro (WA002, con producto/lote/cantidades: es personal interno) y NO cambia nada.
--   * reject_web_order(p_order_id uuid, p_reason text) RETURNS void
--       Mismos permisos. Motivo obligatorio (trim, 1..500). Pasa a 'Cancelled' + rejection_reason.
--       NO mueve stock (un pedido web Pending nunca desconto nada).
--   * list_pending_web_orders() RETURNS jsonb
--       Pedidos web Pending del tenant (cliente, contacto, items por lote con stock actual).
--       Mismos permisos (la bandeja es de quien aprueba).
--   * Trigger de stock deduct_inventory_on_approval EXTENDIDO: descuenta en Draft->Approved (como
--     siempre) y en Pending->Approved SOLO si el pedido era origin='web'. Un Pending interno legacy
--     NO descuenta (se mantiene la conducta actual).
--   * Policy orders_select_web_pending: el personal con pedidos.view ve los web Pending SIN vendedor
--     de su tenant (un vendedor con scope 'own' no los veia: seller_id NULL). Los demas scopes siguen
--     igual (las policies permisivas se suman).
--   * Trigger trg_notificar_pedido_web (AFTER INSERT, origin='web'): notificaciones tipo 'pedido_web'
--     para el personal activo del tenant con pedidos.can_approve (admin + supervisor). Un fallo al
--     notificar NUNCA aborta la creacion del pedido del cliente (WARNING).
--   * store_list_my_orders(): suma la columna rejection_reason (el cliente ve el motivo). Cambia el
--     tipo de retorno (se agrega una columna al final), por eso DROP + CREATE; mismos permisos.
--   * Seed pedidos.can_approve: admin y supervisor ya lo tienen por seed_default_permissions; aqui
--     solo se insertan las filas que falten (ON CONFLICT DO NOTHING) en tenants ya sembrados. NO se
--     pisa ninguna fila existente ni se toca a otros roles (se verifica por conteo antes/despues).
--
-- DOBLE DESCUENTO / DOBLE APROBACION
--   * El unico camino que descuenta un web Pending es el UPDATE de status Pending->Approved, y ese
--     UPDATE solo ocurre aqui, con el pedido bloqueado FOR UPDATE y la condicion status='Pending'
--     dentro del propio UPDATE. La segunda llamada espera el lock, lee 'Approved' y falla con WA001
--     (sin tocar stock). approve_web_order NO descuenta por su cuenta: reutiliza el trigger.
--   * El trigger solo mira OLD.status='Pending' AND OLD.origin='web': re-aprobar una fila ya
--     'Approved' no vuelve a descontar. Ver D1.5 (20261215100000) para el bloqueo en servidor de
--     cualquier otro camino de edicion de un web Pending.
--
-- CODIGOS DE ERROR (SQLSTATE): 42501 sin permiso / no es personal interno, WA001 estado invalido
--   (no es web, no esta Pending, sin items), WA002 stock insuficiente, WA003 motivo de rechazo
--   invalido, WA004 pedido inexistente (o de otro tenant: indistinguible).
--
-- AUTOVERIFICACION (cualquier fallo => RAISE EXCEPTION => rollback total)
--   A. catalogo: firmas, DEFINER, search_path, privilegios, FOR UPDATE presente en el cuerpo
--      (D1.3), trigger de stock extendido, policy, trigger de notificacion, rejection_reason,
--      sin lectura de user_metadata, seed sin ampliar a otros roles
--   B. comportamiento con JWT simulados + SET LOCAL ROLE dentro de un sub-bloque con centinela
--      ZZ001 (todo se deshace): aprobacion OK multi-lote, stock insuficiente sin cambios, doble
--      aprobacion, sin permiso / cliente / vendedor / despachador / inactivo, cross-tenant,
--      Draft->Approved y Pending interno legacy sin cambios, rechazo sin tocar stock, cancelar un
--      aprobado restaura stock, policy, fan-out 3 de 4 y aislamiento de tenant.
--   La concurrencia real (dos sesiones) no se puede ejecutar dentro de una migracion: ver el
--   procedimiento manual en supabase/tests/sql/f3_approval.test.sql.
--
-- Rollback: supabase/rollback/20261215090000_aprobacion_pedidos_web.down.sql
--           (revertir ANTES 20261215100000 si ya esta aplicada)
-- =============================================================================

BEGIN;

-- >>> IMPLEMENTACION

-- foto previa: roles distintos de admin/supervisor que ya aprueban pedidos (no deben cambiar)
SELECT set_config('d1.approvers_other',
  (SELECT count(*) FROM public.permission_matrix
    WHERE resource = 'pedidos' AND can_approve AND role_name NOT IN ('admin', 'supervisor'))::text,
  true);

-- -----------------------------------------------------------------------------
-- 1. Seed pedidos.can_approve (solo admin/supervisor; nunca pisa filas existentes)
-- -----------------------------------------------------------------------------
INSERT INTO public.permission_matrix
  (tenant_id, role_name, resource, can_view, can_create, can_edit, can_delete, can_export, can_approve,
   view_scope, edit_scope, delete_scope)
SELECT t.tenant_id, r.role_name, 'pedidos', true, true, true, true, true, true, 'all', 'all', 'all'
  FROM (SELECT DISTINCT pm.tenant_id FROM public.permission_matrix pm WHERE pm.tenant_id IS NOT NULL) t
 CROSS JOIN (VALUES ('admin'), ('supervisor')) AS r(role_name)
 WHERE EXISTS (SELECT 1 FROM public.permission_matrix x WHERE x.tenant_id = t.tenant_id AND x.role_name = r.role_name)
ON CONFLICT DO NOTHING;

-- -----------------------------------------------------------------------------
-- 2. Trigger de stock extendido (Pending->Approved solo para pedidos web)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.deduct_inventory_on_approval()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    -- Draft -> Approved: flujo interno de siempre (los items ya existen y no se descontaron).
    -- Pending -> Approved: SOLO pedidos web (nacen Pending sin descontar). Un Pending interno
    -- legacy no descuenta al pasar a Approved: conducta sin cambios.
    IF NEW.status = 'Approved'
       AND (OLD.status = 'Draft' OR (OLD.status = 'Pending' AND OLD.origin = 'web')) THEN
        UPDATE public.products p
        SET available_quantity = p.available_quantity - oi.quantity
        FROM public.order_items oi
        WHERE oi.order_id = NEW.id
          AND p.id = oi.product_id;
    END IF;

    RETURN NEW;
END;
$$;

-- -----------------------------------------------------------------------------
-- 3. approve_web_order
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

-- -----------------------------------------------------------------------------
-- 4. reject_web_order
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.reject_web_order(p_order_id uuid, p_reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  c_max_reason CONSTANT int := 500;
  v_tenant  uuid;
  v_order   record;
  v_reason  text;
  v_n       int;
BEGIN
  v_tenant := public.assert_internal_user();
  IF NOT public.has_permission('pedidos', 'approve') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  -- btrim solo quita espacios por defecto: un motivo de solo tabulaciones/saltos de linea debe contar como vacio
  v_reason := btrim(coalesce(p_reason, ''), E' \t\r\n');
  IF v_reason = '' THEN
    RAISE EXCEPTION 'reason_required: el motivo del rechazo es obligatorio' USING ERRCODE = 'WA003';
  END IF;
  IF char_length(v_reason) > c_max_reason THEN
    RAISE EXCEPTION 'reason_too_long: el motivo no puede superar % caracteres', c_max_reason USING ERRCODE = 'WA003';
  END IF;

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

  -- Pending -> Cancelled: los triggers de stock no hacen nada (nunca se descontó). seller_id queda NULL
  -- (el CHECK orders_seller_required_chk admite web Cancelled sin vendedor).
  PERFORM set_config('teknergy.web_order_op', p_order_id::text, true);
  UPDATE public.orders
     SET status = 'Cancelled', rejection_reason = v_reason
   WHERE id = p_order_id AND tenant_id = v_tenant AND origin = 'web' AND status = 'Pending';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  PERFORM set_config('teknergy.web_order_op', '', true);
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'invalid_state: no se pudo rechazar el pedido %', v_order.order_number USING ERRCODE = 'WA001';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.reject_web_order(uuid, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.reject_web_order(uuid, text) TO authenticated;

-- -----------------------------------------------------------------------------
-- 5. list_pending_web_orders
-- -----------------------------------------------------------------------------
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

-- -----------------------------------------------------------------------------
-- 6. Policy: web Pending sin vendedor visible para quien ve Pedidos en su tenant
-- -----------------------------------------------------------------------------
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

-- -----------------------------------------------------------------------------
-- 7. Notificacion al crearse un pedido web
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_notificar_pedido_web()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user uuid;
  v_name text;
BEGIN
  -- un fallo al notificar NUNCA debe abortar el pedido del cliente
  BEGIN
    SELECT coalesce(c.business_name, c.contact_name, '') INTO v_name
      FROM public.customers c WHERE c.id = NEW.customer_id;

    FOR v_user IN
      SELECT up.id
        FROM public.user_profiles up
       WHERE up.tenant_id = NEW.tenant_id
         AND coalesce(up.is_active, true)
         AND EXISTS (SELECT 1 FROM public.permission_matrix pm
                      WHERE pm.tenant_id = NEW.tenant_id AND pm.resource = 'pedidos'
                        AND pm.can_approve AND pm.role_name = ANY (up.role))
    LOOP
      PERFORM public.fn_crear_notificacion(
        NEW.tenant_id, v_user, 'pedido_web', 'Nuevo pedido web',
        format('Pedido %s de %s pendiente de aprobacion', NEW.order_number, v_name), NEW.id);
    END LOOP;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'fn_notificar_pedido_web: no se pudo notificar el pedido %: %', NEW.id, SQLERRM;
  END;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_notificar_pedido_web() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_notificar_pedido_web ON public.orders;
CREATE TRIGGER trg_notificar_pedido_web
  AFTER INSERT ON public.orders
  FOR EACH ROW
  WHEN (NEW.origin = 'web')
  EXECUTE FUNCTION public.fn_notificar_pedido_web();

-- -----------------------------------------------------------------------------
-- 8. store_list_my_orders: el cliente ve el motivo del rechazo (columna nueva al final)
-- -----------------------------------------------------------------------------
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

-- >>> AUTOVERIFICACION

-- -----------------------------------------------------------------------------
-- AUTOVERIFICACION A: catalogo
-- -----------------------------------------------------------------------------
DO $verify_catalog$
DECLARE
  r      record;
  v_n    int;
  v_src  text;
  v_def  text;
BEGIN
  FOR r IN SELECT * FROM (VALUES
      ('approve_web_order',        'p_order_id uuid',                'text',  true),
      ('reject_web_order',         'p_order_id uuid, p_reason text', 'void',  true),
      ('list_pending_web_orders',  '',                               'jsonb', true),
      ('fn_notificar_pedido_web',  '',                               'trigger', false)
    ) AS t(fname, fargs, fret, rpc)
  LOOP
    SELECT count(*) INTO v_n
      FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
     WHERE ns.nspname = 'public' AND p.proname = r.fname;
    IF v_n <> 1 THEN
      RAISE EXCEPTION 'D1.2 VERIFY FAIL: % debe existir exactamente una vez (hay %)', r.fname, v_n;
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
       WHERE ns.nspname = 'public' AND p.proname = r.fname
         AND pg_get_function_arguments(p.oid) = r.fargs
         AND pg_get_function_result(p.oid) = r.fret
         AND p.prosecdef
         AND p.proconfig IS NOT NULL
         AND EXISTS (SELECT 1 FROM unnest(p.proconfig) c WHERE c ILIKE 'search_path=%public%pg_temp%')
    ) THEN
      RAISE EXCEPTION 'D1.2 VERIFY FAIL: % no es SECURITY DEFINER con search_path fijo y la firma/retorno esperados', r.fname;
    END IF;

    IF EXISTS (
      SELECT 1 FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace,
             LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
       WHERE ns.nspname = 'public' AND p.proname = r.fname AND a.privilege_type = 'EXECUTE'
         AND (a.grantee = 0 OR a.grantee IN (SELECT oid FROM pg_roles WHERE rolname IN ('anon', 'service_role')))
    ) THEN
      RAISE EXCEPTION 'D1.2 VERIFY FAIL: % tiene EXECUTE para PUBLIC/anon/service_role', r.fname;
    END IF;

    IF r.rpc AND NOT has_function_privilege('authenticated', ('public.' || r.fname || '(' ||
         CASE r.fname WHEN 'approve_web_order' THEN 'uuid' WHEN 'reject_web_order' THEN 'uuid, text' ELSE '' END || ')')::regprocedure, 'EXECUTE') THEN
      RAISE EXCEPTION 'D1.2 VERIFY FAIL: authenticated no tiene EXECUTE sobre %', r.fname;
    END IF;
    IF NOT r.rpc AND has_function_privilege('authenticated', ('public.' || r.fname || '()')::regprocedure, 'EXECUTE') THEN
      RAISE EXCEPTION 'D1.2 VERIFY FAIL: la funcion de trigger % es invocable por authenticated', r.fname;
    END IF;

    -- identidad solo de auth.uid()/claims por helpers; jamas metadata editable por el usuario
    SELECT p.prosrc INTO v_src FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
     WHERE ns.nspname = 'public' AND p.proname = r.fname;
    IF v_src ILIKE '%user_metadata%' OR v_src ILIKE '%app_metadata%' THEN
      RAISE EXCEPTION 'D1.2 VERIFY FAIL: % lee metadata del JWT directamente', r.fname;
    END IF;
  END LOOP;

  -- las tres RPC exigen personal interno + permiso de aprobar
  FOR r IN SELECT p.proname, p.prosrc FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
            WHERE ns.nspname = 'public' AND p.proname IN ('approve_web_order', 'reject_web_order', 'list_pending_web_orders')
  LOOP
    IF r.prosrc NOT ILIKE '%assert_internal_user()%' OR r.prosrc NOT ILIKE '%has_permission(''pedidos'', ''approve'')%' THEN
      RAISE EXCEPTION 'D1.2 VERIFY FAIL: % no exige assert_internal_user() y has_permission(pedidos, approve)', r.proname;
    END IF;
  END LOOP;

  -- D1.3: concurrencia. Pedido y lotes se bloquean con FOR UPDATE (al menos dos), el lock del pedido
  -- va ANTES de leer su estado, y los lotes en orden determinista
  SELECT p.prosrc INTO v_src FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
   WHERE ns.nspname = 'public' AND p.proname = 'approve_web_order';
  IF (length(v_src) - length(replace(v_src, 'FOR UPDATE', ''))) / length('FOR UPDATE') < 2 THEN
    RAISE EXCEPTION 'D1.3 VERIFY FAIL: approve_web_order debe bloquear pedido y lotes con FOR UPDATE';
  END IF;
  IF v_src !~* 'ORDER BY p\.id\s+FOR UPDATE' THEN
    RAISE EXCEPTION 'D1.3 VERIFY FAIL: los lotes deben bloquearse ORDER BY p.id FOR UPDATE (sin deadlocks)';
  END IF;
  IF position('FOR UPDATE' IN v_src) > position('Stock insuficiente' IN v_src) THEN
    RAISE EXCEPTION 'D1.3 VERIFY FAIL: el FOR UPDATE debe ir antes de la verificacion de stock';
  END IF;
  -- no descuenta stock por su cuenta (lo hace el trigger, una sola vez)
  IF v_src ~* 'update\s+(public\.)?products' THEN
    RAISE EXCEPTION 'D1.2 VERIFY FAIL: approve_web_order no debe actualizar products (doble descuento con el trigger)';
  END IF;
  SELECT p.prosrc INTO v_src FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
   WHERE ns.nspname = 'public' AND p.proname = 'reject_web_order';
  IF v_src ~* 'products' THEN
    RAISE EXCEPTION 'D1.2 VERIFY FAIL: reject_web_order no debe tocar products';
  END IF;
  IF position('FOR UPDATE' IN v_src) = 0 THEN
    RAISE EXCEPTION 'D1.3 VERIFY FAIL: reject_web_order debe bloquear el pedido con FOR UPDATE';
  END IF;

  -- trigger de stock extendido, con search_path fijo, y sigue siendo el unico trigger de aprobacion
  SELECT p.prosrc, array_to_string(p.proconfig, ',') INTO v_src, v_def
    FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
   WHERE ns.nspname = 'public' AND p.proname = 'deduct_inventory_on_approval';
  IF v_src IS NULL OR v_src NOT ILIKE '%OLD.status = ''Draft''%' OR v_src NOT ILIKE '%OLD.status = ''Pending''%'
     OR v_src NOT ILIKE '%origin = ''web''%' OR v_def NOT ILIKE '%search_path%' THEN
    RAISE EXCEPTION 'D1.2 VERIFY FAIL: deduct_inventory_on_approval no cubre Draft->Approved y Pending->Approved web (con search_path fijo)';
  END IF;
  IF (SELECT count(*) FROM pg_trigger t WHERE t.tgrelid = 'public.orders'::regclass AND NOT t.tgisinternal
         AND t.tgfoid = 'public.deduct_inventory_on_approval'::regproc) <> 1 THEN
    RAISE EXCEPTION 'D1.2 VERIFY FAIL: debe haber exactamente un trigger de descuento por aprobacion en orders';
  END IF;

  -- trigger de notificacion
  SELECT pg_get_triggerdef(t.oid) INTO v_def
    FROM pg_trigger t WHERE t.tgrelid = 'public.orders'::regclass AND t.tgname = 'trg_notificar_pedido_web' AND NOT t.tgisinternal;
  IF v_def IS NULL OR v_def NOT ILIKE '%AFTER INSERT%' OR v_def NOT ILIKE '%origin%web%' THEN
    RAISE EXCEPTION 'D1.2 VERIFY FAIL: trg_notificar_pedido_web ausente o mal definido: %', coalesce(v_def, 'NULL');
  END IF;

  -- policy
  SELECT coalesce(qual, '') || ' ## ' || cmd INTO v_def
    FROM pg_policies WHERE schemaname = 'public' AND tablename = 'orders' AND policyname = 'orders_select_web_pending';
  IF v_def IS NULL OR v_def NOT ILIKE '%origin = ''web''%' OR v_def NOT ILIKE '%Pending%' OR v_def NOT ILIKE '%seller_id IS NULL%'
     OR v_def NOT ILIKE '%has_permission%' OR v_def NOT ILIKE '%tenant_id%' OR v_def NOT ILIKE '%## SELECT' THEN
    RAISE EXCEPTION 'D1.2 VERIFY FAIL: policy orders_select_web_pending ausente o mal definida: %', coalesce(v_def, 'NULL');
  END IF;

  -- store_list_my_orders expone rejection_reason y conserva su blindaje
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
     WHERE ns.nspname = 'public' AND p.proname = 'store_list_my_orders'
       AND pg_get_function_result(p.oid) =
           'TABLE(order_number text, status text, total_amount numeric, created_at timestamp with time zone, items jsonb, rejection_reason text)'
       AND p.prosecdef AND p.provolatile = 's'
  ) THEN
    RAISE EXCEPTION 'D1.2 VERIFY FAIL: store_list_my_orders no devuelve rejection_reason o perdio SECURITY DEFINER/STABLE';
  END IF;
  IF has_function_privilege('anon', 'public.store_list_my_orders()'::regprocedure, 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.store_list_my_orders()'::regprocedure, 'EXECUTE') THEN
    RAISE EXCEPTION 'D1.2 VERIFY FAIL: privilegios de store_list_my_orders (anon sin EXECUTE, authenticated con EXECUTE)';
  END IF;

  -- seed: ningun otro rol gano pedidos.can_approve con esta migracion
  SELECT count(*) INTO v_n FROM public.permission_matrix
   WHERE resource = 'pedidos' AND can_approve AND role_name NOT IN ('admin', 'supervisor');
  IF v_n <> current_setting('d1.approvers_other')::int THEN
    RAISE EXCEPTION 'D1.2 VERIFY FAIL: otros roles ganaron pedidos.can_approve (% antes, % despues)',
      current_setting('d1.approvers_other'), v_n;
  END IF;
  SELECT count(*) INTO v_n FROM public.permission_matrix
   WHERE resource = 'pedidos' AND role_name IN ('admin', 'supervisor') AND NOT coalesce(can_approve, false);
  IF v_n > 0 THEN
    RAISE NOTICE 'D1.2: % fila(s) admin/supervisor de pedidos tienen can_approve=false (decision del tenant, no se pisan): nadie de ese rol podra aprobar hasta habilitarlo en la matriz de roles', v_n;
  END IF;
END
$verify_catalog$;

-- -----------------------------------------------------------------------------
-- AUTOVERIFICACION B: comportamiento (JWT simulados + SET LOCAL ROLE; todo se deshace)
-- -----------------------------------------------------------------------------
DO $verify_behavior$
DECLARE
  c_appr  CONSTANT text := 'SELECT public.approve_web_order(%L::uuid)';
  c_rej   CONSTANT text := 'SELECT public.reject_web_order(%L::uuid, %L)';
  c_list  CONSTANT text := 'SELECT jsonb_array_length(public.list_pending_web_orders())::text';
  c_anon  CONSTANT text := '{"role": "anon"}';
  v_stamp text := 'zzd12-' || substr(gen_random_uuid()::text, 1, 8);
  v_fail  text := '';
  v_ready boolean := false;
  tA uuid := gen_random_uuid();  tB uuid := gen_random_uuid();  tC uuid := gen_random_uuid();
  uAdm uuid := gen_random_uuid();   -- admin tenant A
  uSup uuid := gen_random_uuid();   -- supervisor tenant A
  uVen uuid := gen_random_uuid();   -- vendedor (own) tenant A
  uDes uuid := gen_random_uuid();   -- despachador tenant A
  uMul uuid := gen_random_uuid();   -- vendedor + supervisor tenant A
  uIna uuid := gen_random_uuid();   -- supervisor INACTIVO tenant A
  uAdB uuid := gen_random_uuid();   -- admin tenant B
  uCus uuid := gen_random_uuid();   -- cliente de tienda (sin perfil)
  cA uuid; cB uuid; cC uuid;
  p1 uuid; p2 uuid; p3 uuid; p4 uuid; pB uuid;
  o1 uuid; o2 uuid; o3 uuid; o4 uuid; o5 uuid; o6 uuid; o7 uuid; o8 uuid;
  jAdm text; jSup text; jVen text; jDes text; jMul text; jIna text; jAdB text; jCus text; jCusH text;
  v_n int;
  v_txt text;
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

    -- ---------------------------------------------------------------- fixtures
    UPDATE public.tenants SET store_enabled = false WHERE store_enabled;   -- handle_new_user no crea customers
    INSERT INTO public.tenants (id, name) VALUES (tA, v_stamp || ' A'), (tB, v_stamp || ' B'), (tC, v_stamp || ' C');

    BEGIN
      INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, email_confirmed_at)
      SELECT x.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v_stamp || '-' || x.tag || '@test.invalid',
             '', '{}'::jsonb, '{}'::jsonb, now(), now(), now()
        FROM (VALUES (uAdm, 'adm'), (uSup, 'sup'), (uVen, 'ven'), (uDes, 'des'), (uMul, 'mul'), (uIna, 'ina'), (uAdB, 'adb'), (uCus, 'cus')) AS x(id, tag);

      INSERT INTO public.user_profiles (id, tenant_id, role, full_name, email, is_active)
      VALUES (uAdm, tA, ARRAY['admin'],               'ZZ Admin',   v_stamp || '-adm@test.invalid', true),
             (uSup, tA, ARRAY['supervisor'],          'ZZ Super',   v_stamp || '-sup@test.invalid', true),
             (uVen, tA, ARRAY['vendedor'],            'ZZ Vend',    v_stamp || '-ven@test.invalid', true),
             (uDes, tA, ARRAY['despachador'],         'ZZ Desp',    v_stamp || '-des@test.invalid', true),
             (uMul, tA, ARRAY['vendedor','supervisor'], 'ZZ Multi', v_stamp || '-mul@test.invalid', true),
             (uIna, tA, ARRAY['supervisor'],          'ZZ Inact',   v_stamp || '-ina@test.invalid', false),
             (uAdB, tB, ARRAY['admin'],               'ZZ AdminB',  v_stamp || '-adb@test.invalid', true);
      v_ready := true;
    EXCEPTION WHEN OTHERS THEN
      RAISE NOTICE 'D1.2 VERIFY: no se pudieron crear fixtures de usuarios (%): se omite el bloque de comportamiento', SQLERRM;
    END;

    IF v_ready THEN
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

      INSERT INTO public.customers (tenant_id, auth_user_id, email, business_name, contact_name, phone, address, department, municipality, status)
      VALUES (tA, uCus, v_stamp || '-cus@test.invalid', 'Cliente ZZ A', 'Contacto ZZ', '70000001', 'Calle 1', 'San Salvador', 'Soyapango', 'activo');
      INSERT INTO public.customers (tenant_id, business_name, status) VALUES (tB, 'Cliente ZZ B', 'activo');
      INSERT INTO public.customers (tenant_id, business_name, status) VALUES (tC, 'Cliente ZZ C', 'activo');
      SELECT id INTO cA FROM public.customers WHERE tenant_id = tA AND auth_user_id = uCus;
      SELECT id INTO cB FROM public.customers WHERE tenant_id = tB AND business_name = 'Cliente ZZ B';
      SELECT id INTO cC FROM public.customers WHERE tenant_id = tC;

      -- lotes: Manzana en 2 lotes (3 + 4), Pera 10, Uva 2 (insuficiente para 5), otro tenant
      INSERT INTO public.products (tenant_id, name, brand, caliber, quality, shipment_number, available_quantity, price, status, entry_date, created_at)
      VALUES (tA, 'ZZ Manzana', 'ZZ', 'C1', 'Q1', 'ZZ-L1', 3.00, 10.00, 'active', DATE '2026-01-01', now() - interval '9 days'),
             (tA, 'ZZ Manzana', 'ZZ', 'C1', 'Q1', 'ZZ-L2', 4.00, 12.00, 'active', DATE '2026-02-01', now() - interval '8 days'),
             (tA, 'ZZ Pera',    'ZZ', 'C2', 'Q1', 'ZZ-L3', 10.00, 5.00, 'active', DATE '2026-01-01', now() - interval '7 days'),
             (tA, 'ZZ Uva',     'ZZ', 'C3', 'Q1', 'ZZ-L4', 2.00,  4.00, 'active', DATE '2026-01-01', now() - interval '6 days'),
             (tB, 'ZZ Otro',    'ZZ', 'C9', 'Q1', 'ZZ-L5', 10.00, 7.00, 'active', DATE '2026-01-01', now() - interval '5 days');
      SELECT id INTO p1 FROM public.products WHERE tenant_id = tA AND shipment_number = 'ZZ-L1';
      SELECT id INTO p2 FROM public.products WHERE tenant_id = tA AND shipment_number = 'ZZ-L2';
      SELECT id INTO p3 FROM public.products WHERE tenant_id = tA AND shipment_number = 'ZZ-L3';
      SELECT id INTO p4 FROM public.products WHERE tenant_id = tA AND shipment_number = 'ZZ-L4';
      SELECT id INTO pB FROM public.products WHERE tenant_id = tB AND shipment_number = 'ZZ-L5';

      jAdm := jsonb_build_object('sub', uAdm, 'role', 'authenticated', 'app_metadata', jsonb_build_object('tenant_id', tA, 'roles', jsonb_build_array('admin')))::text;
      jSup := jsonb_build_object('sub', uSup, 'role', 'authenticated', 'app_metadata', jsonb_build_object('tenant_id', tA, 'roles', jsonb_build_array('supervisor')))::text;
      jVen := jsonb_build_object('sub', uVen, 'role', 'authenticated', 'app_metadata', jsonb_build_object('tenant_id', tA, 'roles', jsonb_build_array('vendedor')))::text;
      jDes := jsonb_build_object('sub', uDes, 'role', 'authenticated', 'app_metadata', jsonb_build_object('tenant_id', tA, 'roles', jsonb_build_array('despachador')))::text;
      jMul := jsonb_build_object('sub', uMul, 'role', 'authenticated', 'app_metadata', jsonb_build_object('tenant_id', tA, 'roles', jsonb_build_array('vendedor', 'supervisor')))::text;
      jIna := jsonb_build_object('sub', uIna, 'role', 'authenticated', 'app_metadata', jsonb_build_object('tenant_id', tA, 'roles', jsonb_build_array('supervisor')))::text;
      jAdB := jsonb_build_object('sub', uAdB, 'role', 'authenticated', 'app_metadata', jsonb_build_object('tenant_id', tB, 'roles', jsonb_build_array('admin')))::text;
      jCus := jsonb_build_object('sub', uCus, 'role', 'authenticated')::text;
      -- cliente con claims HOSTILES (tenant ajeno + rol admin en app y user metadata)
      jCusH := jsonb_build_object('sub', uCus, 'role', 'authenticated',
                 'app_metadata',  jsonb_build_object('tenant_id', tA, 'roles', jsonb_build_array('admin')),
                 'user_metadata', jsonb_build_object('tenant_id', tA, 'roles', jsonb_build_array('admin')))::text;

      -- pedidos: se insertan como duenio (contexto de confianza); el trigger de notificacion corre
      INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, origin, subtotal, total_amount, notes, created_at) VALUES
        (tA, v_stamp || '-1', cA, NULL, 'Pending', 'web', 66.00, 66.00, 'nota 1', now() - interval '4 hours'),
        (tA, v_stamp || '-2', cA, NULL, 'Pending', 'web', 20.00, 20.00, NULL,     now() - interval '3 hours'),
        (tA, v_stamp || '-3', cA, NULL, 'Pending', 'web', 20.00, 20.00, NULL,     now() - interval '2 hours'),
        (tA, v_stamp || '-4', cA, NULL, 'Pending', 'web',  5.00,  5.00, NULL,     now() - interval '1 hours'),
        (tB, v_stamp || '-5', cB, NULL, 'Pending', 'web',  7.00,  7.00, NULL,     now());
      SELECT id INTO o1 FROM public.orders WHERE order_number = v_stamp || '-1';
      SELECT id INTO o2 FROM public.orders WHERE order_number = v_stamp || '-2';
      SELECT id INTO o3 FROM public.orders WHERE order_number = v_stamp || '-3';
      SELECT id INTO o4 FROM public.orders WHERE order_number = v_stamp || '-4';
      SELECT id INTO o5 FROM public.orders WHERE order_number = v_stamp || '-5';
      -- internos: Pending legacy (con vendedor) y Draft
      INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, subtotal, total_amount, created_at) VALUES
        (tA, v_stamp || '-6', cA, uAdm, 'Pending', 10.00, 10.00, now()),
        (tA, v_stamp || '-7', cA, uSup, 'Draft',   10.00, 10.00, now());
      SELECT id INTO o6 FROM public.orders WHERE order_number = v_stamp || '-6';
      SELECT id INTO o7 FROM public.orders WHERE order_number = v_stamp || '-7';
      -- pedido web en un tenant sin aprobadores: crear el pedido NO debe fallar
      INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, origin, subtotal, total_amount)
      VALUES (tC, v_stamp || '-8', cC, NULL, 'Pending', 'web', 1.00, 1.00) RETURNING id INTO o8;

      INSERT INTO public.order_items (order_id, product_id, quantity, unit_price, total_price) VALUES
        (o1, p1, 3, 10.00, 30.00), (o1, p2, 2, 12.00, 24.00), (o1, p3, 1, 5.00, 5.00),     -- multi-lote: Manzana 3+2, Pera 1
        (o2, p4, 5, 4.00, 20.00),                                                             -- Uva 5 > 2
        (o3, p3, 4, 5.00, 20.00),
        (o4, p3, 1, 5.00, 5.00),
        (o5, pB, 1, 7.00, 7.00),
        (o6, p3, 2, 5.00, 10.00),
        (o7, p3, 2, 5.00, 10.00);

      -- ================================================================ fan-out de notificaciones
      PERFORM pg_temp.zz_chk('N1 pedido web A notifica a 3 de 4 (admin, supervisor, multirol)',
        (SELECT count(*) = 3 FROM public.notificaciones WHERE referencia_id = o1 AND tipo = 'pedido_web' AND tenant_id = tA));
      PERFORM pg_temp.zz_chk('N2 destinatarios exactos: admin, supervisor, vendedor+supervisor (no vendedor, despachador ni inactivo)',
        (SELECT coalesce(array_agg(usuario_id ORDER BY usuario_id), '{}') = (SELECT array_agg(x ORDER BY x) FROM unnest(ARRAY[uAdm, uSup, uMul]) x)
           FROM public.notificaciones WHERE referencia_id = o1));
      PERFORM pg_temp.zz_chk('N3 aislamiento de tenant: el pedido de B solo notifica al admin de B',
        (SELECT count(*) = 1 AND bool_and(usuario_id = uAdB AND tenant_id = tB) FROM public.notificaciones WHERE referencia_id = o5));
      PERFORM pg_temp.zz_chk('N4 los pedidos internos no notifican',
        (SELECT count(*) = 0 FROM public.notificaciones WHERE referencia_id IN (o6, o7)));
      PERFORM pg_temp.zz_chk('N5 tenant sin aprobadores: el pedido se creo y no hay notificaciones',
        o8 IS NOT NULL AND (SELECT count(*) = 0 FROM public.notificaciones WHERE referencia_id = o8));
      PERFORM pg_temp.zz_chk('N6 contenido de la notificacion',
        (SELECT bool_and(titulo <> '' AND mensaje LIKE '%' || v_stamp || '-1%') FROM public.notificaciones WHERE referencia_id = o1));

      -- ================================================================ bandeja (list_pending_web_orders)
      PERFORM pg_temp.zz_ex('L1 anon',                         pg_temp.zz_try(c_anon, 'anon', c_list), '42501');
      PERFORM pg_temp.zz_ex('L2 cliente de tienda',            pg_temp.zz_try(jCus,  'authenticated', c_list), '42501');
      PERFORM pg_temp.zz_ex('L3 cliente con claims hostiles',  pg_temp.zz_try(jCusH, 'authenticated', c_list), '42501');
      PERFORM pg_temp.zz_ex('L4 vendedor sin can_approve',     pg_temp.zz_try(jVen,  'authenticated', c_list), '42501');
      PERFORM pg_temp.zz_ex('L5 despachador',                  pg_temp.zz_try(jDes,  'authenticated', c_list), '42501');
      PERFORM pg_temp.zz_ex('L6 supervisor inactivo',          pg_temp.zz_try(jIna,  'authenticated', c_list), '42501');
      PERFORM pg_temp.zz_chk('L7 admin A ve exactamente los 4 web Pending de su tenant',
        pg_temp.zz_q(jAdm, 'authenticated', c_list) = '4');
      PERFORM pg_temp.zz_chk('L8 supervisor A tambien',
        pg_temp.zz_q(jSup, 'authenticated', c_list) = '4');
      PERFORM pg_temp.zz_chk('L9 admin B ve solo el suyo (cross-tenant)',
        pg_temp.zz_q(jAdB, 'authenticated', c_list) = '1');
      PERFORM pg_temp.zz_chk('L10 orden por antiguedad, items por lote y datos del cliente',
        pg_temp.zz_q(jAdm, 'authenticated',
          format($q$SELECT (j->0->>'order_number' = %L AND j->3->>'order_number' = %L
                    AND jsonb_array_length(j->0->'items') = 3
                    AND j->0->'customer'->>'phone' = '70000001' AND j->0->'customer'->>'name' = 'Contacto ZZ'
                    AND (j->0->'items'->0->>'available_quantity')::numeric = 3
                    AND NOT j::text ILIKE '%%cost%%')::text
                   FROM (SELECT public.list_pending_web_orders() AS j) s$q$, v_stamp || '-1', v_stamp || '-4')) = 'true');

      -- ================================================================ policy orders_select_web_pending
      PERFORM pg_temp.zz_chk('V1 vendedor own ve un web Pending sin vendedor de su tenant',
        pg_temp.zz_q(jVen, 'authenticated', format('SELECT count(*)::text FROM public.orders WHERE id = %L', o4)) = '1');
      PERFORM pg_temp.zz_chk('V2 admin de otro tenant NO lo ve',
        pg_temp.zz_q(jAdB, 'authenticated', format('SELECT count(*)::text FROM public.orders WHERE id = %L', o4)) = '0');

      -- ================================================================ permisos y estados invalidos
      PERFORM pg_temp.zz_ex('P1 anon aprueba',                   pg_temp.zz_try(c_anon, 'anon', format(c_appr, o4)), '42501');
      PERFORM pg_temp.zz_ex('P2 cliente de tienda aprueba',      pg_temp.zz_try(jCus,  'authenticated', format(c_appr, o4)), '42501');
      PERFORM pg_temp.zz_ex('P3 cliente con claims hostiles',    pg_temp.zz_try(jCusH, 'authenticated', format(c_appr, o4)), '42501');
      PERFORM pg_temp.zz_ex('P4 vendedor sin can_approve',       pg_temp.zz_try(jVen,  'authenticated', format(c_appr, o4)), '42501');
      PERFORM pg_temp.zz_ex('P5 despachador',                    pg_temp.zz_try(jDes,  'authenticated', format(c_appr, o4)), '42501');
      PERFORM pg_temp.zz_ex('P6 supervisor inactivo',            pg_temp.zz_try(jIna,  'authenticated', format(c_appr, o4)), '42501');
      PERFORM pg_temp.zz_ex('P7 admin de otro tenant (cross-tenant)', pg_temp.zz_try(jAdB, 'authenticated', format(c_appr, o1)), 'WA004');
      PERFORM pg_temp.zz_ex('P8 pedido inexistente',             pg_temp.zz_try(jAdm, 'authenticated', format(c_appr, gen_random_uuid())), 'WA004');
      PERFORM pg_temp.zz_ex('P9 id NULL',                        pg_temp.zz_try(jAdm, 'authenticated', 'SELECT public.approve_web_order(NULL)'), 'WA004');
      PERFORM pg_temp.zz_ex('P10 pedido interno (Pending legacy)', pg_temp.zz_try(jAdm, 'authenticated', format(c_appr, o6)), 'WA001');
      PERFORM pg_temp.zz_ex('P11 pedido Draft',                  pg_temp.zz_try(jAdm, 'authenticated', format(c_appr, o7)), 'WA001');
      PERFORM pg_temp.zz_chk('P12 nada cambio tras los rechazos (pedido y stock)',
        (SELECT status = 'Pending' AND seller_id IS NULL FROM public.orders WHERE id = o4)
        AND (SELECT available_quantity = 10 FROM public.products WHERE id = p3));

      -- ================================================================ stock insuficiente: sin cambios
      PERFORM pg_temp.zz_ex('S1 stock insuficiente (Uva 5 de 2)', pg_temp.zz_try(jAdm, 'authenticated', format(c_appr, o2)), 'WA002', 'ZZ Uva');
      PERFORM pg_temp.zz_ex('S2 el mensaje trae pedido y disponible (es personal interno)',
        pg_temp.zz_try(jAdm, 'authenticated', format(c_appr, o2)), 'WA002', 'pedido 5, disponible 2');
      PERFORM pg_temp.zz_chk('S3 el pedido sigue Pending sin vendedor y el stock no cambio',
        (SELECT status = 'Pending' AND seller_id IS NULL FROM public.orders WHERE id = o2)
        AND (SELECT available_quantity = 2 FROM public.products WHERE id = p4));

      -- ================================================================ aprobacion OK (multi-lote)
      PERFORM pg_temp.zz_ex('A1 admin aprueba pedido multi-lote', pg_temp.zz_try(jAdm, 'authenticated', format(c_appr, o1)), 'OK');
      PERFORM pg_temp.zz_chk('A2 Approved con vendedor = quien aprobo',
        (SELECT status = 'Approved' AND seller_id = uAdm FROM public.orders WHERE id = o1));
      PERFORM pg_temp.zz_chk('A3 stock descontado exactamente una vez por lote (3->0, 4->2, Pera 10->9)',
        (SELECT available_quantity FROM public.products WHERE id = p1) = 0
        AND (SELECT available_quantity FROM public.products WHERE id = p2) = 2
        AND (SELECT available_quantity FROM public.products WHERE id = p3) = 9);
      PERFORM pg_temp.zz_chk('A4 devuelve el numero de pedido',
        pg_temp.zz_q(jSup, 'authenticated', format('SELECT public.approve_web_order(%L::uuid)', o4)) = v_stamp || '-4');
      PERFORM pg_temp.zz_chk('A5 supervisor aprueba: vendedor = supervisor, Pera 9->8',
        (SELECT status = 'Approved' AND seller_id = uSup FROM public.orders WHERE id = o4)
        AND (SELECT available_quantity = 8 FROM public.products WHERE id = p3));

      -- ================================================================ doble aprobacion
      PERFORM pg_temp.zz_ex('DB1 segunda aprobacion del mismo pedido', pg_temp.zz_try(jAdm, 'authenticated', format(c_appr, o1)), 'WA001');
      PERFORM pg_temp.zz_ex('DB2 aprobar con otro usuario un pedido ya aprobado', pg_temp.zz_try(jSup, 'authenticated', format(c_appr, o1)), 'WA001');
      PERFORM pg_temp.zz_chk('DB3 sin segundo descuento y el vendedor no cambio',
        (SELECT available_quantity FROM public.products WHERE id = p1) = 0
        AND (SELECT available_quantity FROM public.products WHERE id = p2) = 2
        AND (SELECT available_quantity FROM public.products WHERE id = p3) = 8
        AND (SELECT seller_id = uAdm FROM public.orders WHERE id = o1));
      PERFORM pg_temp.zz_chk('DB4 la bandeja ya no los lista (quedan o2 y o3)',
        pg_temp.zz_q(jAdm, 'authenticated', c_list) = '2');

      -- ================================================================ rechazo
      PERFORM pg_temp.zz_ex('R1 cliente rechaza',     pg_temp.zz_try(jCus, 'authenticated', format(c_rej, o3, 'x')), '42501');
      PERFORM pg_temp.zz_ex('R2 vendedor rechaza',    pg_temp.zz_try(jVen, 'authenticated', format(c_rej, o3, 'x')), '42501');
      PERFORM pg_temp.zz_ex('R3 anon rechaza',        pg_temp.zz_try(c_anon, 'anon', format(c_rej, o3, 'x')), '42501');
      PERFORM pg_temp.zz_ex('R4 motivo NULL',         pg_temp.zz_try(jAdm, 'authenticated', format('SELECT public.reject_web_order(%L::uuid, NULL)', o3)), 'WA003');
      PERFORM pg_temp.zz_ex('R5 motivo vacio',        pg_temp.zz_try(jAdm, 'authenticated', format(c_rej, o3, '')), 'WA003');
      PERFORM pg_temp.zz_ex('R6 motivo solo espacios', pg_temp.zz_try(jAdm, 'authenticated', format(c_rej, o3, E'  \n\t ')), 'WA003');
      PERFORM pg_temp.zz_ex('R7 motivo de 501 caracteres', pg_temp.zz_try(jAdm, 'authenticated', format(c_rej, o3, repeat('x', 501))), 'WA003');
      PERFORM pg_temp.zz_ex('R8 admin de otro tenant', pg_temp.zz_try(jAdB, 'authenticated', format(c_rej, o3, 'x')), 'WA004');
      PERFORM pg_temp.zz_ex('R9 pedido interno',      pg_temp.zz_try(jAdm, 'authenticated', format(c_rej, o6, 'x')), 'WA001');
      PERFORM pg_temp.zz_ex('R10 pedido ya aprobado', pg_temp.zz_try(jAdm, 'authenticated', format(c_rej, o1, 'x')), 'WA001');
      PERFORM pg_temp.zz_chk('R11 sin cambios tras los rechazos invalidos',
        (SELECT status = 'Pending' AND rejection_reason IS NULL FROM public.orders WHERE id = o3));
      PERFORM pg_temp.zz_ex('R12 rechazo valido (motivo con espacios)', pg_temp.zz_try(jAdm, 'authenticated', format(c_rej, o3, '  Sin stock real  ')), 'OK');
      PERFORM pg_temp.zz_chk('R13 Cancelled, motivo recortado, sin vendedor y stock intacto',
        (SELECT status = 'Cancelled' AND rejection_reason = 'Sin stock real' AND seller_id IS NULL FROM public.orders WHERE id = o3)
        AND (SELECT available_quantity = 8 FROM public.products WHERE id = p3));
      PERFORM pg_temp.zz_ex('R14 rechazar dos veces',  pg_temp.zz_try(jAdm, 'authenticated', format(c_rej, o3, 'otra vez')), 'WA001');
      PERFORM pg_temp.zz_ex('R15 aprobar un rechazado', pg_temp.zz_try(jAdm, 'authenticated', format(c_appr, o3)), 'WA001');
      PERFORM pg_temp.zz_ex('R16 motivo de 500 caracteres exactos es valido',
        pg_temp.zz_try(jAdm, 'authenticated', format(c_rej, o2, repeat('y', 500))), 'OK');
      PERFORM pg_temp.zz_chk('R17 el motivo de 500 caracteres se guardo completo',
        (SELECT status = 'Cancelled' AND char_length(rejection_reason) = 500 FROM public.orders WHERE id = o2));

      -- ================================================================ el cliente ve el motivo
      PERFORM pg_temp.zz_chk('C1 el cliente ve el motivo de su pedido rechazado',
        pg_temp.zz_q(jCus, 'authenticated', format($q$SELECT rejection_reason FROM public.store_list_my_orders() WHERE order_number = %L$q$, v_stamp || '-3')) = 'Sin stock real');
      PERFORM pg_temp.zz_chk('C2 un pedido aprobado no trae motivo y conserva items/estado',
        pg_temp.zz_q(jCus, 'authenticated', format($q$SELECT (rejection_reason IS NULL AND status = 'Approved' AND jsonb_array_length(items) = 2)::text FROM public.store_list_my_orders() WHERE order_number = %L$q$, v_stamp || '-1')) = 'true');
      PERFORM pg_temp.zz_ex('C3 personal interno sigue rechazado en store_list_my_orders', pg_temp.zz_try(jAdm, 'authenticated', 'SELECT * FROM public.store_list_my_orders()'), '42501');

      -- ================================================================ tras la aprobacion se comporta como interno
      UPDATE public.orders SET status = 'Cancelled' WHERE id = o1;     -- cancelar un web aprobado (trigger existente)
      PERFORM pg_temp.zz_chk('X2 stock restaurado: 3, 4 y Pera 8+1',
        (SELECT available_quantity FROM public.products WHERE id = p1) = 3
        AND (SELECT available_quantity FROM public.products WHERE id = p2) = 4
        AND (SELECT available_quantity FROM public.products WHERE id = p3) = 9);

      -- ================================================================ triggers de stock sin cambios para internos
      UPDATE public.orders SET status = 'Approved' WHERE id = o7;      -- Draft -> Approved (descuenta como siempre)
      PERFORM pg_temp.zz_chk('T1 Draft->Approved interno descuenta (Pera 9->7)',
        (SELECT available_quantity = 7 FROM public.products WHERE id = p3));
      UPDATE public.orders SET status = 'Approved' WHERE id = o6;      -- Pending interno legacy -> Approved: NO descuenta
      PERFORM pg_temp.zz_chk('T2 Pending interno legacy -> Approved NO descuenta (Pera sigue 7)',
        (SELECT available_quantity = 7 FROM public.products WHERE id = p3));

      -- un fallo al notificar NUNCA aborta la creacion del pedido del cliente (la funcion se reemplaza
      -- por una que falla; todo se deshace con el centinela)
      CREATE OR REPLACE FUNCTION public.fn_crear_notificacion(p_tenant_id uuid, p_usuario_id uuid, p_tipo text, p_titulo text, p_mensaje text, p_referencia_id uuid DEFAULT NULL)
      RETURNS void LANGUAGE plpgsql AS $zz$ BEGIN RAISE EXCEPTION 'zz_notificacion_rota'; END $zz$;
      BEGIN
        INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, origin, subtotal, total_amount)
        VALUES (tA, v_stamp || '-9', cA, NULL, 'Pending', 'web', 1, 1);
        v_txt := 'OK';
      EXCEPTION WHEN OTHERS THEN
        v_txt := SQLSTATE || '|' || SQLERRM;
      END;
      PERFORM pg_temp.zz_ex('N7 notificacion rota: el pedido igual se crea', v_txt, 'OK');
      PERFORM pg_temp.zz_chk('N8 el pedido quedo creado sin notificaciones',
        (SELECT count(*) = 1 FROM public.orders WHERE order_number = v_stamp || '-9')
        AND (SELECT count(*) = 0 FROM public.notificaciones WHERE referencia_id = (SELECT id FROM public.orders WHERE order_number = v_stamp || '-9')));

      -- los pedidos de prueba no dejaron rastro en el estado real: se deshace TODO con el centinela
      SELECT string_agg(msg, E'\n - ') INTO v_fail FROM zz_fail;
    END IF;

    RAISE EXCEPTION 'd12_sentinel' USING ERRCODE = 'ZZ001', DETAIL = coalesce(v_fail, '');
  EXCEPTION WHEN SQLSTATE 'ZZ001' THEN
    GET STACKED DIAGNOSTICS v_fail = PG_EXCEPTION_DETAIL;   -- fixtures, GUCs y rol deshechos
  END;

  PERFORM set_config('request.jwt.claims', '', true);

  IF coalesce(v_fail, '') <> '' THEN
    RAISE EXCEPTION E'D1.2 VERIFY FAIL (comportamiento):\n - %', v_fail;
  END IF;
END
$verify_behavior$;

COMMIT;
