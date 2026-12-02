-- =============================================================================
-- F3 / D1.5 - Bloqueo en servidor de pedidos web Pending (change: tienda-web-clientes)
--
-- DECISION (2026-12-01): un pedido web 'Pending' NO se edita. Solo approve_web_order o
-- reject_web_order (20261215090000) pueden cambiarlo. Hoy "Editar" en el panel reemplaza items y
-- precios de un pedido web sin cambiar el estado ni avisar al cliente; esta migracion lo impide EN
-- EL SERVIDOR (la UI de D2.6 solo oculta los botones).
--
-- QUE BLOQUEA (cuando origin='web' AND status='Pending')
--   * orders:      INSERT (falsificar un pedido web), UPDATE (totales, notas, cliente, items, estado,
--                  origen: CUALQUIER columna) y DELETE
--   * order_items: INSERT / UPDATE / DELETE sobre un pedido asi
--   Error: SQLSTATE WA005 'pedido_web_pendiente'.
--   Pedidos internos y pedidos web ya aprobados / en preparacion / entregados / cancelados NO se
--   tocan: conservan exactamente la conducta de hoy (editar, cancelar con restitucion de stock...).
--
-- EXCEPCIONES (y por que un cliente no puede usarlas)
--   a) Creacion (store_create_order): INSERT de orders web Pending e INSERT de sus order_items.
--      Se permite SOLO si el rol efectivo de la sentencia (current_user) NO es un rol de API
--      (anon, authenticated, service_role, authenticator). Dentro de una funcion SECURITY DEFINER
--      current_user es el duenio de la funcion; un cliente de PostgREST/supabase-js siempre ejecuta
--      como authenticated/anon (el rol sale del JWT firmado) y NO puede cambiar current_user (SET ROLE
--      a un rol privilegiado no esta permitido para authenticated).
--   b) approve_web_order / reject_web_order: UPDATE del propio pedido. Exige AMBAS cosas:
--        1. current_user no es un rol de API (contexto de una funcion SECURITY DEFINER), y
--        2. la marca transaccional  teknergy.web_order_op  vale exactamente el id de ESE pedido
--           (la fijan esas dos funciones con set_config(..., true) justo antes del UPDATE y la limpian
--           al terminar; aplica a un solo pedido, no a todos).
--      Una GUC la puede fijar cualquiera con set_config(), asi que la marca SOLA no autoriza nada: un
--      cliente que la fije sigue siendo current_user='authenticated' => bloqueado (se prueba en la
--      autoverificacion, tambien con service_role, que tiene BYPASSRLS). La marca existe para que
--      OTRA funcion SECURITY DEFINER futura (que tambien corre como duenio) no pueda editar un web
--      Pending por accidente: tendria que conocer y fijar la marca.
--   El duenio SIN marca (editor SQL de un DBA, otra migracion) tambien queda bloqueado para
--   UPDATE/DELETE de un web Pending: es intencional ("solo aprobar o rechazar"). Un DBA que de verdad
--   necesite corregir datos puede hacer ALTER TABLE ... DISABLE TRIGGER aa_guard_pedido_web_orders /
--   aa_guard_pedido_web_items dentro de su transaccion y volverlos a habilitar.
--
-- LIMITES CONOCIDOS
--   * fn_pedido_web_bloqueado(uuid) (DEFINER, solo devuelve boolean) es ejecutable por los roles de
--     API: el trigger de order_items corre como el cliente y no puede leer orders si la RLS se lo
--     oculta. Revela, a quien conozca un uuid de pedido, si es un web Pending: irrelevante (uuid
--     inadivinable, sin datos).
--   * Los triggers se llaman aa_* para dispararse antes que los de stock existentes (orden alfabetico).
--
-- AUTOVERIFICACION (cualquier fallo => RAISE EXCEPTION => rollback total)
--   A. catalogo: triggers habilitados y bien definidos, guard INVOKER con search_path, helper DEFINER
--   B. comportamiento: creacion real por store_create_order permitida, aprobar/rechazar permitidos,
--      12 ataques de edicion como authenticated y como service_role (el pedido y sus items quedan
--      IDENTICOS, md5 antes/despues), marca fijada por un cliente inutil, marca de otro pedido
--      inutil, duenio sin marca bloqueado, pedidos internos / aprobados / cancelados siguen
--      editables, el stock se descuenta una sola vez, el flag se limpia.
--
-- Rollback: supabase/rollback/20261215100000_bloqueo_pedidos_web_pending.down.sql
-- Requiere: 20261215090000_aprobacion_pedidos_web.sql (el flag lo fijan sus funciones)
-- =============================================================================

