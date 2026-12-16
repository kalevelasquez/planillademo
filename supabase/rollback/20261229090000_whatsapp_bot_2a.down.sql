-- =============================================================================
-- ROLLBACK de 20261229090000_whatsapp_bot_2a.sql (change whatsapp-bot-2a)
--
--   0. Guarda: aborta si alguna OTRA funcion (fuera de las de 2a / Etapa 1) menciona objetos de 2a
--      (Postgres no rastrea dependencias de plpgsql): primero revertir esa etapa (p. ej. 2b).
--   1. Quita el trigger trg_whatsapp_order_status y fn_whatsapp_order_status.
--   2. Elimina las RPCs nuevas (por nombre, cualquier firma) y las versiones 2a de enqueue / claim.
--   3. Re-crea VERBATIM las RPCs de Etapa 1 (20261228090000): whatsapp_enqueue_outbound (8 args),
--      whatsapp_outbox_claim y whatsapp_outbox_finish, con sus grants originales (solo service_role).
--   4. Quita columnas / indices: whatsapp_outbox.customer_id, .category, whatsapp_messages.bot_processed_at,
--      ix_customers_norm_phone. Las filas 'cancelled' del outbox QUEDAN (la CHECK de Etapa 1 ya lo permite).
--   5. Elimina whatsapp_consents (con su trigger guard) y whatsapp_templates; luego fn_whatsapp_consents_guard.
--   6. Verificacion final (RAISE EXCEPTION si algo quedo).
--
-- PERDIDA DE DATOS: borra el libro de consentimientos (evidencia de opt-in / opt-out por cliente, wa_id o
--   user_id / BSUID) y las plantillas. Antes de correrlo en produccion: exportar whatsapp_consents (auditoria)
--   y `UPDATE whatsapp_accounts SET enabled = false`.
-- QUEDAN (no se revierten, a proposito; Etapa 1 los tolera):
--   * whatsapp_conversations.customer_id que claim_inbound vinculo por telefono unico (la columna es de Etapa 1;
--     no se distingue un vinculo de 2a de uno manual).
--   * la clave whatsapp_conversations.state -> 'consent_prompt_at' que dejo whatsapp_bot_mark_prompted. Para
--     limpiarla: `UPDATE public.whatsapp_conversations SET state = state - 'consent_prompt_at'
--     WHERE state ? 'consent_prompt_at';`
-- La fila de supabase_migrations.schema_migrations de 20261229090000 QUEDA: `db push` no la re-aplicara.
-- Correr ANTES del rollback de Etapa 1. Idempotente; a mano en el SQL Editor (staging primero).
-- =============================================================================

BEGIN;

SET LOCAL lock_timeout = '3s';

-- 0. guarda de dependientes no rastreados
DO $down2a_guard$
DECLARE
  v_list text;
BEGIN
  SELECT string_agg(ns.nspname || '.' || p.proname, ', ') INTO v_list
    FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
   WHERE ns.nspname NOT IN ('pg_catalog', 'information_schema')
     AND p.proname NOT IN ('whatsapp_consent_current', 'whatsapp_record_consent', 'set_customer_whatsapp_consent',
                           'list_whatsapp_templates', 'upsert_whatsapp_template', 'whatsapp_bot_claim_inbound',
                           'whatsapp_bot_mark_prompted', 'fn_whatsapp_order_status', 'fn_whatsapp_consents_guard',
                           'whatsapp_ingest', 'whatsapp_enqueue_outbound', 'whatsapp_outbox_claim', 'whatsapp_outbox_finish')
     AND p.prosrc ~* '(whatsapp_consents|whatsapp_templates|bot_processed_at|whatsapp_consent_current|whatsapp_record_consent|whatsapp_bot_claim_inbound|whatsapp_bot_mark_prompted|set_customer_whatsapp_consent|upsert_whatsapp_template|list_whatsapp_templates)';
  IF v_list IS NOT NULL THEN
    RAISE EXCEPTION 'WA2A DOWN ABORT: estas funciones dependen de objetos de 2a y se romperian: %', v_list;
  END IF;
END
$down2a_guard$;

-- 1. trigger
DROP TRIGGER IF EXISTS trg_whatsapp_order_status ON public.orders;
DROP FUNCTION IF EXISTS public.fn_whatsapp_order_status();

