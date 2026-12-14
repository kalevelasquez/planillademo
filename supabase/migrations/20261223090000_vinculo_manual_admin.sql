-- =============================================================================
-- Vinculo MANUAL cliente <-> cuenta de tienda, solo admin y supervisor
-- (change historial-y-repetir-pedidos, slice S4)
--
-- QUE HACE
--   Tres RPC publicas (SECURITY DEFINER, GRANT solo a authenticated; la autorizacion va ADENTRO):
--     admin_preview_customer_link(p_customer_id, p_email)  -> que cuenta hay detras del email y cuantos
--                                                            pedidos quedarian visibles (solo banderas y
--                                                            conteos: jamas datos de auth.users)
--     admin_link_customer_to_store_account(p_customer_id, p_email) -> (result, moved_orders)
--     admin_unlink_customer_store_account(p_customer_id)   -> void
--   El vinculo DELEGA en link_customer_to_auth_user(U, ficha, 'manual', auth.uid()) (S3): no se duplica
--   la logica de merge/auditoria.
--
-- AUTORIZACION (guarda comun fn_link_admin_guard, interna)
--   assert_internal_user() (personal interno ACTIVO del tenant de las claims) + rol admin o supervisor en
--   user_profiles.role (text[]). Cualquier otro caso => 42501. La ficha debe ser del tenant de la sesion:
--   una ficha ajena es indistinguible de una inexistente (CL001).
--
-- CODIGOS (SQLSTATE propios, prefijo CL)
--   CL001 customer_not_found            CL005 account_is_staff
--   CL002 customer_not_eligible         CL006 account_already_linked
--       (invitado WhatsApp / eliminado /  CL007 link_failed (ambiguo o resultado inesperado)
--        el tenant no es el de la tienda) CL008 not_linked
--   CL003 customer_already_linked       CL004 account_not_found_or_unconfirmed
--
-- DESVINCULAR (ida y vuelta exacta, D6 del design)
--   Con evento abierto en customer_account_links: devuelve a la fila auto-creada S los pedidos de
--   moved_order_ids que sigan en la ficha X (con la marca web_order_op por pedido, igual que el vinculo),
--   restaura S (deleted_at NULL, merged_into NULL, auth_user_id = cuenta) DESPUES de liberar X, deja
--   X.auth_user_id / linked_at en NULL y sella unlinked_at / unlinked_by. Los pedidos que la cuenta haya
--   hecho DESPUES del vinculo (ya de X) se quedan en X. Los campos vacios que el vinculo copio de S a X
--   NO se revierten. Sin evento abierto (vinculos antiguos hechos a mano): solo libera X.
--   Consecuencia: la cuenta vuelve a tener su fila de tienda (store_list_my_orders / store_place_order
--   no se quedan sin cliente).
--
-- NO REVINCULAR SOLO: link_customer_to_auth_user (CREATE OR REPLACE, misma firma y garantias de S3) excluye
-- de los candidatos AUTO/BACKFILL a toda ficha que ya tenga un registro desvinculado para esa cuenta. El
-- vinculo manual si puede repetirse. (El trigger solo dispara al confirmar el email; el backfill es el
-- unico camino que podria reintentarlo.)
--
-- AUTOVERIFICACION (cualquier fallo => RAISE EXCEPTION => no se aplica nada)
--   A. catalogo: funciones, DEFINER, search_path, privilegios (authenticated si; anon/PUBLIC no), texto.
--   B. comportamiento con fixtures (centinela ZZ001; si no se pueden crear => NOTICE y se omite):
--      vendedor => 42501 en las 3 RPC; sin sesion => 42501; admin de otro tenant => CL001; CL001..CL008;
--      vinculo + desvinculo ida y vuelta exactos; el backfill no revincula un par desvinculado.
--
-- Rollback: supabase/rollback/20261223090000_vinculo_manual_admin.down.sql
-- Requiere: 20261222090000_vinculo_cliente_cuenta.sql, 20261222100000_backfill_vinculo_cliente_cuenta.sql,
--           assert_internal_user (20261129090000), guard WA005 (20261215100000).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. link_customer_to_auth_user: igual que S3 + exclusion de pares desvinculados a mano (solo auto/backfill)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.link_customer_to_auth_user(
  p_auth_user_id    uuid,
  p_target_customer uuid DEFAULT NULL,
  p_source          text DEFAULT 'auto',
  p_actor           uuid DEFAULT NULL
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_email     text;
  v_confirmed timestamptz;
  v_tenant    uuid;
  v_cands     uuid[];
  v_x         uuid;          -- ficha de staff (destino)
  v_s         uuid;          -- fila auto-creada de la tienda (origen), puede no existir
  v_s_tenant  uuid;
  v_o         uuid;
  v_moved     uuid[] := ARRAY[]::uuid[];
BEGIN
  IF p_auth_user_id IS NULL OR p_source IS NULL OR p_source NOT IN ('auto', 'backfill', 'manual') THEN
    RETURN 'not_eligible';
  END IF;

  -- 1. la cuenta: email CONFIRMADO y que NO sea personal interno
  SELECT lower(btrim(u.email)), u.email_confirmed_at
    INTO v_email, v_confirmed
    FROM auth.users u
   WHERE u.id = p_auth_user_id;
  IF NOT FOUND OR v_email IS NULL OR v_email = '' OR v_confirmed IS NULL THEN
    RETURN 'not_eligible';
  END IF;
  IF EXISTS (SELECT 1 FROM public.user_profiles up WHERE up.id = p_auth_user_id) THEN
    RETURN 'not_eligible';   -- staff: jamas se vincula
  END IF;

  -- 2. tenant de la tienda + lock advisory por (tenant, email): serializa confirmaciones concurrentes
  SELECT t.id INTO v_tenant
    FROM public.tenants t
   WHERE t.store_enabled AND coalesce(t.is_active, true);
  IF v_tenant IS NULL THEN
    RETURN 'not_eligible';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('customer_link:' || v_tenant::text || ':' || v_email));

  -- 3. ya vinculada
  IF EXISTS (SELECT 1 FROM public.customers c
              WHERE c.auth_user_id = p_auth_user_id AND c.linked_at IS NOT NULL AND c.deleted_at IS NULL) THEN
    RETURN 'already_linked';
  END IF;

  -- 4. candidato X
  IF p_target_customer IS NULL THEN
    SELECT coalesce(array_agg(q.id), ARRAY[]::uuid[]) INTO v_cands
      FROM (
        SELECT c.id
          FROM public.customers c
         WHERE c.tenant_id = v_tenant
           AND lower(btrim(c.email)) = v_email
           AND c.auth_user_id IS NULL
           AND c.deleted_at IS NULL
           AND c.source IS DISTINCT FROM 'whatsapp'
           -- S4: un par (ficha, cuenta) que un admin desvinculo a mano NO se revincula solo (auto/backfill)
           AND NOT EXISTS (SELECT 1 FROM public.customer_account_links l
                            WHERE l.customer_id = c.id AND l.auth_user_id = p_auth_user_id AND l.unlinked_at IS NOT NULL)
         ORDER BY c.id
           FOR UPDATE
      ) q;
    IF cardinality(v_cands) = 0 THEN RETURN 'no_candidate'; END IF;
    IF cardinality(v_cands) > 1 THEN RETURN 'ambiguous'; END IF;
    v_x := v_cands[1];
  ELSE
    SELECT c.id INTO v_x
      FROM public.customers c
     WHERE c.id = p_target_customer
       AND c.tenant_id = v_tenant
       AND c.auth_user_id IS NULL
       AND c.deleted_at IS NULL
       AND c.source IS DISTINCT FROM 'whatsapp'
       FOR UPDATE;
    IF v_x IS NULL THEN RETURN 'not_eligible'; END IF;
  END IF;

  -- 5. fila auto-creada S (la que handle_new_user asigno a la cuenta), si existe
  SELECT c.id, c.tenant_id INTO v_s, v_s_tenant
    FROM public.customers c
   WHERE c.auth_user_id = p_auth_user_id
     FOR UPDATE;
  IF v_s IS NOT NULL AND v_s_tenant <> v_tenant THEN
    RETURN 'not_eligible';
  END IF;

  IF v_s IS NOT NULL THEN
    -- 6. mover los pedidos de S a X. El guard WA005 exige la marca = id del pedido, pedido por pedido
    --    (un web Pending solo cambia con marca + contexto DEFINER, que es este).
    FOR v_o IN
      SELECT o.id FROM public.orders o WHERE o.customer_id = v_s ORDER BY o.id FOR UPDATE
    LOOP
      PERFORM set_config('teknergy.web_order_op', v_o::text, true);
      UPDATE public.orders SET customer_id = v_x WHERE id = v_o;
      v_moved := v_moved || v_o;
    END LOOP;
    PERFORM set_config('teknergy.web_order_op', '', true);

    -- 7. completar en X SOLO lo que esta vacio (lo de staff manda)
    UPDATE public.customers x
       SET contact_name = CASE WHEN nullif(btrim(x.contact_name), '') IS NULL THEN s.contact_name ELSE x.contact_name END,
           phone        = CASE WHEN nullif(btrim(x.phone), '')        IS NULL THEN s.phone        ELSE x.phone        END,
           address      = CASE WHEN nullif(btrim(x.address), '')      IS NULL THEN s.address      ELSE x.address      END,
           department   = CASE WHEN nullif(btrim(x.department), '')   IS NULL THEN s.department   ELSE x.department   END,
           municipality = CASE WHEN nullif(btrim(x.municipality), '') IS NULL THEN s.municipality ELSE x.municipality END
      FROM public.customers s
     WHERE x.id = v_x AND s.id = v_s;

    -- 8a. liberar S ANTES de asignar la cuenta a X (uq_customers_auth_user_id es un indice unico total)
    UPDATE public.customers
       SET auth_user_id = NULL,
           deleted_at   = coalesce(deleted_at, now()),
           merged_into  = v_x
     WHERE id = v_s;
  END IF;

  -- 8b. X toma la cuenta
  UPDATE public.customers
     SET auth_user_id = p_auth_user_id,
         linked_at    = now()
   WHERE id = v_x;

  -- 9. auditoria
  INSERT INTO public.customer_account_links
    (tenant_id, customer_id, auth_user_id, source_customer_id, moved_order_ids, source, actor)
  VALUES
    (v_tenant, v_x, p_auth_user_id, v_s, v_moved, p_source, p_actor);

  RETURN 'linked';
