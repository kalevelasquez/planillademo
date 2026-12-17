-- =============================================================================
-- ROLLBACK de 20261230090000_whatsapp_bot_2b.sql (change whatsapp-bot-2b)
--
--   0. Guarda: aborta si alguna OTRA funcion (fuera de las de 2b y de las que 2b reemplazo) menciona objetos
--      de 2b (Postgres no rastrea dependencias de plpgsql): primero revertir esa etapa (p. ej. 2c).
--   1. D14: las filas 'minimal' de whatsapp_consents pasan a 'opted_out' (2a no conoce minimal; el nivel mas
--      cercano que NO manda los avisos que el cliente no pidio). Luego se quitan las CHECKs de 2b y se re-crea
--      la CHECK de status de 2a (whatsapp_consents_status_check, IN ('opted_in', 'opted_out')).
--   2. Elimina las RPCs nuevas (por nombre, cualquier firma), whatsapp_bot_orders y los helpers.
--   3. Re-crea VERBATIM los cuerpos de 2a de fn_whatsapp_consents_guard, set_customer_whatsapp_consent,
--      whatsapp_enqueue_outbound, whatsapp_outbox_claim (DROP + CREATE: vuelve a terminar en consent_ok) y
--      fn_whatsapp_order_status, con sus grants originales.
--   4. Limpia las claves state.flow / state.bot_rev de whatsapp_conversations (consent_prompt_at de 2a queda).
--   5. Verificacion final (RAISE EXCEPTION si algo quedo).
--
-- QUEDAN (datos, a proposito): orders.delivery_address, products.sale_unit, tenants.default_sale_unit y sus
--   CHECKs (ver DROPs comentados al final), los clientes creados por el bot (source 'whatsapp') y sus pedidos,
--   y los vinculos whatsapp_conversations.customer_id.
-- COMPORTAMIENTO DESPUES: los clientes SIN fila de consentimiento vuelven a la regla de 2a (reciben TODOS los
--   avisos de estado), y los que estaban en 'minimal' quedan en opted_out (ninguno).
-- La fila de supabase_migrations.schema_migrations de 20261230090000 QUEDA: `db push` no la re-aplicara.
-- Correr ANTES del rollback de 2a. Idempotente; a mano en el SQL Editor (staging primero). Redeployar luego
--   whatsapp-webhook y whatsapp-sender en su version 2a.
-- =============================================================================

BEGIN;

SET LOCAL lock_timeout = '3s';

-- 0. guarda de dependientes no rastreados
DO $down2b_guard$
DECLARE
  v_list text;
BEGIN
  SELECT string_agg(nsp.nspname || '.' || prc.proname, ', ') INTO v_list
    FROM pg_proc prc JOIN pg_namespace nsp ON nsp.oid = prc.pronamespace
   WHERE nsp.nspname NOT IN ('pg_catalog', 'information_schema')
     AND prc.proname NOT IN ('whatsapp_utility_notice_allowed', 'whatsapp_norm_text', 'whatsapp_bot_catalog',
                            'whatsapp_bot_search_products', 'whatsapp_bot_alternatives', 'whatsapp_bot_context',
                            'whatsapp_bot_save_flow', 'whatsapp_bot_get_state', 'whatsapp_bot_place_order',
                            'whatsapp_bot_find_store_order', 'get_tenant_sale_unit', 'set_tenant_sale_unit',
                            'whatsapp_enqueue_outbound', 'whatsapp_outbox_claim')
     AND prc.prosrc ~* '(whatsapp_bot_orders|whatsapp_utility_notice_allowed|whatsapp_norm_text|whatsapp_bot_catalog|whatsapp_bot_search_products|whatsapp_bot_alternatives|whatsapp_bot_context|whatsapp_bot_save_flow|whatsapp_bot_get_state|whatsapp_bot_place_order|whatsapp_bot_find_store_order|get_tenant_sale_unit|set_tenant_sale_unit)';
  IF v_list IS NOT NULL THEN
    RAISE EXCEPTION 'WA2B DOWN ABORT: estas funciones dependen de objetos de 2b y se romperian: %', v_list;
  END IF;
END
$down2b_guard$;

-- 1. consentimiento: minimal -> opted_out (D14) y CHECK de status de 2a
UPDATE public.whatsapp_consents SET status = 'opted_out' WHERE status = 'minimal';

