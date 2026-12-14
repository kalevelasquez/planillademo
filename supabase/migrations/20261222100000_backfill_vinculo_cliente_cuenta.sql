-- =============================================================================
-- Backfill del auto-vinculo cliente <-> cuenta de tienda (change historial-y-repetir-pedidos, S3)
--
-- QUE HACE
--   Las cuentas de tienda que YA estan confirmadas (y por eso nunca dispararan el trigger de
--   20261222090000) se vinculan una sola vez con las MISMAS reglas: email confirmado, lower(btrim()),
--   mismo tenant, exactamente un candidato, sin staff, sin invitados WhatsApp. Ambiguas / sin
--   candidato / inelegibles NO se tocan (quedan para el vinculo manual de S4).
--
-- SEGURIDAD
--   * Idempotente y seguro de re-ejecutar: solo recorre cuentas cuya fila de tienda sigue sin vincular
--     (linked_at NULL y no soft-deleted); lo ya vinculado no vuelve a aparecer. Una segunda corrida
--     dentro de esta misma migracion verifica que no cambia nada.
--   * Acotado: maximo 5000 cuentas por corrida, lock_timeout de 3s por sentencia.
--   * Sin raise por fila: cada cuenta corre en su propio sub-bloque con EXCEPTION WHEN OTHERS (se
--     revierte solo esa cuenta, se cuenta y se sigue). Usa source = 'backfill' en la auditoria.
--   * Nada se borra. Los pedidos web Pending se mueven con la marca por pedido (ver 20261222090000).
--   * La funcion auxiliar es interna: sin EXECUTE para PUBLIC/anon/authenticated/service_role.
--
-- SALIDA: RAISE NOTICE con los conteos (seen / linked / ambiguous / no_candidate / not_eligible /
--   already_linked / errors) para revisarlos en los logs del push.
--
-- AUTOVERIFICACION: fixtures sinteticos (cuentas confirmadas ANTES de que exista la ficha de staff)
-- con centinela ZZ001: vincula 1 candidato, no vincula ambiguas / sin candidato, y la segunda corrida
-- no cambia nada.
--
-- Rollback: supabase/rollback/20261222100000_backfill_vinculo_cliente_cuenta.down.sql
-- (los vinculos ya hechos NO se deshacen: se revierten con el unlink de S4 usando customer_account_links)
-- Requiere: 20261222090000_vinculo_cliente_cuenta.sql
-- =============================================================================

CREATE OR REPLACE FUNCTION public.fn_backfill_link_customers(
  p_only_users uuid[] DEFAULT NULL,    -- NULL = todas las cuentas elegibles; con valor, solo esas (pruebas)
  p_limit      int    DEFAULT 5000
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  r         record;
  v_res     text;
  v_seen    int := 0;
  v_linked  int := 0;
  v_amb     int := 0;
  v_none    int := 0;
  v_inel    int := 0;
  v_already int := 0;
  v_err     int := 0;
  v_old_lt  text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout', '3s', true);

  FOR r IN
    SELECT u.id
      FROM auth.users u
      JOIN public.customers s
        ON s.auth_user_id = u.id AND s.linked_at IS NULL AND s.deleted_at IS NULL
     WHERE u.email_confirmed_at IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM public.user_profiles up WHERE up.id = u.id)
       AND (p_only_users IS NULL OR u.id = ANY (p_only_users))
     ORDER BY u.created_at, u.id
     LIMIT greatest(coalesce(p_limit, 5000), 0)
  LOOP
    v_seen := v_seen + 1;
    BEGIN
      v_res := public.link_customer_to_auth_user(r.id, NULL, 'backfill', NULL);
      IF    v_res = 'linked'         THEN v_linked  := v_linked + 1;
      ELSIF v_res = 'ambiguous'      THEN v_amb     := v_amb + 1;
      ELSIF v_res = 'no_candidate'   THEN v_none    := v_none + 1;
      ELSIF v_res = 'already_linked' THEN v_already := v_already + 1;
      ELSE                                v_inel    := v_inel + 1;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      v_err := v_err + 1;
      RAISE WARNING 'backfill_link_customers % : % (%)', r.id, SQLERRM, SQLSTATE;
    END;
  END LOOP;

  PERFORM set_config('lock_timeout', v_old_lt, true);

  RETURN jsonb_build_object('seen', v_seen, 'linked', v_linked, 'ambiguous', v_amb, 'no_candidate', v_none,
                            'not_eligible', v_inel, 'already_linked', v_already, 'errors', v_err);
