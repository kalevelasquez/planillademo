-- =============================================================================
-- ROLLBACK de 20261223090000_vinculo_manual_admin.sql (change historial-y-repetir-pedidos, S4)
--
--   * Elimina admin_preview_customer_link, admin_link_customer_to_store_account,
--     admin_unlink_customer_store_account y fn_link_admin_guard.
--   * Restaura link_customer_to_auth_user a la version de S3 (sin la exclusion de pares desvinculados).
--   * NO deshace vinculos ni desvinculos ya hechos (los datos de customers / customer_account_links
--     se conservan). Para revertir un vinculo manual concreto sin las RPC: usar customer_account_links
--     (moved_order_ids / source_customer_id) como indica el design.
--
-- Idempotente; aplicar a mano en el SQL Editor (staging primero). Revertir el front de S4 antes o a la vez.
-- =============================================================================

BEGIN;

DROP FUNCTION IF EXISTS public.admin_preview_customer_link(uuid, text);
DROP FUNCTION IF EXISTS public.admin_link_customer_to_store_account(uuid, text);
DROP FUNCTION IF EXISTS public.admin_unlink_customer_store_account(uuid);
DROP FUNCTION IF EXISTS public.fn_link_admin_guard();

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

DO $down_verify$
BEGIN
  IF to_regprocedure('public.admin_preview_customer_link(uuid,text)') IS NOT NULL
     OR to_regprocedure('public.admin_link_customer_to_store_account(uuid,text)') IS NOT NULL
     OR to_regprocedure('public.admin_unlink_customer_store_account(uuid)') IS NOT NULL
     OR to_regprocedure('public.fn_link_admin_guard()') IS NOT NULL THEN
    RAISE EXCEPTION 'S4 DOWN VERIFY FAIL: siguen existiendo funciones de S4';
  END IF;
  IF to_regprocedure('public.link_customer_to_auth_user(uuid,uuid,text,uuid)') IS NULL THEN
    RAISE EXCEPTION 'S4 DOWN VERIFY FAIL: falta link_customer_to_auth_user';
  END IF;
  IF (SELECT p.prosrc FROM pg_proc p WHERE p.oid = to_regprocedure('public.link_customer_to_auth_user(uuid,uuid,text,uuid)')) ~* 'unlinked_at' THEN
    RAISE EXCEPTION 'S4 DOWN VERIFY FAIL: link_customer_to_auth_user sigue con la version de S4';
  END IF;
END
$down_verify$;

COMMIT;