ALTER TABLE public.whatsapp_consents DROP CONSTRAINT IF EXISTS whatsapp_consents_minimal_utility_chk;
ALTER TABLE public.whatsapp_consents DROP CONSTRAINT IF EXISTS whatsapp_consents_status_chk;
DO $down2b_status$
DECLARE
  rec record;
BEGIN
  -- cualquier otra CHECK de status que admita minimal (por si se renombro)
  FOR rec IN
    SELECT cns.conname
      FROM pg_constraint cns
     WHERE cns.conrelid = 'public.whatsapp_consents'::regclass
       AND cns.contype = 'c'
       AND pg_get_constraintdef(cns.oid) ~ '\mstatus\M'
       AND pg_get_constraintdef(cns.oid) ~ 'minimal'
  LOOP
    EXECUTE format('ALTER TABLE public.whatsapp_consents DROP CONSTRAINT %I', rec.conname);
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint cns
                  WHERE cns.conrelid = 'public.whatsapp_consents'::regclass AND cns.contype = 'c'
                    AND pg_get_constraintdef(cns.oid) ~ '\mstatus\M' AND pg_get_constraintdef(cns.oid) ~ 'opted_out') THEN
    ALTER TABLE public.whatsapp_consents ADD CONSTRAINT whatsapp_consents_status_check
      CHECK (status IN ('opted_in', 'opted_out'));
  END IF;
END
$down2b_status$;

-- 2. RPCs nuevas (por nombre: cualquier firma), tabla de idempotencia
DO $down2b_fns$
DECLARE
  rec record;
BEGIN
  FOR rec IN
    SELECT prc.oid::regprocedure AS sig
      FROM pg_proc prc JOIN pg_namespace nsp ON nsp.oid = prc.pronamespace
     WHERE nsp.nspname = 'public'
       AND prc.proname IN ('whatsapp_bot_search_products', 'whatsapp_bot_alternatives', 'whatsapp_bot_catalog',
                          'whatsapp_bot_context', 'whatsapp_bot_save_flow', 'whatsapp_bot_get_state',
                          'whatsapp_bot_place_order', 'whatsapp_bot_find_store_order',
                          'get_tenant_sale_unit', 'set_tenant_sale_unit')
  LOOP
    EXECUTE format('DROP FUNCTION IF EXISTS %s', rec.sig);
  END LOOP;
END
$down2b_fns$;

DROP TABLE IF EXISTS public.whatsapp_bot_orders;