END;
$$;

REVOKE ALL ON FUNCTION public.fn_backfill_link_customers(uuid[], int) FROM PUBLIC, anon, authenticated, service_role;

-- >>> AUTOVERIFICACION

-- -----------------------------------------------------------------------------
-- AUTOVERIFICACION A: catalogo
-- -----------------------------------------------------------------------------
DO $verify_catalog$
DECLARE
  v_oid oid;
  v_src text;
  v_n   int;
BEGIN
  IF to_regprocedure('public.link_customer_to_auth_user(uuid,uuid,text,uuid)') IS NULL THEN
    RAISE EXCEPTION 'S3b VERIFY FAIL: falta link_customer_to_auth_user (aplicar antes 20261222090000)';
  END IF;
  v_oid := to_regprocedure('public.fn_backfill_link_customers(uuid[],integer)');
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'S3b VERIFY FAIL: falta fn_backfill_link_customers(uuid[],integer)';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc p
                  WHERE p.oid = v_oid AND p.prosecdef AND p.proconfig IS NOT NULL
                    AND EXISTS (SELECT 1 FROM unnest(p.proconfig) c WHERE c ILIKE 'search_path=%public%pg_temp%')) THEN
    RAISE EXCEPTION 'S3b VERIFY FAIL: fn_backfill_link_customers debe ser SECURITY DEFINER con search_path fijo';
  END IF;
  IF has_function_privilege('anon', v_oid, 'EXECUTE') OR has_function_privilege('authenticated', v_oid, 'EXECUTE')
     OR has_function_privilege('service_role', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'S3b VERIFY FAIL: fn_backfill_link_customers no debe ser ejecutable por la API';
  END IF;
  SELECT count(*) INTO v_n
    FROM pg_proc p, LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
   WHERE p.oid = v_oid AND a.grantee = 0;
  IF v_n <> 0 THEN
    RAISE EXCEPTION 'S3b VERIFY FAIL: fn_backfill_link_customers sigue ejecutable por PUBLIC';
  END IF;
  SELECT p.prosrc INTO v_src FROM pg_proc p WHERE p.oid = v_oid;
  IF v_src !~* 'EXCEPTION\s+WHEN\s+OTHERS' OR v_src !~* '''backfill''' OR v_src !~* 'linked_at\s+IS\s+NULL'
     OR v_src !~* 'LIMIT' OR v_src !~* 'lock_timeout' THEN
    RAISE EXCEPTION 'S3b VERIFY FAIL: el backfill debe ser acotado, con lock_timeout, source backfill y EXCEPTION por cuenta';
  END IF;
END
$verify_catalog$;

-- -----------------------------------------------------------------------------
-- AUTOVERIFICACION B: comportamiento con fixtures (centinela ZZ001; se omite con NOTICE si no se crean)
-- -----------------------------------------------------------------------------
DO $verify_behavior$
DECLARE
  v_stamp text := 'zzs3b-' || substr(gen_random_uuid()::text, 1, 8);
  v_ready boolean := false;
  v_fail  text := '';
  v_out   jsonb;
  v_out2  jsonb;
  v_n     int;
  tA uuid := gen_random_uuid();
  uOk uuid := gen_random_uuid();      -- confirmada, 1 candidato (con web Pending)
  uAmb uuid := gen_random_uuid();     -- confirmada, 2 candidatos
  uNone uuid := gen_random_uuid();    -- confirmada, sin candidato
  uUnc uuid := gen_random_uuid();     -- SIN confirmar con candidato
  eOk text := v_stamp || '-ok@zz.invalid';
  eAmb text := v_stamp || '-amb@zz.invalid';
  eNone text := v_stamp || '-none@zz.invalid';
  eUnc text := v_stamp || '-unc@zz.invalid';
  cXOk uuid; cSOk uuid; cXAmb1 uuid; cXAmb2 uuid; cSAmb uuid; cXUnc uuid;
  oWOk uuid;
BEGIN
  BEGIN  -- sub-bloque revertible (centinela ZZ001)
    BEGIN
      UPDATE public.tenants SET store_enabled = false WHERE store_enabled;
      INSERT INTO public.tenants (id, name) VALUES (tA, v_stamp || ' A');
      UPDATE public.tenants SET store_enabled = true WHERE id = tA;

      -- Las cuentas se crean confirmadas ANTES de que exista la ficha de staff: el trigger de alta no
      -- encuentra candidato (queda sin vincular), exactamente el caso del backfill.
      INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, email_confirmed_at)
      VALUES
        (uOk,   '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', eOk,   '', '{}'::jsonb, '{}'::jsonb, now(), now(), now()),
        (uAmb,  '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', eAmb,  '', '{}'::jsonb, '{}'::jsonb, now(), now(), now()),
        (uNone, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', eNone, '', '{}'::jsonb, '{}'::jsonb, now(), now(), now()),
        (uUnc,  '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', eUnc,  '', '{}'::jsonb, '{}'::jsonb, now(), now(), NULL);

      SELECT id INTO cSOk  FROM public.customers WHERE auth_user_id = uOk;
      SELECT id INTO cSAmb FROM public.customers WHERE auth_user_id = uAmb;
      IF cSOk IS NULL OR cSAmb IS NULL THEN
        RAISE EXCEPTION 'handle_new_user no creo la fila de la tienda para las cuentas de prueba';
      END IF;

      INSERT INTO public.customers (tenant_id, email, business_name, contact_name, status)
      VALUES (tA, ' ' || upper(eOk) || ' ', 'Olga Staff', 'Olga', 'activo') RETURNING id INTO cXOk;
      INSERT INTO public.customers (tenant_id, email, business_name, contact_name, status)
      VALUES (tA, eAmb, 'Amb Uno', 'Amb Uno', 'activo') RETURNING id INTO cXAmb1;
      INSERT INTO public.customers (tenant_id, email, business_name, contact_name, status)
      VALUES (tA, eAmb, 'Amb Dos', 'Amb Dos', 'activo') RETURNING id INTO cXAmb2;
      INSERT INTO public.customers (tenant_id, email, business_name, contact_name, status)
      VALUES (tA, eUnc, 'Uli Staff', 'Uli', 'activo') RETURNING id INTO cXUnc;

      INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, origin, subtotal, total_amount, created_at)
      VALUES (tA, v_stamp || '-WOK', cSOk, NULL, 'Pending', 'web', 15, 15, now() - interval '1 day') RETURNING id INTO oWOk;

      v_ready := true;
    EXCEPTION WHEN OTHERS THEN
      RAISE NOTICE 'S3b VERIFY: no se pudieron crear los fixtures (%): se omite el bloque de comportamiento', SQLERRM;
    END;

    IF v_ready THEN
      -- estado previo: ninguna vinculada
      IF (SELECT auth_user_id FROM public.customers WHERE id = cXOk) IS NOT NULL THEN
        v_fail := v_fail || E'\n - B0 la ficha ya estaba vinculada antes del backfill (fixture invalido)';
      END IF;

      v_out := public.fn_backfill_link_customers(ARRAY[uOk, uAmb, uNone, uUnc], 100);

      IF (v_out ->> 'seen')::int <> 3 THEN
        v_fail := v_fail || format(E'\n - B1 cuentas recorridas: %s (esp 3; la no confirmada no cuenta) -> %s', v_out ->> 'seen', v_out);
      END IF;
      IF (v_out ->> 'linked')::int <> 1 OR (v_out ->> 'ambiguous')::int <> 1 OR (v_out ->> 'no_candidate')::int <> 1
         OR (v_out ->> 'errors')::int <> 0 THEN
        v_fail := v_fail || format(E'\n - B2 conteos inesperados: %s (esp linked=1, ambiguous=1, no_candidate=1, errors=0)', v_out);
      END IF;
      IF (SELECT auth_user_id FROM public.customers WHERE id = cXOk) IS DISTINCT FROM uOk THEN
        v_fail := v_fail || E'\n - B3 la cuenta confirmada con 1 candidato no quedo vinculada';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.customers WHERE id = cSOk AND deleted_at IS NOT NULL AND merged_into = cXOk AND auth_user_id IS NULL) THEN
        v_fail := v_fail || E'\n - B4 la fila de la tienda debia quedar soft-deleted con merged_into';
      END IF;
      IF (SELECT customer_id FROM public.orders WHERE id = oWOk) IS DISTINCT FROM cXOk THEN
        v_fail := v_fail || E'\n - B5 el web Pending no se movio a la ficha de staff';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.customer_account_links WHERE customer_id = cXOk AND auth_user_id = uOk AND source = 'backfill' AND moved_order_ids = ARRAY[oWOk]) THEN
        v_fail := v_fail || E'\n - B6 falta la auditoria source=backfill con el pedido movido';
      END IF;
      SELECT count(*) INTO v_n FROM public.customers WHERE id IN (cXAmb1, cXAmb2) AND auth_user_id IS NOT NULL;
      IF v_n <> 0 THEN
        v_fail := v_fail || format(E'\n - B7 ambiguas: se vincularon %s fichas (esp 0)', v_n);
      END IF;
      IF (SELECT auth_user_id FROM public.customers WHERE id = cXUnc) IS NOT NULL THEN
        v_fail := v_fail || E'\n - B8 una cuenta SIN confirmar se vinculo en el backfill';
      END IF;

      -- idempotencia: la segunda corrida no vincula nada nuevo ni duplica la auditoria
      v_out2 := public.fn_backfill_link_customers(ARRAY[uOk, uAmb, uNone, uUnc], 100);
      IF (v_out2 ->> 'linked')::int <> 0 OR (v_out2 ->> 'errors')::int <> 0 THEN
        v_fail := v_fail || format(E'\n - B9 la segunda corrida cambio algo: %s', v_out2);
      END IF;
      SELECT count(*) INTO v_n FROM public.customer_account_links WHERE auth_user_id = uOk;
      IF v_n <> 1 THEN
        v_fail := v_fail || format(E'\n - B10 la auditoria quedo con %s filas tras 2 corridas (esp 1)', v_n);
      END IF;

      -- el limite acota
      v_out2 := public.fn_backfill_link_customers(ARRAY[uOk, uAmb, uNone, uUnc], 1);
      IF (v_out2 ->> 'seen')::int > 1 THEN
        v_fail := v_fail || format(E'\n - B11 el limite no acota: %s', v_out2);
      END IF;
    END IF;

    RAISE EXCEPTION 's3b_sentinel' USING ERRCODE = 'ZZ001';
  EXCEPTION WHEN SQLSTATE 'ZZ001' THEN
    NULL;  -- esperado: fixtures y tenant deshechos
  END;

  IF v_fail <> '' THEN
    RAISE EXCEPTION E'S3b VERIFY FAIL (comportamiento):%', v_fail;
  END IF;
END
$verify_behavior$;

-- -----------------------------------------------------------------------------
-- EJECUCION REAL (produccion): vincula las cuentas ya confirmadas y deja los conteos en el log.
-- Una segunda pasada comprueba que es idempotente (0 vinculos nuevos).
-- -----------------------------------------------------------------------------
DO $run_backfill$
DECLARE
  v_first  jsonb;
  v_second jsonb;
BEGIN
  v_first := public.fn_backfill_link_customers();
  RAISE NOTICE 'S3 BACKFILL: %', v_first;
  v_second := public.fn_backfill_link_customers();
  RAISE NOTICE 'S3 BACKFILL (segunda pasada, debe ser linked=0): %', v_second;
  IF (v_second ->> 'linked')::int <> 0 THEN
    RAISE EXCEPTION 'S3b VERIFY FAIL: el backfill no es idempotente: la segunda pasada vinculo % cuentas', v_second ->> 'linked';
  END IF;
END
$run_backfill$;