BEGIN;

-- >>> IMPLEMENTACION

-- -----------------------------------------------------------------------------
-- 1. helper: ¿es un web Pending? (DEFINER: ve la fila aunque la RLS se la oculte al cliente)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_pedido_web_bloqueado(p_order_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.orders o
     WHERE o.id = p_order_id AND o.origin = 'web' AND o.status = 'Pending'
  );
$$;

REVOKE ALL ON FUNCTION public.fn_pedido_web_bloqueado(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pedido_web_bloqueado(uuid) TO anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 2. guard (SECURITY INVOKER a proposito: necesita ver el current_user REAL de la sentencia)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_guard_pedido_web_pending()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  c_api_roles CONSTANT text[] := ARRAY['anon', 'authenticated', 'service_role', 'authenticator'];
  v_api  boolean := current_user = ANY (c_api_roles);            -- la sentencia viene de un cliente de la API
  v_flag text    := nullif(current_setting('teknergy.web_order_op', true), '');  -- fijada por approve/reject
BEGIN
  IF TG_TABLE_NAME = 'orders' THEN
    IF TG_OP = 'INSERT' THEN
      -- creacion: solo desde una funcion DEFINER (store_create_order)
      IF NEW.origin = 'web' AND NEW.status = 'Pending' AND v_api THEN
        RAISE EXCEPTION 'pedido_web_pendiente: un pedido web pendiente solo se crea desde la tienda'
          USING ERRCODE = 'WA005';
      END IF;
      RETURN NEW;
    ELSIF TG_OP = 'UPDATE' THEN
      IF ((OLD.origin = 'web' AND OLD.status = 'Pending') OR (NEW.origin = 'web' AND NEW.status = 'Pending'))
         AND (v_api OR v_flag IS DISTINCT FROM OLD.id::text) THEN
        RAISE EXCEPTION 'pedido_web_pendiente: un pedido web pendiente solo se aprueba o se rechaza'
          USING ERRCODE = 'WA005';
      END IF;
      RETURN NEW;
    ELSE  -- DELETE
      IF OLD.origin = 'web' AND OLD.status = 'Pending'
         AND (v_api OR v_flag IS DISTINCT FROM OLD.id::text) THEN
        RAISE EXCEPTION 'pedido_web_pendiente: un pedido web pendiente solo se aprueba o se rechaza'
          USING ERRCODE = 'WA005';
      END IF;
      RETURN OLD;
    END IF;
  END IF;

  -- order_items
  IF TG_OP = 'INSERT' THEN
    -- creacion de los items del pedido web: solo desde una funcion DEFINER (sin marca)
    IF v_api AND public.fn_pedido_web_bloqueado(NEW.order_id) THEN
      RAISE EXCEPTION 'pedido_web_pendiente: un pedido web pendiente no se edita' USING ERRCODE = 'WA005';
    END IF;
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    IF (v_api OR v_flag IS DISTINCT FROM OLD.order_id::text OR NEW.order_id IS DISTINCT FROM OLD.order_id)
       AND (public.fn_pedido_web_bloqueado(OLD.order_id) OR public.fn_pedido_web_bloqueado(NEW.order_id)) THEN
      RAISE EXCEPTION 'pedido_web_pendiente: un pedido web pendiente no se edita' USING ERRCODE = 'WA005';
    END IF;
    RETURN NEW;
  ELSE  -- DELETE
    IF (v_api OR v_flag IS DISTINCT FROM OLD.order_id::text)
       AND public.fn_pedido_web_bloqueado(OLD.order_id) THEN
      RAISE EXCEPTION 'pedido_web_pendiente: un pedido web pendiente no se edita' USING ERRCODE = 'WA005';
    END IF;
    RETURN OLD;
  END IF;
END;
$$;

DROP TRIGGER IF EXISTS aa_guard_pedido_web_orders ON public.orders;
CREATE TRIGGER aa_guard_pedido_web_orders
  BEFORE INSERT OR UPDATE OR DELETE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.fn_guard_pedido_web_pending();

DROP TRIGGER IF EXISTS aa_guard_pedido_web_items ON public.order_items;
CREATE TRIGGER aa_guard_pedido_web_items
  BEFORE INSERT OR UPDATE OR DELETE ON public.order_items
  FOR EACH ROW EXECUTE FUNCTION public.fn_guard_pedido_web_pending();

-- >>> AUTOVERIFICACION

-- -----------------------------------------------------------------------------
-- AUTOVERIFICACION A: catalogo
-- -----------------------------------------------------------------------------
DO $verify_catalog$
DECLARE
  r     record;
  v_def text;
  v_src text;
BEGIN
  FOR r IN SELECT * FROM (VALUES ('aa_guard_pedido_web_orders', 'orders'), ('aa_guard_pedido_web_items', 'order_items')) AS t(tname, tbl)
  LOOP
    SELECT pg_get_triggerdef(t.oid) INTO v_def
      FROM pg_trigger t
     WHERE t.tgrelid = ('public.' || r.tbl)::regclass AND t.tgname = r.tname AND NOT t.tgisinternal AND t.tgenabled = 'O';
    IF v_def IS NULL OR v_def NOT ILIKE '%BEFORE INSERT OR DELETE OR UPDATE%' OR v_def NOT ILIKE '%FOR EACH ROW%'
       OR v_def NOT ILIKE '%fn_guard_pedido_web_pending%' THEN
      RAISE EXCEPTION 'D1.5 VERIFY FAIL: trigger % ausente, deshabilitado o mal definido: %', r.tname, coalesce(v_def, 'NULL');
    END IF;
  END LOOP;

  -- el guard es INVOKER (necesita el current_user real) con search_path fijo
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
     WHERE ns.nspname = 'public' AND p.proname = 'fn_guard_pedido_web_pending'
       AND NOT p.prosecdef AND p.proconfig IS NOT NULL
       AND EXISTS (SELECT 1 FROM unnest(p.proconfig) c WHERE c ILIKE 'search_path=%public%pg_temp%')
  ) THEN
    RAISE EXCEPTION 'D1.5 VERIFY FAIL: fn_guard_pedido_web_pending debe ser SECURITY INVOKER con search_path fijo';
  END IF;
  SELECT p.prosrc INTO v_src FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
   WHERE ns.nspname = 'public' AND p.proname = 'fn_guard_pedido_web_pending';
  IF v_src NOT ILIKE '%current_user%' OR v_src NOT ILIKE '%teknergy.web_order_op%'
     OR v_src NOT ILIKE '%service_role%' OR v_src NOT ILIKE '%authenticated%' THEN
    RAISE EXCEPTION 'D1.5 VERIFY FAIL: el guard debe combinar current_user (roles de API) y la marca teknergy.web_order_op';
  END IF;

  -- helper DEFINER con search_path fijo
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
     WHERE ns.nspname = 'public' AND p.proname = 'fn_pedido_web_bloqueado' AND p.prosecdef AND p.proconfig IS NOT NULL
       AND pg_get_function_result(p.oid) = 'boolean'
  ) THEN
    RAISE EXCEPTION 'D1.5 VERIFY FAIL: fn_pedido_web_bloqueado debe ser SECURITY DEFINER con search_path fijo';
  END IF;

  -- approve/reject fijan la marca (D1.2)
  IF EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
     WHERE ns.nspname = 'public' AND p.proname IN ('approve_web_order', 'reject_web_order')
       AND p.prosrc NOT ILIKE '%set_config(''teknergy.web_order_op''%'
  ) OR (SELECT count(*) FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
         WHERE ns.nspname = 'public' AND p.proname IN ('approve_web_order', 'reject_web_order')) <> 2 THEN
    RAISE EXCEPTION 'D1.5 VERIFY FAIL: approve_web_order / reject_web_order deben existir y fijar la marca teknergy.web_order_op (aplicar 20261215090000 antes)';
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
  c_appr  CONSTANT text := 'SELECT public.approve_web_order(%L::uuid)';
  c_rej   CONSTANT text := 'SELECT public.reject_web_order(%L::uuid, %L)';
  v_stamp text := 'zzd15-' || substr(gen_random_uuid()::text, 1, 8);
  v_fail  text := '';
  v_ready boolean := false;
  v_svc   boolean := false;
  tA uuid := gen_random_uuid();
  uAdm uuid := gen_random_uuid();
  uCus uuid := gen_random_uuid();
  cA uuid; cX uuid;
  p1 uuid; p2 uuid;
  o1 uuid; o2 uuid; o3 uuid; oI uuid; oN uuid;
  jAdm text; jCus text;
  kP1 text := md5(lower('ZZ Pera') || '|C2|Q1');
  kP2 text := md5(lower('ZZ Uva') || '|C3|Q1');
  v_snap1 text; v_snap2 text;
  v_txt text;
  v_seq_last bigint; v_seq_called boolean; v_seq_now bigint; v_seq_now_called boolean;
  v_atk record;