-- 3. cuerpos de 2a VERBATIM (copiados de 20261229090000_whatsapp_bot_2a.sql)
CREATE OR REPLACE FUNCTION public.fn_whatsapp_consents_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.customer_id IS NULL AND NEW.wa_id IS NULL AND NEW.user_id IS NULL THEN
    RAISE EXCEPTION 'whatsapp_consents_subject_chk: falta cliente, wa_id o user_id' USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'opted_in' AND NEW.customer_id IS NULL THEN
    RAISE EXCEPTION 'whatsapp_consents_optin_chk: un opt-in exige cliente' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_whatsapp_consents_guard() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.set_customer_whatsapp_consent(p_customer_id uuid, p_category text, p_status text, p_note text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tenant uuid;
  v_seller uuid;
  v_note   text := btrim(coalesce(p_note, ''), E' \t\r\n');
  v_row    public.whatsapp_consents%ROWTYPE;
BEGIN
  v_tenant := public.assert_internal_user();
  IF NOT coalesce(public.has_permission('clientes', 'edit'), false) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_category IS NULL OR p_category NOT IN ('marketing', 'utility')
     OR p_status IS NULL OR p_status NOT IN ('opted_in', 'opted_out') THEN
    RAISE EXCEPTION 'invalid_consent' USING ERRCODE = '22023';
  END IF;
  IF length(v_note) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'invalid_note' USING ERRCODE = '22023';
  END IF;

  -- el filtro de tenant hace que un cliente ajeno sea indistinguible de uno inexistente
  SELECT c.assigned_seller_id INTO v_seller
    FROM public.customers c
   WHERE c.id = p_customer_id AND c.tenant_id = v_tenant AND c.deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'customer_not_found' USING ERRCODE = 'P0002';
  END IF;
  -- mismo alcance que la policy de UPDATE de customers (vendedor 'own' solo sus clientes)
  IF NOT coalesce(public.check_access('clientes', 'edit', v_seller), false) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.whatsapp_consents (tenant_id, customer_id, category, status, source, note, actor)
  VALUES (v_tenant, p_customer_id, p_category, p_status, 'staff', v_note, auth.uid())
  RETURNING * INTO v_row;

  RETURN jsonb_build_object('id', v_row.id, 'customer_id', v_row.customer_id, 'category', v_row.category,
                            'status', v_row.status, 'source', v_row.source, 'note', v_row.note,
                            'actor', v_row.actor, 'created_at', v_row.created_at);
END;
$$;

REVOKE ALL ON FUNCTION public.set_customer_whatsapp_consent(uuid, text, text, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.set_customer_whatsapp_consent(uuid, text, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.whatsapp_enqueue_outbound(
  p_tenant_id   uuid,
  p_event_type  text,
  p_dedupe_key  text,
  p_to_wa_id    text,
  p_kind        text,
  p_payload     jsonb,
  p_order_id    uuid DEFAULT NULL,
  p_to_user_id  text DEFAULT NULL,
  p_customer_id uuid DEFAULT NULL,
  p_category    text DEFAULT 'service'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_acc record;
  v_id  uuid;
  v_cat text := coalesce(p_category, 'service');
  v_cur text;
BEGIN
  IF p_tenant_id IS NULL THEN
    RAISE EXCEPTION 'invalid_tenant' USING ERRCODE = '22023';
  END IF;
  IF v_cat NOT IN ('service', 'utility', 'marketing') THEN
    RAISE EXCEPTION 'invalid_category' USING ERRCODE = '22023';
  END IF;

  SELECT a.id, a.enabled INTO v_acc FROM public.whatsapp_accounts a WHERE a.tenant_id = p_tenant_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('enqueued', false, 'id', NULL, 'reason', 'no_account');
  END IF;
  IF NOT v_acc.enabled THEN
    RETURN jsonb_build_object('enqueued', false, 'id', NULL, 'reason', 'disabled');   -- flag apagado: nada
  END IF;

  IF p_order_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.orders o WHERE o.id = p_order_id AND o.tenant_id = p_tenant_id) THEN
    RAISE EXCEPTION 'order_not_in_tenant' USING ERRCODE = '22023';
  END IF;
  IF p_customer_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.customers c WHERE c.id = p_customer_id AND c.tenant_id = p_tenant_id) THEN
    RAISE EXCEPTION 'customer_not_in_tenant' USING ERRCODE = '22023';
  END IF;

  IF v_cat <> 'service' THEN
    v_cur := public.whatsapp_consent_current(p_tenant_id, p_customer_id, nullif(p_to_wa_id, ''), v_cat, nullif(p_to_user_id, ''));
    IF (v_cat = 'marketing' AND v_cur IS DISTINCT FROM 'opted_in')
       OR (v_cat = 'utility' AND v_cur IS NOT DISTINCT FROM 'opted_out') THEN
      RETURN jsonb_build_object('enqueued', false, 'id', NULL, 'reason', 'no_consent');
    END IF;
  END IF;

  INSERT INTO public.whatsapp_outbox (tenant_id, account_id, order_id, customer_id, category, event_type, dedupe_key,
                                      to_wa_id, to_user_id, kind, payload)
  VALUES (p_tenant_id, v_acc.id, p_order_id, p_customer_id, v_cat, p_event_type, p_dedupe_key,
          nullif(p_to_wa_id, ''), nullif(p_to_user_id, ''), coalesce(p_kind, 'text'), coalesce(p_payload, '{}'::jsonb))
  ON CONFLICT (tenant_id, dedupe_key) DO NOTHING
  RETURNING id INTO v_id;

  IF v_id IS NULL THEN
    SELECT o.id INTO v_id FROM public.whatsapp_outbox o WHERE o.tenant_id = p_tenant_id AND o.dedupe_key = p_dedupe_key;
    RETURN jsonb_build_object('enqueued', false, 'id', v_id, 'reason', 'duplicate');
  END IF;
  RETURN jsonb_build_object('enqueued', true, 'id', v_id, 'reason', NULL);
END;
$$;

REVOKE ALL ON FUNCTION public.whatsapp_enqueue_outbound(uuid, text, text, text, text, jsonb, uuid, text, uuid, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.whatsapp_enqueue_outbound(uuid, text, text, text, text, jsonb, uuid, text, uuid, text) TO service_role;

-- claim: 2b agrego la columna consent_level => DROP + CREATE con el tipo de retorno de 2a
DROP FUNCTION IF EXISTS public.whatsapp_outbox_claim(int, int);
CREATE FUNCTION public.whatsapp_outbox_claim(p_limit int DEFAULT 10, p_lease_seconds int DEFAULT 120)
RETURNS TABLE(id uuid, tenant_id uuid, account_id uuid, phone_number_id text, to_wa_id text, to_user_id text,
              kind text, payload jsonb, attempts int, max_attempts int, lease_token uuid, last_inbound_at timestamptz,
              event_type text, category text, template jsonb, consent_ok boolean)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  v_limit int := least(greatest(coalesce(p_limit, 10), 1), 50);
  v_lease int := least(greatest(coalesce(p_lease_seconds, 120), 30), 600);
BEGIN
  UPDATE public.whatsapp_outbox w
     SET status          = 'dead',
         lease_token     = NULL,
         lease_until     = NULL,
         last_error_code = coalesce(w.last_error_code, 'attempts_exhausted'),
         last_error      = coalesce(w.last_error, 'sin intentos restantes'),
         updated_at      = now()
   WHERE w.id IN (SELECT x.id
                    FROM public.whatsapp_outbox x
                   WHERE x.attempts >= x.max_attempts
                     AND ((x.status = 'sending' AND x.lease_until < now()) OR x.status = 'pending')
                     FOR UPDATE SKIP LOCKED);

  RETURN QUERY
  WITH cand AS (
    SELECT o.id AS cid
      FROM public.whatsapp_outbox o
      JOIN public.whatsapp_accounts a ON a.id = o.account_id
     WHERE a.enabled
       AND o.attempts < o.max_attempts
       AND ((o.status = 'pending' AND o.next_attempt_at <= now())
         OR (o.status = 'sending' AND o.lease_until < now()))
     ORDER BY o.next_attempt_at, o.id
     LIMIT v_limit
       FOR UPDATE OF o SKIP LOCKED
  ), upd AS (
    UPDATE public.whatsapp_outbox w
       SET status      = 'sending',
           attempts    = w.attempts + 1,
           lease_token = gen_random_uuid(),
           lease_until = now() + make_interval(secs => v_lease),
           updated_at  = now()
      FROM cand
     WHERE w.id = cand.cid
    RETURNING w.id AS rid, w.tenant_id AS rtenant, w.account_id AS racc, w.to_wa_id AS rto, w.to_user_id AS rtu,
              w.kind AS rkind, w.payload AS rpayload, w.attempts AS ratt, w.max_attempts AS rmax, w.lease_token AS rtok,
              w.event_type AS revt, w.category AS rcat, w.customer_id AS rcus
  )
  SELECT u.rid, u.rtenant, u.racc, a.phone_number_id, u.rto, u.rtu, u.rkind, u.rpayload, u.ratt, u.rmax, u.rtok,
         cv.last_inbound_at,
         u.revt,
         u.rcat,
         (SELECT jsonb_build_object('name', t.template_name, 'language', t.language_code, 'param_keys', to_jsonb(t.param_keys))
            FROM public.whatsapp_templates t
           WHERE t.tenant_id = u.rtenant AND t.event_type = u.revt AND t.enabled),
         CASE u.rcat
           WHEN 'service'   THEN true
           WHEN 'utility'   THEN public.whatsapp_consent_current(u.rtenant, u.rcus, u.rto, 'utility', u.rtu) IS DISTINCT FROM 'opted_out'
           WHEN 'marketing' THEN coalesce(public.whatsapp_consent_current(u.rtenant, u.rcus, u.rto, 'marketing', u.rtu) = 'opted_in', false)
           ELSE false
         END
    FROM upd u
    JOIN public.whatsapp_accounts a ON a.id = u.racc
    LEFT JOIN LATERAL (
      SELECT max(c.last_inbound_at) AS last_inbound_at
        FROM public.whatsapp_conversations c
       WHERE c.account_id = u.racc
         AND ((u.rto IS NOT NULL AND c.contact_key = u.rto) OR (u.rtu IS NOT NULL AND c.user_id = u.rtu))
    ) cv ON true
   ORDER BY u.rid;
END;
$$;

REVOKE ALL ON FUNCTION public.whatsapp_outbox_claim(int, int) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.whatsapp_outbox_claim(int, int) TO service_role;

CREATE OR REPLACE FUNCTION public.fn_whatsapp_order_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET lock_timeout = '2s'
AS $$
DECLARE
  v_enabled  boolean;
  v_wa       text;
  v_uid      text;
  v_business text;
  v_label    text;
  v_res      jsonb;
BEGIN
  -- un fallo al avisar NUNCA debe abortar el cambio de estado del pedido
  BEGIN
    SELECT a.enabled INTO v_enabled FROM public.whatsapp_accounts a WHERE a.tenant_id = NEW.tenant_id;

    v_label := CASE NEW.status
                 WHEN 'Approved'       THEN 'Aprobado'
                 WHEN 'In Preparation' THEN 'En preparación'
                 WHEN 'Delivered'      THEN 'Entregado'
                 WHEN 'Cancelled'      THEN 'Cancelado'
               END;

    IF coalesce(v_enabled, false) AND NEW.customer_id IS NOT NULL AND v_label IS NOT NULL THEN
      SELECT c.wa_id, c.user_id INTO v_wa, v_uid
        FROM public.whatsapp_conversations c
       WHERE c.tenant_id = NEW.tenant_id AND c.customer_id = NEW.customer_id
       ORDER BY c.last_inbound_at DESC NULLS LAST, c.updated_at DESC, c.id
       LIMIT 1;

      IF v_wa IS NULL AND v_uid IS NULL THEN
        SELECT public.normalize_sv_phone(cu.phone) INTO v_wa
          FROM public.customers cu
         WHERE cu.id = NEW.customer_id AND cu.tenant_id = NEW.tenant_id;
      END IF;

      IF v_wa IS NOT NULL OR v_uid IS NOT NULL THEN
        SELECT t.name INTO v_business FROM public.tenants t WHERE t.id = NEW.tenant_id;
        v_business := coalesce(nullif(btrim(v_business), ''), 'tu tienda');

        v_res := public.whatsapp_enqueue_outbound(
          NEW.tenant_id,
          'order_status',
          format('order_status:%s:%s', NEW.id, NEW.status),
          v_wa,
          'text',
          jsonb_build_object(
            'body', format('Hola, te escribimos de %s. Tu pedido %s cambió a estado: %s.', v_business, NEW.order_number, v_label),
            'vars', jsonb_build_object('business_name', v_business, 'order_number', NEW.order_number, 'status_label', v_label)),
          NEW.id,
          CASE WHEN v_wa IS NULL THEN v_uid END,
          NEW.customer_id,
          'utility');
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'fn_whatsapp_order_status: no se pudo encolar el aviso del pedido % (%): %', NEW.id, SQLSTATE, SQLERRM;
  END;

  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_whatsapp_order_status() FROM PUBLIC, anon, authenticated, service_role;


-- helpers (despues de restaurar enqueue / claim, que eran sus unicos usuarios)
DROP FUNCTION IF EXISTS public.whatsapp_utility_notice_allowed(text, text, jsonb);
DROP FUNCTION IF EXISTS public.whatsapp_norm_text(text);

-- 4. estado del flujo del bot
UPDATE public.whatsapp_conversations
   SET state = state - 'flow' - 'bot_rev'
 WHERE state ? 'flow' OR state ? 'bot_rev';

-- Columnas de datos: QUEDAN. Para quitarlas tambien (PIERDE las direcciones de entrega y las unidades):
-- ALTER TABLE public.orders   DROP COLUMN IF EXISTS delivery_address;
-- ALTER TABLE public.products DROP COLUMN IF EXISTS sale_unit;
-- ALTER TABLE public.tenants  DROP COLUMN IF EXISTS default_sale_unit;

-- 5. verificacion final
DO $down2b_verify$
DECLARE
  v_left text;
BEGIN
  SELECT string_agg(prc.proname, ', ') INTO v_left
    FROM pg_proc prc JOIN pg_namespace nsp ON nsp.oid = prc.pronamespace
   WHERE nsp.nspname = 'public'
     AND prc.proname IN ('whatsapp_utility_notice_allowed', 'whatsapp_norm_text', 'whatsapp_bot_catalog',
                        'whatsapp_bot_search_products', 'whatsapp_bot_alternatives', 'whatsapp_bot_context',
                        'whatsapp_bot_save_flow', 'whatsapp_bot_get_state', 'whatsapp_bot_place_order',
                        'whatsapp_bot_find_store_order', 'get_tenant_sale_unit', 'set_tenant_sale_unit');
  IF v_left IS NOT NULL THEN
    RAISE EXCEPTION 'WA2B DOWN VERIFY FAIL: quedaron funciones de 2b: %', v_left;
  END IF;
  IF to_regclass('public.whatsapp_bot_orders') IS NOT NULL THEN
    RAISE EXCEPTION 'WA2B DOWN VERIFY FAIL: quedo whatsapp_bot_orders';
  END IF;
  IF EXISTS (SELECT 1 FROM public.whatsapp_consents wcs WHERE wcs.status = 'minimal')
     OR EXISTS (SELECT 1 FROM pg_constraint cns
                 WHERE cns.conrelid = 'public.whatsapp_consents'::regclass AND cns.contype = 'c'
                   AND pg_get_constraintdef(cns.oid) ~ 'minimal')
     OR (SELECT count(*) FROM pg_constraint cns
          WHERE cns.conrelid = 'public.whatsapp_consents'::regclass AND cns.contype = 'c'
            AND pg_get_constraintdef(cns.oid) ~ '\mstatus\M' AND pg_get_constraintdef(cns.oid) ~ 'opted_out') <> 1 THEN
    RAISE EXCEPTION 'WA2B DOWN VERIFY FAIL: consentimientos minimal o CHECK de status distinta de 2a';
  END IF;
  IF pg_get_function_result('public.whatsapp_outbox_claim(integer,integer)'::regprocedure) ~ 'consent_level'
     OR (SELECT prc.prosrc FROM pg_proc prc WHERE prc.oid = 'public.whatsapp_outbox_claim(integer,integer)'::regprocedure)
        !~ 'IS DISTINCT FROM ''opted_out'''
     OR (SELECT prc.prosrc FROM pg_proc prc
          WHERE prc.oid = 'public.whatsapp_enqueue_outbound(uuid,text,text,text,text,jsonb,uuid,text,uuid,text)'::regprocedure)
        !~ 'IS NOT DISTINCT FROM ''opted_out'''
     OR (SELECT prc.prosrc FROM pg_proc prc WHERE prc.oid = 'public.fn_whatsapp_order_status()'::regprocedure) ~ '''order_status'', NEW.status'
     OR (SELECT prc.prosrc FROM pg_proc prc WHERE prc.oid = 'public.set_customer_whatsapp_consent(uuid,text,text,text)'::regprocedure) ~ 'minimal'
     OR (SELECT prc.prosrc FROM pg_proc prc WHERE prc.oid = 'public.fn_whatsapp_consents_guard()'::regprocedure) ~ 'minimal' THEN
    RAISE EXCEPTION 'WA2B DOWN VERIFY FAIL: enqueue / claim / trigger / set_customer_whatsapp_consent / guard no volvieron a 2a';
  END IF;
  IF NOT has_function_privilege('service_role', 'public.whatsapp_outbox_claim(integer,integer)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.whatsapp_outbox_claim(integer,integer)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.whatsapp_outbox_claim(integer,integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'WA2B DOWN VERIFY FAIL: grants de whatsapp_outbox_claim distintos de 2a';
  END IF;
  IF EXISTS (SELECT 1 FROM public.whatsapp_conversations conv WHERE conv.state ? 'flow' OR conv.state ? 'bot_rev') THEN
    RAISE EXCEPTION 'WA2B DOWN VERIFY FAIL: quedaron state.flow / state.bot_rev';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger trgr WHERE trgr.tgrelid = 'public.orders'::regclass
                    AND trgr.tgname = 'trg_whatsapp_order_status' AND trgr.tgenabled = 'O') THEN
    RAISE EXCEPTION 'WA2B DOWN VERIFY FAIL: trg_whatsapp_order_status deberia seguir instalado (es de 2a)';
  END IF;
END
$down2b_verify$;

COMMIT;