-- 2. RPCs nuevas + versiones 2a de enqueue / claim (por nombre: cualquier firma)
DO $down2a_fns$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT p.oid::regprocedure AS sig
      FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
     WHERE ns.nspname = 'public'
       AND p.proname IN ('whatsapp_consent_current', 'whatsapp_record_consent', 'set_customer_whatsapp_consent',
                         'list_whatsapp_templates', 'upsert_whatsapp_template', 'whatsapp_bot_claim_inbound',
                         'whatsapp_bot_mark_prompted', 'whatsapp_enqueue_outbound', 'whatsapp_outbox_claim')
  LOOP
    EXECUTE format('DROP FUNCTION IF EXISTS %s', r.sig);
  END LOOP;
END
$down2a_fns$;

-- 3. RPCs de Etapa 1, copia literal de 20261228090000_whatsapp_core.sql (secciones 4, 5 y 6)
CREATE OR REPLACE FUNCTION public.whatsapp_enqueue_outbound(
  p_tenant_id  uuid,
  p_event_type text,
  p_dedupe_key text,
  p_to_wa_id   text,
  p_kind       text,
  p_payload    jsonb,
  p_order_id   uuid DEFAULT NULL,
  p_to_user_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_acc record;
  v_id  uuid;
BEGIN
  IF p_tenant_id IS NULL THEN
    RAISE EXCEPTION 'invalid_tenant' USING ERRCODE = '22023';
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

  INSERT INTO public.whatsapp_outbox (tenant_id, account_id, order_id, event_type, dedupe_key, to_wa_id, to_user_id, kind, payload)
  VALUES (p_tenant_id, v_acc.id, p_order_id, p_event_type, p_dedupe_key, nullif(p_to_wa_id, ''), nullif(p_to_user_id, ''),
          coalesce(p_kind, 'text'), coalesce(p_payload, '{}'::jsonb))
  ON CONFLICT (tenant_id, dedupe_key) DO NOTHING
  RETURNING id INTO v_id;

  IF v_id IS NULL THEN
    SELECT o.id INTO v_id FROM public.whatsapp_outbox o WHERE o.tenant_id = p_tenant_id AND o.dedupe_key = p_dedupe_key;
    RETURN jsonb_build_object('enqueued', false, 'id', v_id, 'reason', 'duplicate');
  END IF;
  RETURN jsonb_build_object('enqueued', true, 'id', v_id, 'reason', NULL);
END;
$$;

REVOKE ALL ON FUNCTION public.whatsapp_enqueue_outbound(uuid, text, text, text, text, jsonb, uuid, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.whatsapp_enqueue_outbound(uuid, text, text, text, text, jsonb, uuid, text) TO service_role;

CREATE OR REPLACE FUNCTION public.whatsapp_outbox_claim(p_limit int DEFAULT 10, p_lease_seconds int DEFAULT 120)
RETURNS TABLE(id uuid, tenant_id uuid, account_id uuid, phone_number_id text, to_wa_id text, to_user_id text,
              kind text, payload jsonb, attempts int, max_attempts int, lease_token uuid, last_inbound_at timestamptz)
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
              w.kind AS rkind, w.payload AS rpayload, w.attempts AS ratt, w.max_attempts AS rmax, w.lease_token AS rtok
  )
  SELECT u.rid, u.rtenant, u.racc, a.phone_number_id, u.rto, u.rtu, u.rkind, u.rpayload, u.ratt, u.rmax, u.rtok,
         cv.last_inbound_at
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

CREATE OR REPLACE FUNCTION public.whatsapp_outbox_finish(
  p_id              uuid,
  p_lease_token     uuid,
  p_result          text,
  p_wamid           text,
  p_error_code      text,
  p_error           text,
  p_next_attempt_at timestamptz
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_row    public.whatsapp_outbox%ROWTYPE;
  v_result text := p_result;
  v_conv   uuid;
BEGIN
  IF p_id IS NULL OR p_lease_token IS NULL OR p_result IS NULL
     OR p_result NOT IN ('sent', 'pending', 'dead', 'template_required') THEN
    RAISE EXCEPTION 'invalid_result' USING ERRCODE = '22023';
  END IF;
  IF p_result = 'sent' AND (p_wamid IS NULL OR length(p_wamid) NOT BETWEEN 1 AND 200) THEN
    RAISE EXCEPTION 'invalid_wamid' USING ERRCODE = '22023';
  END IF;
  IF p_result = 'pending' AND p_next_attempt_at IS NULL THEN
    RAISE EXCEPTION 'invalid_next_attempt_at' USING ERRCODE = '22023';
  END IF;

  SELECT o.* INTO v_row
    FROM public.whatsapp_outbox o
   WHERE o.id = p_id AND o.status = 'sending' AND o.lease_token = p_lease_token
     FOR UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  IF v_result = 'pending' AND v_row.attempts >= v_row.max_attempts THEN
    v_result := 'dead';
  END IF;

  UPDATE public.whatsapp_outbox o
     SET status          = v_result,
         lease_token     = NULL,
         lease_until     = NULL,
         next_attempt_at = CASE WHEN v_result = 'pending' THEN greatest(p_next_attempt_at, now()) ELSE o.next_attempt_at END,
         last_error_code = CASE WHEN v_result = 'sent' THEN o.last_error_code ELSE coalesce(left(p_error_code, 50), o.last_error_code) END,
         last_error      = CASE WHEN v_result = 'sent' THEN o.last_error ELSE coalesce(left(p_error, 500), o.last_error) END,
         sent_wamid      = CASE WHEN v_result = 'sent' THEN p_wamid ELSE o.sent_wamid END,
         sent_at         = CASE WHEN v_result = 'sent' THEN now() ELSE o.sent_at END,
         updated_at      = now()
   WHERE o.id = p_id AND o.status = 'sending' AND o.lease_token = p_lease_token;

  IF v_result = 'sent' THEN
    SELECT c.id INTO v_conv
      FROM public.whatsapp_conversations c
     WHERE c.account_id = v_row.account_id
       AND ((v_row.to_wa_id IS NOT NULL AND c.contact_key = v_row.to_wa_id)
         OR (v_row.to_user_id IS NOT NULL AND c.user_id = v_row.to_user_id))
     ORDER BY coalesce(v_row.to_wa_id IS NOT NULL AND c.contact_key = v_row.to_wa_id, false) DESC, c.created_at, c.id
     LIMIT 1;

    INSERT INTO public.whatsapp_messages AS m
           (tenant_id, account_id, conversation_id, outbox_id, wamid, direction, wa_id, user_id, kind, body, payload,
            status, status_rank, status_at, provider_ts)
    VALUES (v_row.tenant_id, v_row.account_id, v_conv, v_row.id, p_wamid, 'out', v_row.to_wa_id, v_row.to_user_id, v_row.kind,
            CASE WHEN v_row.kind = 'text' THEN left(v_row.payload ->> 'body', 4096) END, v_row.payload,
            'sent', 1, now(), now())
    ON CONFLICT (wamid) DO UPDATE
       SET outbox_id       = EXCLUDED.outbox_id,
           kind            = EXCLUDED.kind,
           body            = EXCLUDED.body,
           payload         = EXCLUDED.payload,
           conversation_id = COALESCE(m.conversation_id, EXCLUDED.conversation_id),
           wa_id           = COALESCE(m.wa_id, EXCLUDED.wa_id),
           user_id         = COALESCE(m.user_id, EXCLUDED.user_id)
     WHERE m.kind = 'status_only' AND m.account_id = EXCLUDED.account_id;   -- placeholder: conserva su estado
  END IF;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.whatsapp_outbox_finish(uuid, uuid, text, text, text, text, timestamptz) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.whatsapp_outbox_finish(uuid, uuid, text, text, text, text, timestamptz) TO service_role;

-- 4. columnas e indices (los indices sobre columnas borradas caen con ellas; se nombran por claridad)
DROP INDEX IF EXISTS public.ix_wa_msgs_bot_pending;
DROP INDEX IF EXISTS public.ix_wa_outbox_customer;
DROP INDEX IF EXISTS public.ix_customers_norm_phone;
ALTER TABLE public.whatsapp_messages DROP COLUMN IF EXISTS bot_processed_at;
ALTER TABLE public.whatsapp_outbox   DROP COLUMN IF EXISTS customer_id;
ALTER TABLE public.whatsapp_outbox   DROP COLUMN IF EXISTS category;

-- 5. tablas (policies, indices y constraints caen con ellas)
DROP TABLE IF EXISTS public.whatsapp_consents;   -- arrastra trg_whatsapp_consents_guard e ix_wa_consents_uid
DROP TABLE IF EXISTS public.whatsapp_templates;
DROP FUNCTION IF EXISTS public.fn_whatsapp_consents_guard();

-- 6. verificacion
DO $down2a_verify$
DECLARE
  v_n   int;
  v_oid oid;
BEGIN
  IF to_regclass('public.whatsapp_consents') IS NOT NULL OR to_regclass('public.whatsapp_templates') IS NOT NULL THEN
    RAISE EXCEPTION 'WA2A DOWN VERIFY FAIL: siguen existiendo whatsapp_consents / whatsapp_templates';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'public'
                AND ((table_name = 'whatsapp_outbox' AND column_name IN ('customer_id', 'category'))
                  OR (table_name = 'whatsapp_messages' AND column_name = 'bot_processed_at'))) THEN
    RAISE EXCEPTION 'WA2A DOWN VERIFY FAIL: quedan columnas de 2a en whatsapp_outbox / whatsapp_messages';
  END IF;
  IF to_regclass('public.ix_customers_norm_phone') IS NOT NULL THEN
    RAISE EXCEPTION 'WA2A DOWN VERIFY FAIL: sigue existiendo ix_customers_norm_phone';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.orders'::regclass AND tgname = 'trg_whatsapp_order_status') THEN
    RAISE EXCEPTION 'WA2A DOWN VERIFY FAIL: sigue existiendo trg_whatsapp_order_status';
  END IF;

  SELECT count(*) INTO v_n
    FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
   WHERE ns.nspname = 'public'
     AND p.proname IN ('whatsapp_consent_current', 'whatsapp_record_consent', 'set_customer_whatsapp_consent',
                       'list_whatsapp_templates', 'upsert_whatsapp_template', 'whatsapp_bot_claim_inbound',
                       'whatsapp_bot_mark_prompted', 'fn_whatsapp_order_status', 'fn_whatsapp_consents_guard');
  IF v_n <> 0 THEN
    RAISE EXCEPTION 'WA2A DOWN VERIFY FAIL: siguen existiendo % funcion(es) de 2a', v_n;
  END IF;

  -- Etapa 1 restaurada: una firma por RPC, la exacta, con EXECUTE solo para service_role
  FOREACH v_oid IN ARRAY ARRAY[
      to_regprocedure('public.whatsapp_enqueue_outbound(uuid,text,text,text,text,jsonb,uuid,text)'),
      to_regprocedure('public.whatsapp_outbox_claim(integer,integer)'),
      to_regprocedure('public.whatsapp_outbox_finish(uuid,uuid,text,text,text,text,timestamptz)')]::oid[]
  LOOP
    IF v_oid IS NULL THEN
      RAISE EXCEPTION 'WA2A DOWN VERIFY FAIL: falta una RPC de Etapa 1 con su firma original';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_proc p, LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                WHERE p.oid = v_oid AND a.grantee = 0)
       OR (EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') AND NOT has_function_privilege('service_role', v_oid, 'EXECUTE'))
       OR (EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') AND has_function_privilege('authenticated', v_oid, 'EXECUTE'))
       OR (EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') AND has_function_privilege('anon', v_oid, 'EXECUTE')) THEN
      RAISE EXCEPTION 'WA2A DOWN VERIFY FAIL: % debe ser ejecutable SOLO por service_role', v_oid::regprocedure;
    END IF;
  END LOOP;
  SELECT count(*) INTO v_n FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
   WHERE ns.nspname = 'public' AND p.proname IN ('whatsapp_enqueue_outbound', 'whatsapp_outbox_claim', 'whatsapp_outbox_finish');
  IF v_n <> 3 THEN
    RAISE EXCEPTION 'WA2A DOWN VERIFY FAIL: debe haber exactamente 3 firmas de enqueue/claim/finish; hay %', v_n;
  END IF;
  IF pg_get_function_result('public.whatsapp_outbox_claim(integer,integer)'::regprocedure) ~ 'consent_ok' THEN
    RAISE EXCEPTION 'WA2A DOWN VERIFY FAIL: whatsapp_outbox_claim sigue devolviendo columnas de 2a';
  END IF;
  IF strpos((SELECT prosrc FROM pg_proc WHERE oid = 'public.whatsapp_outbox_finish(uuid,uuid,text,text,text,text,timestamptz)'::regprocedure),
            'p_result NOT IN (''sent'', ''pending'', ''dead'', ''template_required'')') = 0 THEN
    RAISE EXCEPTION 'WA2A DOWN VERIFY FAIL: whatsapp_outbox_finish no es la version de Etapa 1';
  END IF;
END
$down2a_verify$;

COMMIT;