BEGIN
  BEGIN  -- sub-bloque revertible (centinela ZZ001)
    CREATE TEMP TABLE zz_fail (msg text) ON COMMIT DROP;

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

    -- ¿se puede asumir el rol service_role desde el rol que ejecuta la migracion?
    BEGIN
      SET LOCAL ROLE service_role;
      RESET ROLE;
      v_svc := true;
    EXCEPTION WHEN OTHERS THEN
      v_svc := false;
      RAISE NOTICE 'D1.5 VERIFY: no se puede asumir service_role (%): se omiten los casos estrictos de service_role', SQLERRM;
    END;

    -- ---------------------------------------------------------------- fixtures
    UPDATE public.tenants SET store_enabled = false WHERE store_enabled;
    INSERT INTO public.tenants (id, name) VALUES (tA, v_stamp || ' A');

    BEGIN
      INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, email_confirmed_at)
      VALUES (uAdm, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v_stamp || '-adm@test.invalid', '', '{}'::jsonb, '{}'::jsonb, now(), now(), now()),
             (uCus, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v_stamp || '-cus@test.invalid', '', '{}'::jsonb, '{}'::jsonb, now(), now(), now());
      INSERT INTO public.user_profiles (id, tenant_id, role, full_name, email, is_active)
      VALUES (uAdm, tA, ARRAY['admin'], 'ZZ Admin', v_stamp || '-adm@test.invalid', true);
      v_ready := true;
    EXCEPTION WHEN OTHERS THEN
      RAISE NOTICE 'D1.5 VERIFY: no se pudieron crear fixtures de usuarios (%): se omite el bloque de comportamiento', SQLERRM;
    END;

    IF v_ready THEN
      DELETE FROM public.customers WHERE auth_user_id IN (uAdm, uCus);
      INSERT INTO public.permission_matrix (tenant_id, role_name, resource, can_view, can_create, can_edit, can_delete, can_export, can_approve, view_scope, edit_scope, delete_scope)
      VALUES (tA, 'admin', 'pedidos', true, true, true, true, true, true, 'all', 'all', 'all')
      ON CONFLICT (tenant_id, role_name, resource) DO UPDATE SET
        can_view = true, can_create = true, can_edit = true, can_delete = true, can_export = true, can_approve = true,
        view_scope = 'all', edit_scope = 'all', delete_scope = 'all';

      INSERT INTO public.customers (tenant_id, auth_user_id, email, business_name, contact_name, phone, address, department, municipality, status)
      VALUES (tA, uCus, v_stamp || '-cus@test.invalid', 'Cliente ZZ', 'Cliente ZZ', '70000001', 'Calle 1', 'San Salvador', 'Soyapango', 'activo');
      INSERT INTO public.customers (tenant_id, business_name, status) VALUES (tA, 'Otro Cliente ZZ', 'activo');
      SELECT id INTO cA FROM public.customers WHERE auth_user_id = uCus;
      SELECT id INTO cX FROM public.customers WHERE tenant_id = tA AND business_name = 'Otro Cliente ZZ';
      UPDATE public.tenants SET store_enabled = true WHERE id = tA;

      INSERT INTO public.products (tenant_id, name, brand, caliber, quality, shipment_number, available_quantity, price, status, entry_date, created_at)
      VALUES (tA, 'ZZ Pera', 'ZZ', 'C2', 'Q1', 'ZZ-L1', 10.00, 5.00, 'active', DATE '2026-01-01', now() - interval '9 days'),
             (tA, 'ZZ Uva',  'ZZ', 'C3', 'Q1', 'ZZ-L2', 10.00, 4.00, 'active', DATE '2026-01-01', now() - interval '8 days');
      SELECT id INTO p1 FROM public.products WHERE tenant_id = tA AND shipment_number = 'ZZ-L1';
      SELECT id INTO p2 FROM public.products WHERE tenant_id = tA AND shipment_number = 'ZZ-L2';

      jAdm := jsonb_build_object('sub', uAdm, 'role', 'authenticated', 'app_metadata', jsonb_build_object('tenant_id', tA, 'roles', jsonb_build_array('admin')))::text;
      jCus := jsonb_build_object('sub', uCus, 'role', 'authenticated')::text;

      SELECT last_value, is_called INTO v_seq_last, v_seq_called FROM public.order_number_seq;

      -- ================================================================ creacion real (cliente de tienda)
      PERFORM pg_temp.zz_ex('E1 el cliente crea un pedido web (el guard permite la creacion por la RPC)',
        pg_temp.zz_try(jCus, 'authenticated',
          format($q$SELECT order_id FROM public.store_create_order('[{"product_key":"%s","quantity":3},{"product_key":"%s","quantity":2}]'::jsonb, 'nota')$q$, kP1, kP2)), 'OK');
      PERFORM pg_temp.zz_ex('E2 segundo pedido del cliente',
        pg_temp.zz_try(jCus, 'authenticated', format($q$SELECT order_id FROM public.store_create_order('[{"product_key":"%s","quantity":1}]'::jsonb, NULL)$q$, kP1)), 'OK');
      PERFORM pg_temp.zz_ex('E3 tercer pedido del cliente',
        pg_temp.zz_try(jCus, 'authenticated', format($q$SELECT order_id FROM public.store_create_order('[{"product_key":"%s","quantity":1}]'::jsonb, NULL)$q$, kP2)), 'OK');
      SELECT id INTO o1 FROM public.orders WHERE customer_id = cA AND origin = 'web' ORDER BY created_at, order_number LIMIT 1 OFFSET 0;
      SELECT id INTO o2 FROM public.orders WHERE customer_id = cA AND origin = 'web' ORDER BY created_at, order_number LIMIT 1 OFFSET 1;
      SELECT id INTO o3 FROM public.orders WHERE customer_id = cA AND origin = 'web' ORDER BY created_at, order_number LIMIT 1 OFFSET 2;
      PERFORM pg_temp.zz_chk('E4 los 3 pedidos web quedaron Pending con sus items y sin descontar stock',
        (SELECT count(*) = 3 AND bool_and(status = 'Pending' AND seller_id IS NULL) FROM public.orders WHERE customer_id = cA AND origin = 'web')
        AND (SELECT count(*) = 4 FROM public.order_items WHERE order_id IN (o1, o2, o3))
        AND (SELECT available_quantity = 10 FROM public.products WHERE id = p1)
        AND (SELECT available_quantity = 10 FROM public.products WHERE id = p2));

      -- pedido interno Pending legacy (para el caso "no se disfraza de web")
      INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, subtotal, total_amount)
      VALUES (tA, v_stamp || '-I', cX, uAdm, 'Pending', 10, 10) RETURNING id INTO oI;
      INSERT INTO public.order_items (order_id, product_id, quantity, unit_price, total_price) VALUES (oI, p1, 2, 5, 10);

      -- ================================================================ ataques sobre el web Pending o1
      v_snap1 := pg_temp.zz_snap(o1);

      CREATE TEMP TABLE zz_atk (ord serial, label text, stmt text) ON COMMIT DROP;
      INSERT INTO zz_atk (label, stmt) VALUES
        ('a1 notas',                 format($q$UPDATE public.orders SET notes = 'hack' WHERE id = %L$q$, o1)),
        ('a2 totales',               format($q$UPDATE public.orders SET subtotal = 1 WHERE id = %L$q$, o1)),
        ('a3 cliente',               format($q$UPDATE public.orders SET customer_id = %L WHERE id = %L$q$, cX, o1)),
        ('a4 cancelar por update',   format($q$UPDATE public.orders SET status = 'Cancelled' WHERE id = %L$q$, o1)),
        ('a5 aprobar por update',    format($q$UPDATE public.orders SET status = 'Approved', seller_id = %L WHERE id = %L$q$, uAdm, o1)),
        ('a6 disfrazar de interno',  format($q$UPDATE public.orders SET origin = 'interno', seller_id = %L WHERE id = %L$q$, uAdm, o1)),
        ('a7 borrar el pedido',      format($q$DELETE FROM public.orders WHERE id = %L$q$, o1)),
        ('a8 agregar item',          format($q$INSERT INTO public.order_items (order_id, product_id, quantity, unit_price, total_price) VALUES (%L, %L, 1, 1, 1)$q$, o1, p2)),
        ('a9 cambiar precio de item', format($q$UPDATE public.order_items SET unit_price = 0.01, total_price = 0.01 WHERE order_id = %L$q$, o1)),
        ('a10 cambiar cantidad',     format($q$UPDATE public.order_items SET quantity = 99 WHERE order_id = %L$q$, o1)),
        ('a11 borrar items',         format($q$DELETE FROM public.order_items WHERE order_id = %L$q$, o1)),
        ('a12 mover item a otro pedido', format($q$UPDATE public.order_items SET order_id = %L WHERE order_id = %L$q$, oI, o1)),
        ('a13 falsificar pedido web', format($q$INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, origin, subtotal, total_amount) VALUES (%L, %L, %L, NULL, 'Pending', 'web', 1, 1)$q$, tA, v_stamp || '-F', cA)),
        ('a14 volver web un interno', format($q$UPDATE public.orders SET origin = 'web', seller_id = NULL WHERE id = %L$q$, oI));

      FOR v_atk IN SELECT * FROM zz_atk ORDER BY ord LOOP
        -- authenticated (admin del tenant): con la RLS real puede ser bloqueado antes (0 filas / 42501) o por el guard (WA005)
        v_txt := pg_temp.zz_try(jAdm, 'authenticated', v_atk.stmt);
        IF split_part(v_txt, '|', 1) NOT IN ('WA005', '42501', 'OK') THEN
          INSERT INTO zz_fail VALUES (format('%s como authenticated: resultado inesperado "%s"', v_atk.label, v_txt));
        END IF;
        IF v_svc THEN
          -- service_role (BYPASSRLS): no hay RLS que lo frene, SOLO el guard => WA005 estricto
          PERFORM pg_temp.zz_ex(v_atk.label || ' como service_role', pg_temp.zz_try(c_svc, 'service_role', v_atk.stmt), 'WA005');
        END IF;
        -- con la marca de ESE pedido fijada por el cliente: sigue bloqueado (current_user es un rol de API)
        PERFORM set_config('teknergy.web_order_op', o1::text, true);
        v_txt := pg_temp.zz_try(jAdm, 'authenticated', v_atk.stmt);
        IF split_part(v_txt, '|', 1) NOT IN ('WA005', '42501', 'OK') THEN
          INSERT INTO zz_fail VALUES (format('%s como authenticated CON la marca: resultado inesperado "%s"', v_atk.label, v_txt));
        END IF;
        IF v_svc THEN
          PERFORM pg_temp.zz_ex(v_atk.label || ' como service_role CON la marca', pg_temp.zz_try(c_svc, 'service_role', v_atk.stmt), 'WA005');
        END IF;
        PERFORM set_config('teknergy.web_order_op', '', true);
      END LOOP;

      v_snap2 := pg_temp.zz_snap(o1);
      PERFORM pg_temp.zz_chk('a15 tras todos los ataques el pedido y sus items quedaron IDENTICOS', v_snap1 = v_snap2);
      PERFORM pg_temp.zz_chk('a16 no se falsifico ningun pedido web ni se toco el interno',
        (SELECT count(*) = 0 FROM public.orders WHERE order_number = v_stamp || '-F')
        AND (SELECT origin = 'interno' AND status = 'Pending' FROM public.orders WHERE id = oI));
      PERFORM pg_temp.zz_chk('a17 el stock no se movio', (SELECT available_quantity = 10 FROM public.products WHERE id = p1)
                                                         AND (SELECT available_quantity = 10 FROM public.products WHERE id = p2));

      -- ================================================================ la marca, probada en contexto de duenio
      BEGIN
        UPDATE public.orders SET notes = 'duenio sin marca' WHERE id = o2;
        INSERT INTO zz_fail VALUES ('M1 el duenio SIN marca pudo editar un web Pending');
      EXCEPTION WHEN SQLSTATE 'WA005' THEN NULL; END;
      PERFORM set_config('teknergy.web_order_op', o3::text, true);   -- marca de OTRO pedido
      BEGIN
        UPDATE public.orders SET notes = 'marca ajena' WHERE id = o2;
        INSERT INTO zz_fail VALUES ('M2 la marca de otro pedido autorizo la edicion');
      EXCEPTION WHEN SQLSTATE 'WA005' THEN NULL; END;
      PERFORM set_config('teknergy.web_order_op', o2::text, true);   -- marca de ESTE pedido: autoriza
      BEGIN
        UPDATE public.orders SET notes = 'con marca' WHERE id = o2;
      EXCEPTION WHEN SQLSTATE 'WA005' THEN
        INSERT INTO zz_fail VALUES ('M3 el duenio CON la marca del pedido no pudo editar (approve/reject quedarian bloqueados)');
      END;
      PERFORM set_config('teknergy.web_order_op', '', true);
      PERFORM pg_temp.zz_chk('M4 la edicion autorizada por marca se aplico', (SELECT notes = 'con marca' FROM public.orders WHERE id = o2));
      -- items en contexto de duenio: la marca debe ser la del PROPIO pedido
      PERFORM set_config('teknergy.web_order_op', o2::text, true);   -- marca de otro pedido (o2) sobre items de o3
      BEGIN
        DELETE FROM public.order_items WHERE order_id = o3;
        INSERT INTO zz_fail VALUES ('M5 la marca de otro pedido autorizo borrar items');
      EXCEPTION WHEN SQLSTATE 'WA005' THEN NULL; END;
      BEGIN
        UPDATE public.order_items SET quantity = quantity WHERE order_id = o3;
        INSERT INTO zz_fail VALUES ('M6 la marca de otro pedido autorizo editar items');
      EXCEPTION WHEN SQLSTATE 'WA005' THEN NULL; END;
      PERFORM set_config('teknergy.web_order_op', o3::text, true);   -- marca de ESTE pedido: autoriza
      BEGIN
        UPDATE public.order_items SET quantity = quantity WHERE order_id = o3;
      EXCEPTION WHEN SQLSTATE 'WA005' THEN
        INSERT INTO zz_fail VALUES ('M7 el duenio CON la marca del pedido no pudo tocar sus items');
      END;
      PERFORM set_config('teknergy.web_order_op', '', true);
      BEGIN
        DELETE FROM public.order_items WHERE order_id = o3;
        INSERT INTO zz_fail VALUES ('M8 el duenio SIN marca pudo borrar items de un web Pending');
      EXCEPTION WHEN SQLSTATE 'WA005' THEN NULL; END;

      -- ================================================================ aprobar / rechazar siguen funcionando
      PERFORM pg_temp.zz_ex('L1 admin aprueba el pedido web Pending (marca + trigger de stock)', pg_temp.zz_try(jAdm, 'authenticated', format(c_appr, o1)), 'OK');
      PERFORM pg_temp.zz_chk('L2 Approved, vendedor = admin, stock descontado UNA vez (Pera 10->7, Uva 10->8)',
        (SELECT status = 'Approved' AND seller_id = uAdm FROM public.orders WHERE id = o1)
        AND (SELECT available_quantity = 7 FROM public.products WHERE id = p1)
        AND (SELECT available_quantity = 8 FROM public.products WHERE id = p2));
      PERFORM pg_temp.zz_chk('L3 la marca quedo limpia tras aprobar', coalesce(current_setting('teknergy.web_order_op', true), '') = '');
      PERFORM pg_temp.zz_ex('L4 doble aprobacion', pg_temp.zz_try(jAdm, 'authenticated', format(c_appr, o1)), 'WA001');
      PERFORM pg_temp.zz_chk('L5 sin segundo descuento', (SELECT available_quantity = 7 FROM public.products WHERE id = p1));
      PERFORM pg_temp.zz_ex('L6 admin rechaza otro pedido con motivo', pg_temp.zz_try(jAdm, 'authenticated', format(c_rej, o2, 'Fuera de zona')), 'OK');
      PERFORM pg_temp.zz_chk('L7 Cancelled con motivo y sin tocar stock',
        (SELECT status = 'Cancelled' AND rejection_reason = 'Fuera de zona' FROM public.orders WHERE id = o2)
        AND (SELECT available_quantity = 7 FROM public.products WHERE id = p1));
      PERFORM pg_temp.zz_chk('L8 el cliente ve su pedido rechazado con el motivo',
        pg_temp.zz_q(jCus, 'authenticated', format($q$SELECT rejection_reason FROM public.store_list_my_orders() WHERE order_number = %L$q$,
                 (SELECT order_number FROM public.orders WHERE id = o2))) = 'Fuera de zona');
      PERFORM pg_temp.zz_chk('L9 el pedido restante sigue Pending e intacto', (SELECT status = 'Pending' FROM public.orders WHERE id = o3));

      -- ================================================================ lo demas NO cambia (como cualquier pedido interno)
      IF v_svc THEN
        PERFORM pg_temp.zz_ex('N1 web aprobado: se puede editar notas (como interno)',
          pg_temp.zz_try(c_svc, 'service_role', format($q$UPDATE public.orders SET notes = 'editado' WHERE id = %L$q$, o1)), 'OK');
        PERFORM pg_temp.zz_chk('N2 la edicion se aplico', (SELECT notes = 'editado' FROM public.orders WHERE id = o1));
        PERFORM pg_temp.zz_ex('N3 web aprobado: cambiar cantidad ajusta el stock (trigger existente)',
          pg_temp.zz_try(c_svc, 'service_role', format($q$UPDATE public.order_items SET quantity = quantity + 1 WHERE order_id = %L AND product_id = %L$q$, o1, p1)), 'OK');
        PERFORM pg_temp.zz_chk('N4 Pera 7->6', (SELECT available_quantity = 6 FROM public.products WHERE id = p1));
        PERFORM pg_temp.zz_ex('N5 web rechazado (Cancelled): se puede editar notas',
          pg_temp.zz_try(c_svc, 'service_role', format($q$UPDATE public.orders SET notes = 'ok' WHERE id = %L$q$, o2)), 'OK');
        PERFORM pg_temp.zz_ex('N6 pedido interno Pending: editar items y estado como siempre',
          pg_temp.zz_try(c_svc, 'service_role', format($q$UPDATE public.order_items SET quantity = 3 WHERE order_id = %L$q$, oI)), 'OK');
        PERFORM pg_temp.zz_ex('N7 pedido interno: insertar item',
          pg_temp.zz_try(c_svc, 'service_role', format($q$INSERT INTO public.order_items (order_id, product_id, quantity, unit_price, total_price) VALUES (%L, %L, 1, 4, 4)$q$, oI, p2)), 'OK');
        PERFORM pg_temp.zz_ex('N8 pedido interno: borrar items',
          pg_temp.zz_try(c_svc, 'service_role', format($q$DELETE FROM public.order_items WHERE order_id = %L$q$, oI)), 'OK');
        PERFORM pg_temp.zz_ex('N9 pedido interno: borrar el pedido',
          pg_temp.zz_try(c_svc, 'service_role', format($q$DELETE FROM public.orders WHERE id = %L$q$, oI)), 'OK');
        PERFORM pg_temp.zz_ex('N10 crear un pedido interno nuevo',
          pg_temp.zz_try(c_svc, 'service_role', format($q$INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, subtotal, total_amount) VALUES (%L, %L, %L, %L, 'Draft', 5, 5)$q$, tA, v_stamp || '-N', cX, uAdm)), 'OK');
      END IF;
      PERFORM pg_temp.zz_chk('N11 pedido interno nuevo persistio', v_svc IS NOT TRUE OR (SELECT count(*) = 1 FROM public.orders WHERE order_number = v_stamp || '-N'));
      -- como authenticated, flujo interno (si la RLS real lo permite; si no, no cambia nada)
      PERFORM pg_temp.zz_ex('N12 authenticated: crear y editar un Draft interno no es bloqueado por el guard',
        CASE WHEN split_part(pg_temp.zz_try(jAdm, 'authenticated',
               format($q$UPDATE public.orders SET notes = 'x' WHERE order_number = %L$q$, v_stamp || '-N')), '|', 1) IN ('OK') THEN 'OK'
             ELSE pg_temp.zz_try(jAdm, 'authenticated', format($q$UPDATE public.orders SET notes = 'x' WHERE order_number = %L$q$, v_stamp || '-N')) END, 'OK');
      PERFORM pg_temp.zz_chk('N13 anon no puede tocar pedidos',
        split_part(pg_temp.zz_try(c_anon, 'anon', format($q$UPDATE public.orders SET notes = 'anon' WHERE id = %L$q$, o3)), '|', 1) IN ('42501', 'OK')
        AND (SELECT coalesce(notes, '') <> 'anon' FROM public.orders WHERE id = o3));

      -- la secuencia de pedidos se restaura SOLO si nadie mas la uso mientras corria la prueba
      SELECT last_value, is_called INTO v_seq_now, v_seq_now_called FROM public.order_number_seq;
      IF v_seq_now = v_seq_last + 3 - (CASE WHEN v_seq_called THEN 0 ELSE 1 END) AND v_seq_now_called THEN
        PERFORM setval('public.order_number_seq', v_seq_last, v_seq_called);
      ELSE
        RAISE NOTICE 'D1.5 VERIFY: la secuencia de pedidos avanzo por otra sesion durante la prueba (% -> %); no se restaura', v_seq_last, v_seq_now;
      END IF;

      SELECT string_agg(msg, E'\n - ') INTO v_fail FROM zz_fail;
    END IF;

    RAISE EXCEPTION 'd15_sentinel' USING ERRCODE = 'ZZ001', DETAIL = coalesce(v_fail, '');
  EXCEPTION WHEN SQLSTATE 'ZZ001' THEN
    GET STACKED DIAGNOSTICS v_fail = PG_EXCEPTION_DETAIL;
  END;

  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('teknergy.web_order_op', '', true);

  IF coalesce(v_fail, '') <> '' THEN
    RAISE EXCEPTION E'D1.5 VERIFY FAIL (comportamiento):\n - %', v_fail;
  END IF;
END
$verify_behavior$;

COMMIT;