END;
$$;

REVOKE ALL ON FUNCTION public.link_customer_to_auth_user(uuid, uuid, text, uuid)
  FROM PUBLIC, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 2. Guarda comun (interna): devuelve el tenant de la sesion o lanza 42501
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_link_admin_guard()
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tenant uuid;
BEGIN
  v_tenant := public.assert_internal_user();   -- sesion + personal interno activo del tenant
  IF NOT EXISTS (
    SELECT 1 FROM public.user_profiles p
     WHERE p.id = auth.uid()
       AND p.tenant_id = v_tenant
       AND coalesce(p.is_active, true)
       AND p.role && ARRAY['admin', 'supervisor']::text[]
  ) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN v_tenant;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_link_admin_guard() FROM PUBLIC, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 3. admin_preview_customer_link
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_preview_customer_link(p_customer_id uuid, p_email text)
RETURNS TABLE (
  account_found          boolean,
  account_confirmed      boolean,
  account_is_staff       boolean,
  account_already_linked boolean,
  orders_to_expose       int,
  store_orders_to_move   int
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tenant  uuid := public.fn_link_admin_guard();
  v_x       record;
  v_email   text := lower(btrim(coalesce(p_email, '')));
  v_n       int;
  v_u       uuid;
  v_conf    timestamptz;
  v_s       record;
  v_orders  int := 0;
  v_store   int := 0;
BEGIN
  SELECT c.id, c.deleted_at, c.source, c.auth_user_id INTO v_x
    FROM public.customers c
   WHERE c.id = p_customer_id AND c.tenant_id = v_tenant;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'customer_not_found' USING ERRCODE = 'CL001';
  END IF;
  IF v_x.deleted_at IS NOT NULL OR v_x.source IS NOT DISTINCT FROM 'whatsapp' THEN
    RAISE EXCEPTION 'customer_not_eligible' USING ERRCODE = 'CL002';
  END IF;
  IF v_x.auth_user_id IS NOT NULL THEN
    RAISE EXCEPTION 'customer_already_linked' USING ERRCODE = 'CL003';
  END IF;

  IF v_email = '' THEN
    RETURN QUERY SELECT false, false, false, false, 0, 0;
    RETURN;
  END IF;

  SELECT count(*) INTO v_n FROM auth.users u WHERE lower(btrim(u.email)) = v_email;
  IF v_n > 1 THEN
    RAISE EXCEPTION 'link_failed' USING ERRCODE = 'CL007';
  END IF;
  IF v_n = 1 THEN
    SELECT u.id, u.email_confirmed_at INTO v_u, v_conf FROM auth.users u WHERE lower(btrim(u.email)) = v_email;
    -- fila de la tienda de esa cuenta (si es de OTRO tenant, la cuenta no existe para este admin)
    SELECT c.id, c.tenant_id, c.linked_at, c.deleted_at INTO v_s FROM public.customers c WHERE c.auth_user_id = v_u;
    IF FOUND AND v_s.tenant_id <> v_tenant THEN
      v_n := 0;
    END IF;
  END IF;
  IF v_n = 0 THEN
    RETURN QUERY SELECT false, false, false, false, 0, 0;
    RETURN;
  END IF;

  SELECT count(*)::int INTO v_orders FROM public.orders o WHERE o.customer_id = p_customer_id;
  IF v_s.id IS NOT NULL AND v_s.linked_at IS NULL THEN
    SELECT count(*)::int INTO v_store FROM public.orders o WHERE o.customer_id = v_s.id;
  END IF;

  RETURN QUERY SELECT
    true,
    (v_conf IS NOT NULL),
    EXISTS (SELECT 1 FROM public.user_profiles up WHERE up.id = v_u),
    EXISTS (SELECT 1 FROM public.customers c WHERE c.auth_user_id = v_u AND c.linked_at IS NOT NULL AND c.deleted_at IS NULL),
    v_orders,
    v_store;
END;
$$;

-- -----------------------------------------------------------------------------
-- 4. admin_link_customer_to_store_account
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_link_customer_to_store_account(p_customer_id uuid, p_email text)
RETURNS TABLE (result text, moved_orders int)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tenant uuid := public.fn_link_admin_guard();
  v_uid    uuid := auth.uid();
  v_x      record;
  v_email  text := lower(btrim(coalesce(p_email, '')));
  v_n      int;
  v_u      uuid;
  v_conf   timestamptz;
  v_s      record;
  v_res    text;
  v_moved  int := 0;
BEGIN
  SELECT c.id, c.deleted_at, c.source, c.auth_user_id INTO v_x
    FROM public.customers c
   WHERE c.id = p_customer_id AND c.tenant_id = v_tenant;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'customer_not_found' USING ERRCODE = 'CL001';
  END IF;
  IF v_x.deleted_at IS NOT NULL OR v_x.source IS NOT DISTINCT FROM 'whatsapp' THEN
    RAISE EXCEPTION 'customer_not_eligible' USING ERRCODE = 'CL002';
  END IF;
  IF v_x.auth_user_id IS NOT NULL THEN
    RAISE EXCEPTION 'customer_already_linked' USING ERRCODE = 'CL003';
  END IF;

  IF v_email = '' THEN
    RAISE EXCEPTION 'account_not_found_or_unconfirmed' USING ERRCODE = 'CL004';
  END IF;
  SELECT count(*) INTO v_n FROM auth.users u WHERE lower(btrim(u.email)) = v_email;
  IF v_n > 1 THEN
    RAISE EXCEPTION 'link_failed' USING ERRCODE = 'CL007';
  END IF;
  IF v_n = 0 THEN
    RAISE EXCEPTION 'account_not_found_or_unconfirmed' USING ERRCODE = 'CL004';
  END IF;
  SELECT u.id, u.email_confirmed_at INTO v_u, v_conf FROM auth.users u WHERE lower(btrim(u.email)) = v_email;
  IF v_conf IS NULL THEN
    RAISE EXCEPTION 'account_not_found_or_unconfirmed' USING ERRCODE = 'CL004';
  END IF;
  IF EXISTS (SELECT 1 FROM public.user_profiles up WHERE up.id = v_u) THEN
    RAISE EXCEPTION 'account_is_staff' USING ERRCODE = 'CL005';
  END IF;
  SELECT c.tenant_id INTO v_s FROM public.customers c WHERE c.auth_user_id = v_u;
  IF FOUND AND v_s.tenant_id <> v_tenant THEN
    RAISE EXCEPTION 'account_not_found_or_unconfirmed' USING ERRCODE = 'CL004';   -- cuenta de otro tenant
  END IF;
  IF EXISTS (SELECT 1 FROM public.customers c WHERE c.auth_user_id = v_u AND c.linked_at IS NOT NULL AND c.deleted_at IS NULL) THEN
    RAISE EXCEPTION 'account_already_linked' USING ERRCODE = 'CL006';
  END IF;

  -- la logica real (lock, merge, auditoria) vive en la funcion interna de S3
  v_res := public.link_customer_to_auth_user(v_u, p_customer_id, 'manual', v_uid);
  IF v_res = 'already_linked' THEN
    RAISE EXCEPTION 'account_already_linked' USING ERRCODE = 'CL006';
  ELSIF v_res = 'not_eligible' THEN
    RAISE EXCEPTION 'customer_not_eligible' USING ERRCODE = 'CL002';
  ELSIF v_res <> 'linked' THEN
    RAISE EXCEPTION 'link_failed' USING ERRCODE = 'CL007';
  END IF;

  SELECT cardinality(l.moved_order_ids) INTO v_moved
    FROM public.customer_account_links l
   WHERE l.customer_id = p_customer_id AND l.auth_user_id = v_u AND l.unlinked_at IS NULL
   ORDER BY l.linked_at DESC
   LIMIT 1;

  RETURN QUERY SELECT 'linked'::text, coalesce(v_moved, 0);
END;
$$;

-- -----------------------------------------------------------------------------
-- 5. admin_unlink_customer_store_account
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_unlink_customer_store_account(p_customer_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tenant uuid := public.fn_link_admin_guard();
  v_uid    uuid := auth.uid();
  v_x      record;
  v_email  text;
  v_l      record;
  v_s      uuid;
  v_o      uuid;
BEGIN
  SELECT c.id, c.tenant_id, c.auth_user_id, c.linked_at INTO v_x
    FROM public.customers c
   WHERE c.id = p_customer_id AND c.tenant_id = v_tenant AND c.deleted_at IS NULL
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'customer_not_found' USING ERRCODE = 'CL001';
  END IF;
  IF v_x.auth_user_id IS NULL OR v_x.linked_at IS NULL THEN
    RAISE EXCEPTION 'not_linked' USING ERRCODE = 'CL008';
  END IF;

  -- misma clave de lock que el vinculo (tenant + email de la cuenta): serializa contra confirmaciones/backfill
  SELECT lower(btrim(u.email)) INTO v_email FROM auth.users u WHERE u.id = v_x.auth_user_id;
  PERFORM pg_advisory_xact_lock(hashtext('customer_link:' || v_x.tenant_id::text || ':' || coalesce(v_email, '')));

  -- ultimo evento abierto de esta ficha y cuenta
  SELECT l.id, l.source_customer_id, l.moved_order_ids INTO v_l
    FROM public.customer_account_links l
   WHERE l.customer_id = p_customer_id AND l.auth_user_id = v_x.auth_user_id AND l.unlinked_at IS NULL
   ORDER BY l.linked_at DESC
   LIMIT 1;

  -- la fila de la tienda solo se restaura si sigue fusionada en X
  IF v_l.id IS NOT NULL AND v_l.source_customer_id IS NOT NULL THEN
    SELECT c.id INTO v_s
      FROM public.customers c
     WHERE c.id = v_l.source_customer_id AND c.merged_into = p_customer_id AND c.auth_user_id IS NULL
       FOR UPDATE;
  END IF;

  IF v_s IS NOT NULL THEN
    -- devolver a S los pedidos que el vinculo movio y que siguen en X (marca web_order_op por pedido)
    FOR v_o IN
      SELECT o.id FROM public.orders o
       WHERE o.customer_id = p_customer_id AND o.id = ANY (v_l.moved_order_ids)
       ORDER BY o.id
         FOR UPDATE
    LOOP
      PERFORM set_config('teknergy.web_order_op', v_o::text, true);
      UPDATE public.orders SET customer_id = v_s WHERE id = v_o;
    END LOOP;
    PERFORM set_config('teknergy.web_order_op', '', true);
  END IF;

  -- liberar X ANTES de reasignar la cuenta a S (uq_customers_auth_user_id es un indice unico total)
  UPDATE public.customers
     SET auth_user_id = NULL, linked_at = NULL
   WHERE id = p_customer_id;

  IF v_s IS NOT NULL THEN
    UPDATE public.customers
       SET auth_user_id = v_x.auth_user_id, deleted_at = NULL, merged_into = NULL
     WHERE id = v_s;
  END IF;

  UPDATE public.customer_account_links
     SET unlinked_at = now(), unlinked_by = v_uid
   WHERE customer_id = p_customer_id AND auth_user_id = v_x.auth_user_id AND unlinked_at IS NULL;
END;
$$;

-- -----------------------------------------------------------------------------
-- 6. Privilegios: solo authenticated ejecuta las 3 RPC (la guarda va adentro); nadie la guarda comun
-- -----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.admin_preview_customer_link(uuid, text) FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.admin_link_customer_to_store_account(uuid, text) FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.admin_unlink_customer_store_account(uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.admin_preview_customer_link(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_link_customer_to_store_account(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_unlink_customer_store_account(uuid) TO authenticated;

-- >>> AUTOVERIFICACION

-- -----------------------------------------------------------------------------
-- AUTOVERIFICACION A: catalogo
-- -----------------------------------------------------------------------------
DO $verify_catalog$
DECLARE
  v_oid  oid;
  v_src  text;
  v_n    int;
  v_name text;
BEGIN
  FOREACH v_name IN ARRAY ARRAY[
    'admin_preview_customer_link(uuid,text)',
    'admin_link_customer_to_store_account(uuid,text)',
    'admin_unlink_customer_store_account(uuid)'
  ] LOOP
    v_oid := to_regprocedure('public.' || v_name);
    IF v_oid IS NULL THEN
      RAISE EXCEPTION 'S4 VERIFY FAIL: falta %', v_name;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_proc p
                    WHERE p.oid = v_oid AND p.prosecdef AND p.proconfig IS NOT NULL
                      AND EXISTS (SELECT 1 FROM unnest(p.proconfig) c WHERE c ILIKE 'search_path=%public%pg_temp%')) THEN
      RAISE EXCEPTION 'S4 VERIFY FAIL: % debe ser SECURITY DEFINER con search_path fijo', v_name;
    END IF;
    IF NOT has_function_privilege('authenticated', v_oid, 'EXECUTE')
       OR has_function_privilege('anon', v_oid, 'EXECUTE')
       OR has_function_privilege('service_role', v_oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'S4 VERIFY FAIL: % solo debe ser ejecutable por authenticated', v_name;
    END IF;
    SELECT count(*) INTO v_n
      FROM pg_proc p, LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
     WHERE p.oid = v_oid AND a.grantee = 0;
    IF v_n <> 0 THEN
      RAISE EXCEPTION 'S4 VERIFY FAIL: % sigue ejecutable por PUBLIC', v_name;
    END IF;
    SELECT p.prosrc INTO v_src FROM pg_proc p WHERE p.oid = v_oid;
    IF v_src !~* 'fn_link_admin_guard\(\)' THEN
      RAISE EXCEPTION 'S4 VERIFY FAIL: % no usa la guarda fn_link_admin_guard()', v_name;
    END IF;
  END LOOP;

  -- guarda comun: assert_internal_user + admin/supervisor, 42501, sin acceso para la API
  v_oid := to_regprocedure('public.fn_link_admin_guard()');
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'S4 VERIFY FAIL: falta fn_link_admin_guard()';
  END IF;
  SELECT p.prosrc INTO v_src FROM pg_proc p WHERE p.oid = v_oid;
  IF v_src !~* 'assert_internal_user\(\)' OR v_src !~* '''admin''' OR v_src !~* '''supervisor''' OR v_src !~* '42501' THEN
    RAISE EXCEPTION 'S4 VERIFY FAIL: fn_link_admin_guard debe exigir assert_internal_user() + admin/supervisor y lanzar 42501';
  END IF;
  IF has_function_privilege('anon', v_oid, 'EXECUTE') OR has_function_privilege('authenticated', v_oid, 'EXECUTE')
     OR has_function_privilege('service_role', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'S4 VERIFY FAIL: fn_link_admin_guard no debe ser ejecutable por la API';
  END IF;

  -- el vinculo delega en la funcion interna de S3 con source manual y actor auth.uid()
  SELECT p.prosrc INTO v_src FROM pg_proc p WHERE p.oid = to_regprocedure('public.admin_link_customer_to_store_account(uuid,text)');
  IF v_src !~* 'link_customer_to_auth_user' OR v_src !~* '''manual''' OR v_src !~* 'auth\.uid\(\)' THEN
    RAISE EXCEPTION 'S4 VERIFY FAIL: admin_link_customer_to_store_account debe delegar en link_customer_to_auth_user con source manual y actor auth.uid()';
  END IF;
  SELECT p.prosrc INTO v_src FROM pg_proc p WHERE p.oid = to_regprocedure('public.admin_unlink_customer_store_account(uuid)');
  IF v_src !~* 'web_order_op' OR v_src !~* 'unlinked_at' OR v_src !~* 'unlinked_by' OR v_src !~* 'pg_advisory_xact_lock' THEN
    RAISE EXCEPTION 'S4 VERIFY FAIL: admin_unlink_customer_store_account debe usar la marca web_order_op, el lock advisory y sellar unlinked_at/unlinked_by';
  END IF;

  -- link_customer_to_auth_user: garantias de S3 intactas + exclusion de desvinculados
  v_oid := to_regprocedure('public.link_customer_to_auth_user(uuid,uuid,text,uuid)');
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'S4 VERIFY FAIL: falta link_customer_to_auth_user(uuid,uuid,text,uuid)';
  END IF;
  IF has_function_privilege('anon', v_oid, 'EXECUTE') OR has_function_privilege('authenticated', v_oid, 'EXECUTE')
     OR has_function_privilege('service_role', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'S4 VERIFY FAIL: link_customer_to_auth_user no debe ser ejecutable por la API';
  END IF;
  SELECT p.prosrc INTO v_src FROM pg_proc p WHERE p.oid = v_oid;
  IF v_src !~* 'teknergy\.web_order_op' OR v_src !~* 'pg_advisory_xact_lock' OR v_src !~* 'user_profiles'
     OR v_src !~* 'email_confirmed_at' OR v_src !~* 'whatsapp' OR v_src !~* 'lower\(btrim\(' OR v_src !~* 'unlinked_at' THEN
    RAISE EXCEPTION 'S4 VERIFY FAIL: link_customer_to_auth_user perdio garantias de S3 o no excluye pares desvinculados';
  END IF;
END
$verify_catalog$;

-- -----------------------------------------------------------------------------
-- AUTOVERIFICACION B: comportamiento con fixtures (centinela ZZ001)
-- -----------------------------------------------------------------------------
DO $verify_behavior$
DECLARE
  v_stamp text := 'zzs4-' || substr(gen_random_uuid()::text, 1, 8);
  v_ready boolean := false;
  v_fail  text := '';
  v_n     int;
  v_st    text;
  r       record;
  tA uuid := gen_random_uuid();   -- tenant de la tienda (sintetico)
  tB uuid := gen_random_uuid();   -- otro tenant
  uAdm uuid := gen_random_uuid(); uSup uuid := gen_random_uuid(); uVen uuid := gen_random_uuid(); uAdB uuid := gen_random_uuid();
  uA uuid := gen_random_uuid();   -- cuenta de tienda confirmada, con fila S y un web Pending
  uB uuid := gen_random_uuid();   -- cuenta sin confirmar
  cX uuid; cS uuid; cX2 uuid; cW uuid; cB uuid;
  oX uuid; oW uuid;
  eA text := v_stamp || '-a@zz.invalid';
  eB text := v_stamp || '-b@zz.invalid';
  jAdm text; jSup text; jVen text; jAdB text;
  v_s_before record;
  v_bf jsonb;
  v_res text;
  v_orders jsonb;
BEGIN
  BEGIN  -- sub-bloque revertible (centinela ZZ001)
    BEGIN
      UPDATE public.tenants SET store_enabled = false WHERE store_enabled;   -- handle_new_user no crea customers del personal
      INSERT INTO public.tenants (id, name) VALUES (tA, v_stamp || ' A'), (tB, v_stamp || ' B');

      INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, email_confirmed_at)
      SELECT x.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v_stamp || '-' || x.tag || '@zz.invalid',
             '', '{}'::jsonb, '{}'::jsonb, now(), now(), now()
        FROM (VALUES (uAdm, 'adm'), (uSup, 'sup'), (uVen, 'ven'), (uAdB, 'adb')) AS x(id, tag);
      INSERT INTO public.user_profiles (id, tenant_id, role, full_name, email, is_active)
      VALUES (uAdm, tA, ARRAY['admin'],      'ZZ Admin', v_stamp || '-adm@zz.invalid', true),
             (uSup, tA, ARRAY['supervisor'], 'ZZ Super', v_stamp || '-sup@zz.invalid', true),
             (uVen, tA, ARRAY['vendedor'],   'ZZ Vend',  v_stamp || '-ven@zz.invalid', true),
             (uAdB, tB, ARRAY['admin'],      'ZZ AdminB', v_stamp || '-adb@zz.invalid', true);

      UPDATE public.tenants SET store_enabled = true WHERE id = tA;

      -- cuentas de tienda: handle_new_user crea la fila S de cada una
      INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, email_confirmed_at)
      VALUES (uA, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', eA, '', '{}'::jsonb,
              jsonb_build_object('full_name', 'Ana Web'), now(), now(), NULL),
             (uB, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', eB, '', '{}'::jsonb, '{}'::jsonb, now(), now(), NULL);
      SELECT id INTO cS FROM public.customers WHERE auth_user_id = uA;
      IF cS IS NULL THEN
        RAISE EXCEPTION 'handle_new_user no creo la fila de la tienda para la cuenta de prueba';
      END IF;

      -- ficha de staff X (SIN email: el auto-vinculo no la toca), con un pedido interno; S tiene un web Pending
      INSERT INTO public.customers (tenant_id, business_name, contact_name, status)
      VALUES (tA, 'Ana Staff', 'Ana Staff', 'activo') RETURNING id INTO cX;
      INSERT INTO public.customers (tenant_id, business_name, contact_name, status)
      VALUES (tA, 'Segunda Ficha', 'Segunda', 'activo') RETURNING id INTO cX2;
      INSERT INTO public.customers (tenant_id, business_name, contact_name, phone, status, source)
      VALUES (tA, 'Invitado WA', 'Invitado', '50377770002', 'activo', 'whatsapp') RETURNING id INTO cW;
      INSERT INTO public.customers (tenant_id, business_name, contact_name, status)
      VALUES (tB, 'Ficha Otro Tenant', 'Otro', 'activo') RETURNING id INTO cB;
      INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, origin, subtotal, total_amount, created_at)
      VALUES (tA, v_stamp || '-X', cX, NULL, 'Approved', 'interno', 10, 10, now() - interval '5 days') RETURNING id INTO oX;
      INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, origin, subtotal, total_amount, created_at)
      VALUES (tA, v_stamp || '-W', cS, NULL, 'Pending', 'web', 20, 20, now() - interval '1 day') RETURNING id INTO oW;

      -- la cuenta A confirma: no hay ficha con su email => no se vincula sola
      UPDATE auth.users SET email_confirmed_at = now() WHERE id = uA;

      jAdm := jsonb_build_object('sub', uAdm, 'role', 'authenticated', 'app_metadata', jsonb_build_object('tenant_id', tA, 'role', 'admin'))::text;
      jSup := jsonb_build_object('sub', uSup, 'role', 'authenticated', 'app_metadata', jsonb_build_object('tenant_id', tA, 'role', 'supervisor'))::text;
      jVen := jsonb_build_object('sub', uVen, 'role', 'authenticated', 'app_metadata', jsonb_build_object('tenant_id', tA, 'role', 'vendedor'))::text;
      jAdB := jsonb_build_object('sub', uAdB, 'role', 'authenticated', 'app_metadata', jsonb_build_object('tenant_id', tB, 'role', 'admin'))::text;

      -- ayudante: ejecuta una sentencia con unas claims y devuelve el SQLSTATE ('00000' si no lanzo)
      CREATE FUNCTION public.zz_s4_try(p_claims text, p_sql text) RETURNS text LANGUAGE plpgsql AS $zz$
      DECLARE v text := '00000';
      BEGIN
        PERFORM set_config('request.jwt.claims', p_claims, true);
        BEGIN
          EXECUTE p_sql;
        EXCEPTION WHEN OTHERS THEN
          v := SQLSTATE;
        END;
        RETURN v;
      END;
      $zz$;
      GRANT EXECUTE ON FUNCTION public.zz_s4_try(text, text) TO PUBLIC;   -- roles authenticated/anon la invocan en la prueba

      v_ready := true;
    EXCEPTION WHEN OTHERS THEN
      RAISE NOTICE 'S4 VERIFY: no se pudieron crear los fixtures (%): se omite el bloque de comportamiento', SQLERRM;
    END;

    IF v_ready THEN
      -- ------------------------------------------------------------------ autorizacion
      FOR r IN SELECT * FROM (VALUES
        ('preview', format('SELECT * FROM public.admin_preview_customer_link(%L, %L)', cX, eA)),
        ('link',    format('SELECT * FROM public.admin_link_customer_to_store_account(%L, %L)', cX, eA)),
        ('unlink',  format('SELECT public.admin_unlink_customer_store_account(%L)', cX))
      ) AS t(name, q) LOOP
        v_st := public.zz_s4_try(jVen, r.q);
        IF v_st <> '42501' THEN
          v_fail := v_fail || format(E'\n - AU1 vendedor en %s: SQLSTATE %s (esp 42501)', r.name, v_st);
        END IF;
        v_st := public.zz_s4_try('{"role":"anon"}', r.q);
        IF v_st <> '42501' THEN
          v_fail := v_fail || format(E'\n - AU2 sin sesion en %s: SQLSTATE %s (esp 42501)', r.name, v_st);
        END IF;
        v_st := public.zz_s4_try(jAdB, r.q);
        IF v_st <> 'CL001' THEN
          v_fail := v_fail || format(E'\n - AU3 admin de OTRO tenant en %s: SQLSTATE %s (esp CL001)', r.name, v_st);
        END IF;
      END LOOP;
      IF (SELECT auth_user_id FROM public.customers WHERE id = cX) IS NOT NULL THEN
        v_fail := v_fail || E'\n - AU4 un intento no autorizado modifico la ficha';
      END IF;
      -- el privilegio es real: authenticated puede EJECUTAR (la guarda decide) y anon no
      PERFORM set_config('request.jwt.claims', jVen, true);
      EXECUTE 'SET LOCAL ROLE authenticated';
      v_st := public.zz_s4_try(jVen, format('SELECT public.admin_unlink_customer_store_account(%L)', cX));
      EXECUTE 'RESET ROLE';
      EXECUTE 'SET LOCAL ROLE anon';
      v_st := coalesce(v_st, '') || '/' || public.zz_s4_try('{"role":"anon"}', format('SELECT public.admin_unlink_customer_store_account(%L)', cX));
      EXECUTE 'RESET ROLE';
      IF v_st <> '42501/42501' THEN
        v_fail := v_fail || format(E'\n - AU5 privilegios de rol: %s (esp 42501/42501)', v_st);
      END IF;

      -- ------------------------------------------------------------------ errores CL00x
      v_st := public.zz_s4_try(jAdm, format('SELECT * FROM public.admin_link_customer_to_store_account(%L, %L)', gen_random_uuid(), eA));
      IF v_st <> 'CL001' THEN v_fail := v_fail || format(E'\n - E1 cliente inexistente: %s (esp CL001)', v_st); END IF;
      v_st := public.zz_s4_try(jAdm, format('SELECT * FROM public.admin_link_customer_to_store_account(%L, %L)', cB, eA));
      IF v_st <> 'CL001' THEN v_fail := v_fail || format(E'\n - E2 cliente de otro tenant: %s (esp CL001)', v_st); END IF;
      v_st := public.zz_s4_try(jAdm, format('SELECT * FROM public.admin_link_customer_to_store_account(%L, %L)', cW, eA));
      IF v_st <> 'CL002' THEN v_fail := v_fail || format(E'\n - E3 invitado WhatsApp: %s (esp CL002)', v_st); END IF;
      v_st := public.zz_s4_try(jAdm, format('SELECT * FROM public.admin_link_customer_to_store_account(%L, %L)', cX, eB));
      IF v_st <> 'CL004' THEN v_fail := v_fail || format(E'\n - E4 cuenta sin confirmar: %s (esp CL004)', v_st); END IF;
      v_st := public.zz_s4_try(jAdm, format('SELECT * FROM public.admin_link_customer_to_store_account(%L, %L)', cX, v_stamp || '-nadie@zz.invalid'));
      IF v_st <> 'CL004' THEN v_fail := v_fail || format(E'\n - E5 cuenta inexistente: %s (esp CL004)', v_st); END IF;
      v_st := public.zz_s4_try(jAdm, format('SELECT * FROM public.admin_link_customer_to_store_account(%L, %L)', cX, v_stamp || '-sup@zz.invalid'));
      IF v_st <> 'CL005' THEN v_fail := v_fail || format(E'\n - E6 cuenta de staff: %s (esp CL005)', v_st); END IF;
      v_st := public.zz_s4_try(jAdm, format('SELECT public.admin_unlink_customer_store_account(%L)', cX2));
      IF v_st <> 'CL008' THEN v_fail := v_fail || format(E'\n - E7 desvincular sin vinculo: %s (esp CL008)', v_st); END IF;
      IF EXISTS (SELECT 1 FROM public.customers WHERE id IN (cX, cX2, cW, cB) AND auth_user_id IS NOT NULL) THEN
        v_fail := v_fail || E'\n - E8 un error CL dejo una ficha vinculada';
      END IF;

      -- ------------------------------------------------------------------ vista previa
      PERFORM set_config('request.jwt.claims', jAdm, true);
      SELECT * INTO r FROM public.admin_preview_customer_link(cX, '  ' || upper(eA) || ' ');
      IF NOT (r.account_found AND r.account_confirmed AND NOT r.account_is_staff AND NOT r.account_already_linked
              AND r.orders_to_expose = 1 AND r.store_orders_to_move = 1) THEN
        v_fail := v_fail || format(E'\n - PV1 vista previa de cuenta valida: %s', to_jsonb(r));
      END IF;
      SELECT * INTO r FROM public.admin_preview_customer_link(cX, eB);
      IF NOT (r.account_found AND NOT r.account_confirmed) THEN
        v_fail := v_fail || format(E'\n - PV2 vista previa de cuenta sin confirmar: %s', to_jsonb(r));
      END IF;
      SELECT * INTO r FROM public.admin_preview_customer_link(cX, v_stamp || '-nadie@zz.invalid');
      IF r.account_found THEN
        v_fail := v_fail || E'\n - PV3 vista previa de cuenta inexistente: account_found debia ser false';
      END IF;
      SELECT * INTO r FROM public.admin_preview_customer_link(cX, v_stamp || '-sup@zz.invalid');
      IF NOT (r.account_found AND r.account_is_staff) THEN
        v_fail := v_fail || format(E'\n - PV4 vista previa de cuenta de staff: %s', to_jsonb(r));
      END IF;

      -- ------------------------------------------------------------------ vinculo manual (admin)
      SELECT deleted_at, merged_into, linked_at, auth_user_id INTO v_s_before FROM public.customers WHERE id = cS;
      PERFORM set_config('request.jwt.claims', jAdm, true);
      SELECT * INTO r FROM public.admin_link_customer_to_store_account(cX, eA);
      IF r.result IS DISTINCT FROM 'linked' OR r.moved_orders IS DISTINCT FROM 1 THEN
        v_fail := v_fail || format(E'\n - L1 resultado %s / movidos %s (esp linked / 1)', r.result, r.moved_orders);
      END IF;
      IF (SELECT auth_user_id FROM public.customers WHERE id = cX) IS DISTINCT FROM uA
         OR (SELECT linked_at FROM public.customers WHERE id = cX) IS NULL THEN
        v_fail := v_fail || E'\n - L2 la ficha no quedo vinculada a la cuenta';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.customers WHERE id = cS AND auth_user_id IS NULL AND deleted_at IS NOT NULL AND merged_into = cX) THEN
        v_fail := v_fail || E'\n - L3 la fila de la tienda debia quedar soft-deleted, sin cuenta y con merged_into = ficha';
      END IF;
      IF (SELECT customer_id FROM public.orders WHERE id = oW) IS DISTINCT FROM cX
         OR (SELECT customer_id FROM public.orders WHERE id = oX) IS DISTINCT FROM cX THEN
        v_fail := v_fail || E'\n - L4 los pedidos no pertenecen a la ficha';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.customer_account_links
                      WHERE customer_id = cX AND auth_user_id = uA AND source = 'manual' AND actor = uAdm
                        AND source_customer_id = cS AND moved_order_ids = ARRAY[oW] AND unlinked_at IS NULL) THEN
        v_fail := v_fail || E'\n - L5 auditoria: falta el evento manual con actor = admin y moved_order_ids = [pedido web]';
      END IF;
      v_st := public.zz_s4_try(jAdm, format('SELECT * FROM public.admin_link_customer_to_store_account(%L, %L)', cX, eA));
      IF v_st <> 'CL003' THEN v_fail := v_fail || format(E'\n - L6 vincular una ficha ya vinculada: %s (esp CL003)', v_st); END IF;
      v_st := public.zz_s4_try(jAdm, format('SELECT * FROM public.admin_link_customer_to_store_account(%L, %L)', cX2, eA));
      IF v_st <> 'CL006' THEN v_fail := v_fail || format(E'\n - L7 cuenta ya vinculada a otra ficha: %s (esp CL006)', v_st); END IF;
      -- la cuenta ve ambos pedidos
      PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', uA, 'role', 'authenticated')::text, true);
      EXECUTE 'SET LOCAL ROLE authenticated';
      SELECT coalesce(jsonb_agg(to_jsonb(o)), '[]'::jsonb) INTO v_orders FROM public.store_list_my_orders() o;
      EXECUTE 'RESET ROLE';
      IF jsonb_array_length(v_orders) <> 2 THEN
        v_fail := v_fail || format(E'\n - L8 tras vincular, Mis pedidos devuelve %s (esp 2)', jsonb_array_length(v_orders));
      END IF;

      -- ------------------------------------------------------------------ desvinculo (supervisor): ida y vuelta exacta
      PERFORM set_config('request.jwt.claims', jSup, true);
      PERFORM public.admin_unlink_customer_store_account(cX);
      IF (SELECT auth_user_id FROM public.customers WHERE id = cX) IS NOT NULL
         OR (SELECT linked_at FROM public.customers WHERE id = cX) IS NOT NULL THEN
        v_fail := v_fail || E'\n - U1 la ficha debia quedar con auth_user_id y linked_at NULL';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.customers c WHERE c.id = cS AND c.auth_user_id = uA AND c.deleted_at IS NULL AND c.merged_into IS NULL
                        AND c.linked_at IS NOT DISTINCT FROM v_s_before.linked_at) THEN
        v_fail := v_fail || E'\n - U2 la fila de la tienda no se restauro exacta (auth_user_id / deleted_at / merged_into / linked_at)';
      END IF;
      IF (SELECT customer_id FROM public.orders WHERE id = oW) IS DISTINCT FROM cS
         OR (SELECT customer_id FROM public.orders WHERE id = oX) IS DISTINCT FROM cX THEN
        v_fail := v_fail || E'\n - U3 los pedidos debian volver a su dueno original (web -> fila de la tienda, interno -> ficha)';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.orders WHERE id = oW AND status = 'Pending' AND origin = 'web' AND total_amount = 20) THEN
        v_fail := v_fail || E'\n - U4 el web Pending solo debia cambiar de cliente';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.customer_account_links WHERE customer_id = cX AND auth_user_id = uA AND unlinked_at IS NOT NULL AND unlinked_by = uSup) THEN
        v_fail := v_fail || E'\n - U5 auditoria: el evento debia quedar con unlinked_at y unlinked_by = supervisor';
      END IF;
      IF nullif(current_setting('teknergy.web_order_op', true), '') IS NOT NULL THEN
        v_fail := v_fail || E'\n - U6 la marca web_order_op quedo fijada';
      END IF;
      PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', uA, 'role', 'authenticated')::text, true);
      EXECUTE 'SET LOCAL ROLE authenticated';
      SELECT coalesce(jsonb_agg(to_jsonb(o)), '[]'::jsonb) INTO v_orders FROM public.store_list_my_orders() o;
      EXECUTE 'RESET ROLE';
      IF jsonb_array_length(v_orders) <> 1 OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_orders) e WHERE e ->> 'order_number' = v_stamp || '-X') THEN
        v_fail := v_fail || format(E'\n - U7 tras desvincular, Mis pedidos devuelve %s (esp 1: solo el propio)', jsonb_array_length(v_orders));
      END IF;
      v_st := public.zz_s4_try(jSup, format('SELECT public.admin_unlink_customer_store_account(%L)', cX));
      IF v_st <> 'CL008' THEN v_fail := v_fail || format(E'\n - U8 desvincular dos veces: %s (esp CL008)', v_st); END IF;

      -- ------------------------------------------------------------------ no revincular solo (backfill / auto)
      UPDATE public.customers SET email = eA WHERE id = cX;   -- ahora SI coincide el email
      v_bf := public.fn_backfill_link_customers(ARRAY[uA]);
      IF (v_bf ->> 'linked')::int <> 0 OR (SELECT auth_user_id FROM public.customers WHERE id = cX) IS NOT NULL THEN
        v_fail := v_fail || format(E'\n - R1 el backfill revinculo un par desvinculado a mano: %s', v_bf);
      END IF;
      v_res := public.link_customer_to_auth_user(uA);
      IF v_res <> 'no_candidate' THEN
        v_fail := v_fail || format(E'\n - R2 auto sobre par desvinculado: %s (esp no_candidate)', v_res);
      END IF;

      -- ------------------------------------------------------------------ el vinculo manual SI puede repetirse
      PERFORM set_config('request.jwt.claims', jAdm, true);
      SELECT * INTO r FROM public.admin_link_customer_to_store_account(cX, eA);
      IF r.result IS DISTINCT FROM 'linked' OR r.moved_orders IS DISTINCT FROM 1
         OR (SELECT auth_user_id FROM public.customers WHERE id = cX) IS DISTINCT FROM uA THEN
        v_fail := v_fail || format(E'\n - R3 revincular a mano: %s / %s (esp linked / 1)', r.result, r.moved_orders);
      END IF;
      SELECT count(*) INTO v_n FROM public.customer_account_links WHERE customer_id = cX AND auth_user_id = uA;
      IF v_n <> 2 THEN
        v_fail := v_fail || format(E'\n - R4 la auditoria tiene %s eventos (esp 2: vinculo y revinculo)', v_n);
      END IF;
    END IF;

    PERFORM set_config('request.jwt.claims', '', true);
    RAISE EXCEPTION 's4_sentinel' USING ERRCODE = 'ZZ001';
  EXCEPTION WHEN SQLSTATE 'ZZ001' THEN
    NULL;  -- esperado: fixtures, GUCs, tenants y funcion de prueba deshechos
  END;

  IF v_fail <> '' THEN
    RAISE EXCEPTION E'S4 VERIFY FAIL (comportamiento):%', v_fail;
  END IF;
END
$verify_behavior$;
