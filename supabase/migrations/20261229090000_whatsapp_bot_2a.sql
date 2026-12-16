-- =============================================================================
-- WhatsApp bot Etapa 2a (change: whatsapp-bot-2a) - consentimientos, plantillas y avisos de estado
--
-- QUE CREA / CAMBIA
--   Tablas (RLS activada):
--     * whatsapp_consents   libro APPEND-ONLY de consentimientos (marketing | utility, opted_in | opted_out,
--                           source chat | staff, evidencia wamid / nota + actor). Sujeto: customer_id, wa_id
--                           y / o user_id (BSUID); customer_id es FK ON DELETE SET NULL (la evidencia sobrevive al
--                           cliente), por eso "algun sujeto" y "opted_in exige cliente" van en el trigger
--                           BEFORE INSERT trg_whatsapp_consents_guard y no en CHECKs. authenticated: SOLO SELECT
--                           via 1 policy (tenant + clientes.view + check_access('clientes','view', vendedor
--                           asignado): scope own ve solo sus clientes; filas sin cliente solo scope all);
--                           service_role: SELECT, INSERT. NADIE tiene UPDATE / DELETE (ni service_role).
--     * whatsapp_templates  una plantilla de Meta por (tenant, event_type). Sin grants para anon/authenticated
--                           (solo via RPCs DEFINER de admin); service_role: SELECT (el sender la lee en el claim).
--   Columnas: whatsapp_outbox.customer_id (FK customers SET NULL) y category (service | utility | marketing,
--     DEFAULT 'service'); whatsapp_messages.bot_processed_at (claim idempotente del bot).
--   Indices: ix_wa_msgs_bot_pending, ix_wa_outbox_customer, ix_customers_norm_phone (match por telefono).
--   RPCs (SECURITY INVOKER, search_path fijo, EXECUTE SOLO service_role):
--     * whatsapp_consent_current(p_tenant_id, p_customer_id, p_wa_id, p_category, p_user_id DEFAULT NULL)
--         -> text (ultima fila por cliente, wa_id O user_id)
--     * whatsapp_record_consent(p_tenant_id, p_customer_id, p_wa_id, p_category, p_status, p_wamid,
--         p_user_id DEFAULT NULL) -> boolean
--     * whatsapp_bot_claim_inbound(p_tenant_id, p_wamids)    -> filas reclamadas (con user_id; vincula cliente unico)
--     * whatsapp_bot_mark_prompted(p_conversation_id)        -> void
--     * whatsapp_enqueue_outbound(... 8 de Etapa 1 ..., p_customer_id, p_category)   DROP 8-arg + CREATE 10-arg
--     * whatsapp_outbox_claim(p_limit, p_lease_seconds)       DROP + CREATE: + event_type, category, template, consent_ok
--     * whatsapp_outbox_finish(...)                           REPLACE: acepta p_result = 'cancelled'
--   RPCs DEFINER para el panel (EXECUTE SOLO authenticated):
--     * set_customer_whatsapp_consent(p_customer_id, p_category, p_status, p_note) -> jsonb
--     * list_whatsapp_templates() -> SETOF jsonb / upsert_whatsapp_template(p_event_type, p_name, p_language,
--       p_param_keys, p_enabled) -> jsonb   (solo admin)
--   Trigger: trg_whatsapp_order_status AFTER UPDATE OF status ON orders, WHEN channel = 'whatsapp' y el estado
--     cambio a Approved | In Preparation | Delivered | Cancelled. fn_whatsapp_order_status es DEFINER, sin EXECUTE
--     para nadie, SET lock_timeout = '2s', y TODO su cuerpo va en BEGIN ... EXCEPTION WHEN OTHERS -> RAISE
--     WARNING: un fallo (o una espera de lock, 55P03) del aviso NUNCA revierte el cambio de estado del pedido.
--
-- INERTE EN PRODUCCION mientras whatsapp_accounts.enabled = false: el trigger sale antes de encolar y
--   whatsapp_enqueue_outbound devuelve 'disabled' sin escribir. Las plantillas nacen enabled = false.
--
-- ROLLBACK: supabase/rollback/20261229090000_whatsapp_bot_2a.down.sql (restaura enqueue/claim/finish de Etapa 1).
--   Debe correrse ANTES que el rollback de Etapa 1 (cuya guarda aborta si existen estas funciones).
--
-- AUTOVERIFICACION (cualquier fallo => RAISE EXCEPTION => rollback total)
--   A. catalogo: tablas, RLS, policy exacta, ACLs (sin UPDATE/DELETE en consents para nadie), columnas,
--      indices, firmas, prosecdef, search_path, EXECUTE por rol, trigger + WHEN, cuerpo del trigger con EXCEPTION.
--   B. comportamiento (centinela ZZ001, todo se deshace): consent_current (ultima gana, opt-out por wa_id),
--      record idempotente, CHECKs 23514, UPDATE/DELETE 42501, enqueue no_consent / disabled / 8-arg, claim
--      (template, consent_ok que cambia tras BAJA), finish cancelled, trigger (aprobar, tienda, replay,
--      cuenta disabled, opted_out, fallo forzado, sin destinatario), claim_inbound (reintento 0, match unico,
--      telefono ambiguo, otro tenant, contacto solo-BSUID), RLS + EXECUTE (vendedor scope own), RPC de staff
--      (tenant ajeno, nota, permiso) y plantillas (no admin, nombre invalido, claves repetidas), borrar cliente
--      conserva la evidencia. Los bloques que exigen usuarios reales (pedidos T, staff U, vendedor R10) se
--      omiten SOLO si no hay privilegio sobre auth.users. Marca: set_config('wa2a.behavior', 'ran' | 'skipped: ...').
--
-- Requiere: 20261228090000_whatsapp_core.sql, normalize_sv_phone (20261217090000), assert_internal_user
--   (20261129090000), has_permission / check_access (20260318000000), get_auth_roles, tenants.name.
-- =============================================================================

BEGIN;

SET LOCAL lock_timeout = '3s';

-- >>> IMPLEMENTACION

-- -----------------------------------------------------------------------------
-- 1. Tablas nuevas
--    created_at usa clock_timestamp(): dos cambios en la MISMA transaccion (p. ej. staff opt-in y luego
--    opt-out) deben quedar ordenados; con now() empatarian y "la ultima gana" seria aleatorio.
-- -----------------------------------------------------------------------------
--    customer_id ON DELETE SET NULL: borrar un cliente NO borra la evidencia (wa_id / user_id / nota quedan).
--    Por eso "sujeto obligatorio" y "opt-in exige cliente" se validan SOLO al insertar (trigger
--    trg_whatsapp_consents_guard, 23514): como CHECK, el SET NULL de la FK los violaria y el borrado fallaria.
--    user_id = BSUID: un contacto sin telefono (BSUID-only) tambien puede darse de baja.
CREATE TABLE public.whatsapp_consents (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid        NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  customer_id    uuid        REFERENCES public.customers(id) ON DELETE SET NULL,
  wa_id          text        CHECK (wa_id ~ '^[0-9]{6,20}$'),
  user_id        text        CHECK (length(user_id) BETWEEN 1 AND 200 AND user_id !~ '[[:space:]]'),
  category       text        NOT NULL CHECK (category IN ('marketing', 'utility')),
  status         text        NOT NULL CHECK (status IN ('opted_in', 'opted_out')),
  source         text        NOT NULL CHECK (source IN ('chat', 'staff')),
  evidence_wamid text        CHECK (length(evidence_wamid) BETWEEN 1 AND 200),
  note           text        CHECK (length(note) BETWEEN 3 AND 500),
  actor          uuid,                                             -- auth.uid() del staff
  created_at     timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT whatsapp_consents_evidence_chk CHECK ((source = 'chat'  AND evidence_wamid IS NOT NULL)
                                                OR (source = 'staff' AND note IS NOT NULL AND actor IS NOT NULL))
);
CREATE UNIQUE INDEX ux_wa_consents_evidence ON public.whatsapp_consents (tenant_id, evidence_wamid, category)
  WHERE evidence_wamid IS NOT NULL;
CREATE INDEX ix_wa_consents_cust ON public.whatsapp_consents (tenant_id, customer_id, category, created_at DESC);
CREATE INDEX ix_wa_consents_waid ON public.whatsapp_consents (tenant_id, wa_id, category, created_at DESC);
CREATE INDEX ix_wa_consents_uid  ON public.whatsapp_consents (tenant_id, user_id, category, created_at DESC)
  WHERE user_id IS NOT NULL;

CREATE FUNCTION public.fn_whatsapp_consents_guard()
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

CREATE TRIGGER trg_whatsapp_consents_guard
  BEFORE INSERT ON public.whatsapp_consents
  FOR EACH ROW EXECUTE FUNCTION public.fn_whatsapp_consents_guard();

CREATE TABLE public.whatsapp_templates (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid        NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  event_type    text        NOT NULL CHECK (event_type IN ('order_status', 'repurchase_reminder')),
  template_name text        NOT NULL CHECK (template_name ~ '^[a-z0-9_]+$' AND length(template_name) <= 512),   -- regex de PG: repeticion max 255
  language_code text        NOT NULL DEFAULT 'es' CHECK (language_code ~ '^[a-z]{2}(_[A-Z]{2})?$'),
  category      text        NOT NULL CHECK (category IN ('utility', 'marketing')),
  param_keys    text[]      NOT NULL CHECK (cardinality(param_keys) BETWEEN 1 AND 10),
  enabled       boolean     NOT NULL DEFAULT false,
  updated_by    uuid,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT whatsapp_templates_tenant_event_key UNIQUE (tenant_id, event_type),
  -- sin claves repetidas: cada allowlist tiene <= 3 claves, asi que > 3 implica repeticion y basta comparar
  -- por pares las 3 primeras (un CHECK no admite subconsultas)
  CONSTRAINT whatsapp_templates_param_keys_distinct_chk CHECK (
        cardinality(param_keys) <= 3
    AND (cardinality(param_keys) < 2 OR param_keys[1] <> param_keys[2])
    AND (cardinality(param_keys) < 3 OR (param_keys[1] <> param_keys[3] AND param_keys[2] <> param_keys[3]))),
  CONSTRAINT whatsapp_templates_event_params_chk CHECK (
       (event_type = 'order_status' AND category = 'utility'
        AND param_keys <@ ARRAY['business_name', 'order_number', 'status_label']::text[])
    OR (event_type = 'repurchase_reminder' AND category = 'marketing'
        AND param_keys <@ ARRAY['customer_name', 'business_name']::text[]))
);

-- -----------------------------------------------------------------------------
-- 2. Columnas e indices sobre tablas existentes
-- -----------------------------------------------------------------------------
ALTER TABLE public.whatsapp_outbox
  ADD COLUMN customer_id uuid REFERENCES public.customers(id) ON DELETE SET NULL,
  ADD COLUMN category    text NOT NULL DEFAULT 'service'
    CONSTRAINT whatsapp_outbox_category_check CHECK (category IN ('service', 'utility', 'marketing'));
CREATE INDEX ix_wa_outbox_customer ON public.whatsapp_outbox (customer_id) WHERE customer_id IS NOT NULL;   -- FK desde customers

ALTER TABLE public.whatsapp_messages ADD COLUMN bot_processed_at timestamptz;
CREATE INDEX ix_wa_msgs_bot_pending ON public.whatsapp_messages (tenant_id, wamid)
  WHERE direction = 'in' AND bot_processed_at IS NULL;

CREATE INDEX IF NOT EXISTS ix_customers_norm_phone ON public.customers (tenant_id, public.normalize_sv_phone(phone));

-- -----------------------------------------------------------------------------
-- 3. RLS y privilegios
-- -----------------------------------------------------------------------------
ALTER TABLE public.whatsapp_consents  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_templates ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.whatsapp_consents, public.whatsapp_templates FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT         ON TABLE public.whatsapp_consents  TO authenticated;
GRANT SELECT, INSERT ON TABLE public.whatsapp_consents  TO service_role;
GRANT SELECT         ON TABLE public.whatsapp_templates TO service_role;

-- alcance de vendedor (igual que customers): check_access('clientes','view', owner). Una fila sin cliente
-- (o con cliente que el usuario no ve) da owner NULL => check_access solo es true con scope 'all'.
CREATE POLICY whatsapp_consents_select_staff ON public.whatsapp_consents
  FOR SELECT TO authenticated
  USING (tenant_id = public.get_auth_tenant_id()
         AND public.has_permission('clientes', 'view')
         AND public.check_access('clientes', 'view',
               (SELECT cu.assigned_seller_id FROM public.customers cu WHERE cu.id = whatsapp_consents.customer_id)));

-- -----------------------------------------------------------------------------
-- 4. Consentimientos
-- -----------------------------------------------------------------------------
-- estado vigente: la fila mas reciente del cliente O del wa_id O del BSUID (user_id) para esa categoria
-- (NULL = sin registro). Un opt-out por wa_id / BSUID (contacto aun sin cliente) aplica al cliente que
-- despues se vincule a ese contacto.
CREATE FUNCTION public.whatsapp_consent_current(p_tenant_id uuid, p_customer_id uuid, p_wa_id text, p_category text,
                                                p_user_id text DEFAULT NULL)
RETURNS text
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  SELECT c.status
    FROM public.whatsapp_consents c
   WHERE c.tenant_id = p_tenant_id
     AND c.category = p_category
     AND ((p_customer_id IS NOT NULL AND c.customer_id = p_customer_id)
       OR (nullif(p_wa_id, '') IS NOT NULL AND c.wa_id = p_wa_id)
       OR (nullif(p_user_id, '') IS NOT NULL AND c.user_id = p_user_id))
   ORDER BY c.created_at DESC, c.id DESC
   LIMIT 1
$$;

REVOKE ALL ON FUNCTION public.whatsapp_consent_current(uuid, uuid, text, text, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.whatsapp_consent_current(uuid, uuid, text, text, text) TO service_role;

-- consentimiento desde el chat (BAJA / SI). Idempotente por (tenant, wamid, categoria): true = fila nueva.
CREATE FUNCTION public.whatsapp_record_consent(
  p_tenant_id   uuid,
  p_customer_id uuid,
  p_wa_id       text,
  p_category    text,
  p_status      text,
  p_wamid       text,
  p_user_id     text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_id uuid;
BEGIN
  IF p_tenant_id IS NULL THEN
    RAISE EXCEPTION 'invalid_tenant' USING ERRCODE = '22023';
  END IF;
  IF p_customer_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.customers c WHERE c.id = p_customer_id AND c.tenant_id = p_tenant_id) THEN
    RAISE EXCEPTION 'customer_not_in_tenant' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.whatsapp_consents (tenant_id, customer_id, wa_id, user_id, category, status, source, evidence_wamid)
  VALUES (p_tenant_id, p_customer_id, nullif(p_wa_id, ''), nullif(p_user_id, ''), p_category, p_status, 'chat', nullif(p_wamid, ''))
  ON CONFLICT (tenant_id, evidence_wamid, category) WHERE evidence_wamid IS NOT NULL DO NOTHING
  RETURNING id INTO v_id;

  RETURN v_id IS NOT NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.whatsapp_record_consent(uuid, uuid, text, text, text, text, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.whatsapp_record_consent(uuid, uuid, text, text, text, text, text) TO service_role;

-- consentimiento cargado por el staff desde el perfil del cliente (con nota obligatoria y actor).
CREATE FUNCTION public.set_customer_whatsapp_consent(p_customer_id uuid, p_category text, p_status text, p_note text)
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

-- -----------------------------------------------------------------------------
-- 5. Plantillas (solo admin; category se deriva del event_type)
--    coalesce(... = ANY(get_auth_roles()), false): con roles NULL la comparacion da NULL y NOT NULL no
--    entraria al IF (dejaria pasar). Se fuerza a false.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.list_whatsapp_templates()
RETURNS SETOF jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tenant uuid;
BEGIN
  v_tenant := public.assert_internal_user();
  IF NOT coalesce('admin' = ANY (public.get_auth_roles()), false) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT jsonb_build_object('id', t.id, 'event_type', t.event_type, 'template_name', t.template_name,
                            'language_code', t.language_code, 'category', t.category,
                            'param_keys', to_jsonb(t.param_keys), 'enabled', t.enabled, 'updated_at', t.updated_at)
    FROM public.whatsapp_templates t
   WHERE t.tenant_id = v_tenant
   ORDER BY t.event_type;
END;
$$;

REVOKE ALL ON FUNCTION public.list_whatsapp_templates() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.list_whatsapp_templates() TO authenticated;

CREATE FUNCTION public.upsert_whatsapp_template(
  p_event_type text,
  p_name       text,
  p_language   text,
  p_param_keys text[],
  p_enabled    boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tenant uuid;
  v_cat    text;
  v_row    public.whatsapp_templates%ROWTYPE;
BEGIN
  v_tenant := public.assert_internal_user();
  IF NOT coalesce('admin' = ANY (public.get_auth_roles()), false) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  v_cat := CASE p_event_type WHEN 'order_status' THEN 'utility' WHEN 'repurchase_reminder' THEN 'marketing' END;
  IF v_cat IS NULL THEN
    RAISE EXCEPTION 'invalid_event_type' USING ERRCODE = '22023';
  END IF;

  -- nombre / idioma / claves invalidos => CHECK 23514 (la UI lo traduce)
  INSERT INTO public.whatsapp_templates AS t
         (tenant_id, event_type, template_name, language_code, category, param_keys, enabled, updated_by, updated_at)
  VALUES (v_tenant, p_event_type, btrim(coalesce(p_name, '')), coalesce(nullif(btrim(p_language), ''), 'es'), v_cat,
          coalesce(p_param_keys, ARRAY[]::text[]), coalesce(p_enabled, false), auth.uid(), now())
  ON CONFLICT (tenant_id, event_type) DO UPDATE
     SET template_name = EXCLUDED.template_name,
         language_code = EXCLUDED.language_code,
         param_keys    = EXCLUDED.param_keys,
         enabled       = EXCLUDED.enabled,
         updated_by    = EXCLUDED.updated_by,
         updated_at    = now()
  RETURNING t.* INTO v_row;

  RETURN jsonb_build_object('id', v_row.id, 'event_type', v_row.event_type, 'template_name', v_row.template_name,
                            'language_code', v_row.language_code, 'category', v_row.category,
                            'param_keys', to_jsonb(v_row.param_keys), 'enabled', v_row.enabled,
                            'updated_at', v_row.updated_at);
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_whatsapp_template(text, text, text, text[], boolean) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.upsert_whatsapp_template(text, text, text, text[], boolean) TO authenticated;

-- -----------------------------------------------------------------------------
-- 6. whatsapp_enqueue_outbound: DROP 8-arg + CREATE 10-arg (con dos firmas una llamada de 8 args seria
--    ambigua). Los 8 primeros args y sus defaults son los de Etapa 1: llamadas viejas siguen funcionando.
--    Consentimiento: marketing exige opted_in vigente; utility se bloquea solo con opted_out; service libre.
-- -----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.whatsapp_enqueue_outbound(uuid, text, text, text, text, jsonb, uuid, text);

CREATE FUNCTION public.whatsapp_enqueue_outbound(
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

-- -----------------------------------------------------------------------------
-- 7. whatsapp_outbox_claim: DROP + CREATE (cambia el tipo de retorno). Mismo cuerpo que Etapa 1 +
--    event_type, category, template (plantilla ENABLED del tenant para ese evento, o NULL) y consent_ok
--    evaluado AL RECLAMAR (un BAJA posterior al encolado cancela el envio).
-- -----------------------------------------------------------------------------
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

-- -----------------------------------------------------------------------------
-- 8. whatsapp_outbox_finish: igual a Etapa 1 + p_result 'cancelled' (sin consentimiento al reclamar):
--    status cancelled, codigo/error guardados, lease limpio. La CHECK de status de Etapa 1 ya lo permite.
-- -----------------------------------------------------------------------------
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
     OR p_result NOT IN ('sent', 'pending', 'dead', 'template_required', 'cancelled') THEN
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

-- -----------------------------------------------------------------------------
-- 9. Bot: claim idempotente de entrantes + marca de pregunta de opt-in
--    (a) vincula cada conversacion SIN cliente de esos mensajes cuando EXACTAMENTE un cliente vivo del tenant
--        tiene normalize_sv_phone(phone) = wa_id (0 o 2+ => queda NULL; BSUID-only nunca se vincula).
--    (b) UPDATE ... WHERE bot_processed_at IS NULL RETURNING: un reintento de Meta (o un segundo worker que
--        espera el lock y re-evalua el WHERE) recibe 0 filas. Solo entrantes kind 'text' de ESE tenant.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.whatsapp_bot_claim_inbound(p_tenant_id uuid, p_wamids text[])
RETURNS TABLE(message_id uuid, wamid text, wa_id text, user_id text, body text, conversation_id uuid, customer_id uuid,
              conversation_state jsonb, has_consent_rows boolean)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  v_wamids text[];
BEGIN
  IF p_tenant_id IS NULL THEN
    RAISE EXCEPTION 'invalid_tenant' USING ERRCODE = '22023';
  END IF;
  SELECT array_agg(DISTINCT x) INTO v_wamids FROM unnest(p_wamids) AS x WHERE x IS NOT NULL AND x <> '';
  IF coalesce(cardinality(v_wamids), 0) = 0 THEN
    RETURN;
  END IF;
  IF cardinality(v_wamids) > 50 THEN
    RAISE EXCEPTION 'too_many_wamids' USING ERRCODE = '22023';
  END IF;

  UPDATE public.whatsapp_conversations c
     SET customer_id = m.cid,
         updated_at  = now()
    FROM (SELECT cv.id AS conv_id, (array_agg(cu.id))[1] AS cid
            FROM public.whatsapp_conversations cv
            JOIN public.customers cu
              ON cu.tenant_id = cv.tenant_id
             AND cu.deleted_at IS NULL
             AND public.normalize_sv_phone(cu.phone) = cv.wa_id
           WHERE cv.tenant_id = p_tenant_id
             AND cv.customer_id IS NULL
             AND cv.wa_id IS NOT NULL
             AND cv.id IN (SELECT msg.conversation_id
                             FROM public.whatsapp_messages msg
                            WHERE msg.tenant_id = p_tenant_id AND msg.wamid = ANY (v_wamids) AND msg.direction = 'in')
           GROUP BY cv.id
          HAVING count(*) = 1) m
   WHERE c.id = m.conv_id
     AND c.customer_id IS NULL;

  RETURN QUERY
  WITH claimed AS (
    UPDATE public.whatsapp_messages mm
       SET bot_processed_at = now()
     WHERE mm.tenant_id = p_tenant_id
       AND mm.wamid = ANY (v_wamids)
       AND mm.direction = 'in'
       AND mm.kind = 'text'
       AND mm.bot_processed_at IS NULL
    RETURNING mm.id AS rid, mm.wamid AS rwamid, mm.wa_id AS rwa, mm.user_id AS ruid, mm.body AS rbody,
              mm.conversation_id AS rconv, mm.created_at AS rcreated
  )
  SELECT cl.rid, cl.rwamid, cl.rwa, cl.ruid, cl.rbody, cl.rconv, cv.customer_id, coalesce(cv.state, '{}'::jsonb),
         EXISTS (SELECT 1
                   FROM public.whatsapp_consents k
                  WHERE k.tenant_id = p_tenant_id
                    AND ((cv.customer_id IS NOT NULL AND k.customer_id = cv.customer_id)
                      OR (cl.rwa IS NOT NULL AND k.wa_id = cl.rwa)
                      OR (cl.ruid IS NOT NULL AND k.user_id = cl.ruid)))
    FROM claimed cl
    LEFT JOIN public.whatsapp_conversations cv ON cv.id = cl.rconv
   ORDER BY cl.rcreated, cl.rid;
END;
$$;

REVOKE ALL ON FUNCTION public.whatsapp_bot_claim_inbound(uuid, text[]) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.whatsapp_bot_claim_inbound(uuid, text[]) TO service_role;

CREATE FUNCTION public.whatsapp_bot_mark_prompted(p_conversation_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE public.whatsapp_conversations c
     SET state      = coalesce(c.state, '{}'::jsonb) || jsonb_build_object('consent_prompt_at', now()),
         updated_at = now()
   WHERE c.id = p_conversation_id;
END;
$$;

REVOKE ALL ON FUNCTION public.whatsapp_bot_mark_prompted(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.whatsapp_bot_mark_prompted(uuid) TO service_role;

-- -----------------------------------------------------------------------------
-- 10. Aviso de cambio de estado de pedidos WhatsApp (patron de fn_notificar_pedido_web, 20261215090000)
--     Destinatario: wa_id (o BSUID) de la conversacion mas reciente del cliente; si no hay, el telefono
--     normalizado del cliente; si nada, no se encola. Consentimiento utility: lo decide el enqueue.
--     Sin rejection_reason en el texto. Cualquier error => WARNING (sin telefono) y el UPDATE sigue.
--     lock_timeout 2s: si el outbox / conversaciones estan bloqueados, 55P03 cae en WHEN OTHERS y el pedido
--     se actualiza sin aviso en vez de quedar esperando.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.fn_whatsapp_order_status()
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

CREATE TRIGGER trg_whatsapp_order_status
  AFTER UPDATE OF status ON public.orders
  FOR EACH ROW
  WHEN (NEW.channel = 'whatsapp'
        AND NEW.status IS DISTINCT FROM OLD.status
        AND NEW.status IN ('Approved', 'In Preparation', 'Delivered', 'Cancelled'))
  EXECUTE FUNCTION public.fn_whatsapp_order_status();

-- >>> AUTOVERIFICACION

-- -----------------------------------------------------------------------------
-- AUTOVERIFICACION A: catalogo
-- -----------------------------------------------------------------------------
DO $verify_catalog_2a$
DECLARE
  r      record;
  v_rel  regclass;
  v_oid  oid;
  v_n    int;
  v_def  text;
  v_src  text;
  v_cfg  text;
BEGIN
  -- ---------------------------------------------------------------- tablas, RLS, FK a tenants, vacias
  FOREACH v_def IN ARRAY ARRAY['whatsapp_consents', 'whatsapp_templates'] LOOP
    v_rel := to_regclass('public.' || v_def);
    IF v_rel IS NULL THEN
      RAISE EXCEPTION 'WA2A VERIFY FAIL: falta la tabla public.%', v_def;
    END IF;
    IF NOT (SELECT c.relrowsecurity FROM pg_class c WHERE c.oid = v_rel) THEN
      RAISE EXCEPTION 'WA2A VERIFY FAIL: % sin RLS', v_def;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint c
                    WHERE c.conrelid = v_rel AND c.contype = 'f' AND c.confrelid = 'public.tenants'::regclass
                      AND c.confdeltype = 'c') THEN
      RAISE EXCEPTION 'WA2A VERIFY FAIL: % sin FK tenant_id -> tenants ON DELETE CASCADE', v_def;
    END IF;
    SELECT count(*) INTO v_n
      FROM pg_class c, LATERAL aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
     WHERE c.oid = v_rel AND a.grantee = 0;
    IF v_n <> 0 THEN
      RAISE EXCEPTION 'WA2A VERIFY FAIL: % tiene privilegios para PUBLIC', v_def;
    END IF;
    EXECUTE format('SELECT count(*) FROM public.%I', v_def) INTO v_n;
    IF v_n <> 0 THEN
      RAISE EXCEPTION 'WA2A VERIFY FAIL: % debe quedar vacia (sin seed)', v_def;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = v_rel AND NOT t.tgisinternal
                  AND t.tgname <> 'trg_whatsapp_consents_guard') THEN
      RAISE EXCEPTION 'WA2A VERIFY FAIL: % no debe tener triggers (salvo el guard de consents)', v_def;
    END IF;
  END LOOP;

  -- guard de consents: BEFORE INSERT por fila (sujeto obligatorio / opt-in exige cliente)
  SELECT pg_get_triggerdef(t.oid) INTO v_def FROM pg_trigger t
   WHERE t.tgrelid = 'public.whatsapp_consents'::regclass AND t.tgname = 'trg_whatsapp_consents_guard' AND NOT t.tgisinternal;
  IF v_def IS NULL OR v_def !~* 'BEFORE INSERT ON (public\.)?whatsapp_consents FOR EACH ROW EXECUTE FUNCTION (public\.)?fn_whatsapp_consents_guard\(\)' THEN
    RAISE EXCEPTION 'WA2A VERIFY FAIL: trg_whatsapp_consents_guard ausente o distinto: %', coalesce(v_def, 'NULL');
  END IF;

  -- policies: consents exactamente 1 (SELECT, authenticated, tenant + clientes.view); templates ninguna
  SELECT count(*) INTO v_n FROM pg_policies WHERE schemaname = 'public' AND tablename = 'whatsapp_consents';
  SELECT coalesce(qual, '') || ' ## ' || cmd || ' ## ' || permissive || ' ## ' || array_to_string(roles, ',')
         || ' ## ' || coalesce(with_check, '')
    INTO v_def
    FROM pg_policies WHERE schemaname = 'public' AND tablename = 'whatsapp_consents' AND policyname = 'whatsapp_consents_select_staff';
  IF v_n <> 1 OR v_def IS NULL
     OR v_def !~* 'tenant_id = (public\.)?get_auth_tenant_id\(\)'
     OR v_def !~* 'has_permission\(''clientes''(::text)?,\s*''view''(::text)?\)'
     OR v_def !~* 'check_access\(''clientes''(::text)?,\s*''view''(::text)?,\s*\(\s*SELECT cu\.assigned_seller_id'
     OR v_def ~* '\mOR\M'
     OR v_def NOT ILIKE '%## SELECT ## PERMISSIVE ## authenticated ## ' THEN
    RAISE EXCEPTION 'WA2A VERIFY FAIL: whatsapp_consents debe tener exactamente 1 policy SELECT (tenant + clientes.view); hay % / %',
      v_n, coalesce(v_def, 'NULL');
  END IF;
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'whatsapp_templates') THEN
    RAISE EXCEPTION 'WA2A VERIFY FAIL: whatsapp_templates no debe tener policies (solo RPCs de admin)';
  END IF;

  -- ACLs de tablas
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    IF has_table_privilege('anon', 'public.whatsapp_consents', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
       OR has_table_privilege('anon', 'public.whatsapp_templates', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
       OR has_any_column_privilege('anon', 'public.whatsapp_consents', 'SELECT,INSERT,UPDATE,REFERENCES')
       OR has_any_column_privilege('anon', 'public.whatsapp_templates', 'SELECT,INSERT,UPDATE,REFERENCES') THEN
      RAISE EXCEPTION 'WA2A VERIFY FAIL: anon no debe tener privilegios sobre consents / templates';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    IF NOT has_table_privilege('authenticated', 'public.whatsapp_consents', 'SELECT')
       OR has_table_privilege('authenticated', 'public.whatsapp_consents', 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
       OR has_any_column_privilege('authenticated', 'public.whatsapp_consents', 'INSERT,UPDATE,REFERENCES')
       OR has_table_privilege('authenticated', 'public.whatsapp_templates', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
       OR has_any_column_privilege('authenticated', 'public.whatsapp_templates', 'SELECT,INSERT,UPDATE,REFERENCES') THEN
      RAISE EXCEPTION 'WA2A VERIFY FAIL: authenticated: SOLO SELECT en consents y NADA en templates';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    IF NOT has_table_privilege('service_role', 'public.whatsapp_consents', 'SELECT')
       OR NOT has_table_privilege('service_role', 'public.whatsapp_consents', 'INSERT')
       OR has_table_privilege('service_role', 'public.whatsapp_consents', 'UPDATE,DELETE,TRUNCATE,TRIGGER')
       OR has_any_column_privilege('service_role', 'public.whatsapp_consents', 'UPDATE')
       OR NOT has_table_privilege('service_role', 'public.whatsapp_templates', 'SELECT')
       OR has_table_privilege('service_role', 'public.whatsapp_templates', 'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER') THEN
      RAISE EXCEPTION 'WA2A VERIFY FAIL: service_role: consents SELECT+INSERT (sin UPDATE/DELETE), templates SOLO SELECT';
    END IF;
  END IF;

  -- ---------------------------------------------------------------- columnas nuevas
  FOR r IN SELECT * FROM (VALUES
      ('whatsapp_outbox',   'customer_id',      'uuid',                     false),
      ('whatsapp_outbox',   'category',         'text',                     true),
      ('whatsapp_messages', 'bot_processed_at', 'timestamp with time zone', false),
      ('whatsapp_consents', 'created_at',       'timestamp with time zone', true),
      ('whatsapp_consents', 'user_id',          'text',                     false),
      ('whatsapp_templates','param_keys',       'ARRAY',                    true)
    ) AS t(tbl, col, typ, req)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns ic
                    WHERE ic.table_schema = 'public' AND ic.table_name = r.tbl AND ic.column_name = r.col
                      AND ic.data_type = r.typ AND (ic.is_nullable = 'NO') = r.req) THEN
      RAISE EXCEPTION 'WA2A VERIFY FAIL: columna %.% (% / not null %) ausente o distinta', r.tbl, r.col, r.typ, r.req;
    END IF;
  END LOOP;
  IF (SELECT pg_get_expr(d.adbin, d.adrelid) FROM pg_attrdef d JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
       WHERE d.adrelid = 'public.whatsapp_outbox'::regclass AND a.attname = 'category') IS DISTINCT FROM '''service''::text' THEN
    RAISE EXCEPTION 'WA2A VERIFY FAIL: whatsapp_outbox.category debe tener DEFAULT ''service''';
  END IF;
  IF (SELECT pg_get_expr(d.adbin, d.adrelid) FROM pg_attrdef d JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
       WHERE d.adrelid = 'public.whatsapp_consents'::regclass AND a.attname = 'created_at') IS DISTINCT FROM 'clock_timestamp()' THEN
    RAISE EXCEPTION 'WA2A VERIFY FAIL: whatsapp_consents.created_at debe tener DEFAULT clock_timestamp()';
  END IF;

  -- constraints con nombre
  FOR r IN SELECT * FROM (VALUES
      ('whatsapp_consents',  'whatsapp_consents_evidence_chk',      'c'),
      ('whatsapp_templates', 'whatsapp_templates_tenant_event_key', 'u'),
      ('whatsapp_templates', 'whatsapp_templates_event_params_chk', 'c'),
      ('whatsapp_templates', 'whatsapp_templates_param_keys_distinct_chk', 'c'),
      ('whatsapp_outbox',    'whatsapp_outbox_category_check',      'c')
    ) AS t(tbl, con, typ)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint c
                    WHERE c.conrelid = ('public.' || r.tbl)::regclass AND c.conname = r.con AND c.contype = r.typ::"char") THEN
      RAISE EXCEPTION 'WA2A VERIFY FAIL: falta la constraint % en %', r.con, r.tbl;
    END IF;
  END LOOP;
  -- FK nuevas a customers
  IF NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conrelid = 'public.whatsapp_outbox'::regclass AND c.contype = 'f'
                    AND c.confrelid = 'public.customers'::regclass AND c.confdeltype = 'n') THEN
    RAISE EXCEPTION 'WA2A VERIFY FAIL: whatsapp_outbox.customer_id debe ser FK a customers ON DELETE SET NULL';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conrelid = 'public.whatsapp_consents'::regclass AND c.contype = 'f'
                    AND c.confrelid = 'public.customers'::regclass AND c.confdeltype = 'n') THEN
    RAISE EXCEPTION 'WA2A VERIFY FAIL: whatsapp_consents.customer_id debe ser FK a customers ON DELETE SET NULL (la evidencia queda)';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conrelid = 'public.whatsapp_consents'::regclass AND c.contype = 'c'
                AND pg_get_constraintdef(c.oid) ~* 'customer_id IS NOT NULL') THEN
    RAISE EXCEPTION 'WA2A VERIFY FAIL: whatsapp_consents no debe tener CHECKs sobre customer_id (el SET NULL de la FK los violaria)';
  END IF;

  -- indices
  FOR r IN SELECT * FROM (VALUES
      ('ux_wa_consents_evidence', true),
      ('ix_wa_consents_cust',     false),
      ('ix_wa_consents_waid',     false),
      ('ix_wa_consents_uid',      false),
      ('ix_wa_msgs_bot_pending',  false),
      ('ix_wa_outbox_customer',   false),
      ('ix_customers_norm_phone', false)
    ) AS t(idx, uniq)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
                    JOIN pg_namespace ns ON ns.oid = c.relnamespace
                   WHERE ns.nspname = 'public' AND c.relname = r.idx AND i.indisunique = r.uniq) THEN
      RAISE EXCEPTION 'WA2A VERIFY FAIL: falta el indice % (unique %)', r.idx, r.uniq;
    END IF;
  END LOOP;

  -- ---------------------------------------------------------------- funciones: firma, DEFINER, search_path, EXECUTE
  FOR r IN SELECT * FROM (VALUES
      ('public.whatsapp_consent_current(uuid,uuid,text,text,text)',                           false, 'service_role'),
      ('public.whatsapp_record_consent(uuid,uuid,text,text,text,text,text)',                  false, 'service_role'),
      ('public.fn_whatsapp_consents_guard()',                                                 false, ''),
      ('public.whatsapp_bot_claim_inbound(uuid,text[])',                                      false, 'service_role'),
      ('public.whatsapp_bot_mark_prompted(uuid)',                                             false, 'service_role'),
      ('public.whatsapp_enqueue_outbound(uuid,text,text,text,text,jsonb,uuid,text,uuid,text)', false, 'service_role'),
      ('public.whatsapp_outbox_claim(integer,integer)',                                       false, 'service_role'),
      ('public.whatsapp_outbox_finish(uuid,uuid,text,text,text,text,timestamptz)',            false, 'service_role'),
      ('public.set_customer_whatsapp_consent(uuid,text,text,text)',                           true,  'authenticated'),
      ('public.list_whatsapp_templates()',                                                    true,  'authenticated'),
      ('public.upsert_whatsapp_template(text,text,text,text[],boolean)',                      true,  'authenticated'),
      ('public.fn_whatsapp_order_status()',                                                   true,  '')
    ) AS t(sig, definer, exec_role)
  LOOP
    v_oid := to_regprocedure(r.sig);
    IF v_oid IS NULL THEN
      RAISE EXCEPTION 'WA2A VERIFY FAIL: falta la funcion %', r.sig;
    END IF;
    IF (SELECT p.prosecdef FROM pg_proc p WHERE p.oid = v_oid) IS DISTINCT FROM r.definer THEN
      RAISE EXCEPTION 'WA2A VERIFY FAIL: % debe ser SECURITY %', r.sig, CASE WHEN r.definer THEN 'DEFINER' ELSE 'INVOKER' END;
    END IF;
    SELECT array_to_string(p.proconfig, ';') INTO v_cfg FROM pg_proc p WHERE p.oid = v_oid;
    IF v_cfg IS NULL OR v_cfg !~ 'search_path=public, pg_temp' THEN
      RAISE EXCEPTION 'WA2A VERIFY FAIL: % sin search_path fijo (public, pg_temp): %', r.sig, coalesce(v_cfg, 'NULL');
    END IF;
    SELECT count(*) INTO v_n
      FROM pg_proc p, LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
     WHERE p.oid = v_oid AND a.grantee = 0;
    IF v_n <> 0 THEN
      RAISE EXCEPTION 'WA2A VERIFY FAIL: % ejecutable por PUBLIC', r.sig;
    END IF;
    FOREACH v_def IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = v_def)
         AND has_function_privilege(v_def, v_oid, 'EXECUTE') IS DISTINCT FROM (v_def = r.exec_role) THEN
        RAISE EXCEPTION 'WA2A VERIFY FAIL: EXECUTE de % sobre % debe ser %', v_def, r.sig, (v_def = r.exec_role);
      END IF;
    END LOOP;
  END LOOP;

  IF (SELECT p.provolatile FROM pg_proc p WHERE p.oid = 'public.whatsapp_consent_current(uuid,uuid,text,text,text)'::regprocedure) <> 's' THEN
    RAISE EXCEPTION 'WA2A VERIFY FAIL: whatsapp_consent_current debe ser STABLE';
  END IF;
  -- el trigger de pedidos no espera locks indefinidamente (55P03 cae en su WHEN OTHERS)
  IF (SELECT array_to_string(p.proconfig, ';') FROM pg_proc p WHERE p.oid = 'public.fn_whatsapp_order_status()'::regprocedure)
     !~ 'lock_timeout=2s' THEN
    RAISE EXCEPTION 'WA2A VERIFY FAIL: fn_whatsapp_order_status debe fijar lock_timeout = 2s';
  END IF;
  -- claim_inbound devuelve user_id (BSUID) para registrar bajas de contactos sin telefono
  IF pg_get_function_result('public.whatsapp_bot_claim_inbound(uuid,text[])'::regprocedure) !~ 'wa_id text, user_id text, body text' THEN
    RAISE EXCEPTION 'WA2A VERIFY FAIL: whatsapp_bot_claim_inbound debe devolver user_id';
  END IF;

  -- una sola firma de enqueue / claim / finish (la de 8 args de Etapa 1 ya no existe)
  FOREACH v_def IN ARRAY ARRAY['whatsapp_enqueue_outbound', 'whatsapp_outbox_claim', 'whatsapp_outbox_finish'] LOOP
    SELECT count(*) INTO v_n FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
     WHERE ns.nspname = 'public' AND p.proname = v_def;
    IF v_n <> 1 THEN
      RAISE EXCEPTION 'WA2A VERIFY FAIL: debe existir exactamente 1 firma de %; hay %', v_def, v_n;
    END IF;
  END LOOP;

  IF pg_get_function_arguments('public.whatsapp_enqueue_outbound(uuid,text,text,text,text,jsonb,uuid,text,uuid,text)'::regprocedure)
     !~ 'p_order_id uuid DEFAULT NULL::uuid, p_to_user_id text DEFAULT NULL::text, p_customer_id uuid DEFAULT NULL::uuid, p_category text DEFAULT ''service''::text$' THEN
    RAISE EXCEPTION 'WA2A VERIFY FAIL: enqueue debe terminar en (p_order_id, p_to_user_id, p_customer_id, p_category DEFAULT service)';
  END IF;
  v_def := pg_get_function_result('public.whatsapp_outbox_claim(integer,integer)'::regprocedure);
  IF v_def !~ 'event_type text' OR v_def !~ 'category text' OR v_def !~ 'template jsonb' OR v_def !~ 'consent_ok boolean'
     OR v_def !~ 'last_inbound_at timestamp with time zone' THEN
    RAISE EXCEPTION 'WA2A VERIFY FAIL: claim debe devolver event_type, category, template, consent_ok: %', v_def;
  END IF;

  -- texto clave
  SELECT p.prosrc INTO v_src FROM pg_proc p WHERE p.oid = 'public.whatsapp_outbox_finish(uuid,uuid,text,text,text,text,timestamptz)'::regprocedure;
  IF strpos(v_src, '''template_required'', ''cancelled''') = 0 THEN
    RAISE EXCEPTION 'WA2A VERIFY FAIL: finish debe aceptar cancelled';
  END IF;
  SELECT p.prosrc INTO v_src FROM pg_proc p WHERE p.oid = 'public.set_customer_whatsapp_consent(uuid,text,text,text)'::regprocedure;
  IF strpos(v_src, 'public.assert_internal_user()') = 0 OR strpos(v_src, 'has_permission(''clientes'', ''edit'')') = 0
     OR strpos(v_src, 'auth.uid()') = 0 THEN
    RAISE EXCEPTION 'WA2A VERIFY FAIL: set_customer_whatsapp_consent sin assert_internal_user / clientes.edit / actor';
  END IF;
  FOREACH v_def IN ARRAY ARRAY['public.list_whatsapp_templates()', 'public.upsert_whatsapp_template(text,text,text,text[],boolean)'] LOOP
    SELECT p.prosrc INTO v_src FROM pg_proc p WHERE p.oid = to_regprocedure(v_def);
    IF strpos(v_src, 'public.assert_internal_user()') = 0
       OR strpos(v_src, 'coalesce(''admin'' = ANY (public.get_auth_roles()), false)') = 0 THEN
      RAISE EXCEPTION 'WA2A VERIFY FAIL: % sin assert_internal_user + chequeo de admin', v_def;
    END IF;
  END LOOP;

  -- ---------------------------------------------------------------- trigger en orders
  SELECT t.oid INTO v_oid FROM pg_trigger t
   WHERE t.tgrelid = 'public.orders'::regclass AND t.tgname = 'trg_whatsapp_order_status' AND NOT t.tgisinternal;
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'WA2A VERIFY FAIL: falta el trigger trg_whatsapp_order_status en orders';
  END IF;
  SELECT pg_get_triggerdef(v_oid) INTO v_def;
  IF v_def !~* 'AFTER UPDATE OF status ON (public\.)?orders FOR EACH ROW'
     OR v_def !~* 'channel\)?(::text)? = ''whatsapp''::'
     OR v_def !~* 'new\.status\)?(::text)? IS DISTINCT FROM \(?old\.status'
     OR v_def !~* 'Approved' OR v_def !~* 'In Preparation' OR v_def !~* 'Delivered' OR v_def !~* 'Cancelled'
     OR v_def !~* 'EXECUTE FUNCTION (public\.)?fn_whatsapp_order_status\(\)' THEN
    RAISE EXCEPTION 'WA2A VERIFY FAIL: definicion del trigger inesperada: %', v_def;
  END IF;
  IF (SELECT t.tgenabled FROM pg_trigger t WHERE t.oid = v_oid) <> 'O' THEN
    RAISE EXCEPTION 'WA2A VERIFY FAIL: trg_whatsapp_order_status debe estar habilitado';
  END IF;
  SELECT p.prosrc INTO v_src FROM pg_proc p WHERE p.oid = 'public.fn_whatsapp_order_status()'::regprocedure;
  IF v_src !~ 'EXCEPTION WHEN OTHERS THEN\s+RAISE WARNING' OR strpos(v_src, 'whatsapp_enqueue_outbound') = 0
     OR strpos(v_src, '''utility''') = 0 OR v_src ~* 'rejection_reason' THEN
    RAISE EXCEPTION 'WA2A VERIFY FAIL: fn_whatsapp_order_status debe envolver todo en EXCEPTION WHEN OTHERS -> RAISE WARNING, encolar utility y no usar rejection_reason';
  END IF;
END
$verify_catalog_2a$;

-- -----------------------------------------------------------------------------
-- AUTOVERIFICACION B: comportamiento (JWT simulados + SET LOCAL ROLE; todo se deshace con ZZ001)
--   Bloques: service_role (v_svc), RLS anon/authenticated (v_rls), staff con usuarios reales en auth.users
--   (v_users: se omite SOLO si falta privilegio para crearlos). Trigger y CHECKs corren siempre (como duenio).
-- -----------------------------------------------------------------------------
DO $verify_behavior_2a$
DECLARE
  c_anon CONSTANT text := '{"role": "anon"}';
  c_svc  CONSTANT text := '{"role": "service_role"}';
  c_enq  CONSTANT text := 'SELECT public.whatsapp_enqueue_outbound(%L::uuid, %L, %L, %L, %L, %L::jsonb, %L::uuid, %L, %L::uuid, %L)::text';
  c_enq8 CONSTANT text := 'SELECT public.whatsapp_enqueue_outbound(%L::uuid, %L, %L, %L, %L, %L::jsonb, %L::uuid, %L)::text';
  c_clm  CONSTANT text := 'SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.id), ''[]''::jsonb)::text FROM public.whatsapp_outbox_claim(%L::int, %L::int) c';
  c_fin  CONSTANT text := 'SELECT public.whatsapp_outbox_finish(%L::uuid, %L::uuid, %L, %L, %L, %L, %L::timestamptz)::text';
  c_cur  CONSTANT text := 'SELECT coalesce(public.whatsapp_consent_current(%L::uuid, %L::uuid, %L, %L), ''none'')';
  c_rec  CONSTANT text := 'SELECT public.whatsapp_record_consent(%L::uuid, %L::uuid, %L, %L, %L, %L)::text';
  c_curu CONSTANT text := 'SELECT coalesce(public.whatsapp_consent_current(%L::uuid, %L::uuid, %L, %L, %L), ''none'')';
  c_recu CONSTANT text := 'SELECT public.whatsapp_record_consent(%L::uuid, %L::uuid, %L, %L, %L, %L, %L)::text';
  c_cin  CONSTANT text := 'SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.wamid), ''[]''::jsonb)::text FROM public.whatsapp_bot_claim_inbound(%L::uuid, %L::text[]) c';
  c_mp   CONSTANT text := 'SELECT public.whatsapp_bot_mark_prompted(%L::uuid)';
  c_scc  CONSTANT text := 'SELECT public.set_customer_whatsapp_consent(%L::uuid, %L, %L, %L)::text';
  c_upt  CONSTANT text := 'SELECT public.upsert_whatsapp_template(%L, %L, %L, %L::text[], %L::boolean)::text';
  c_lst  CONSTANT text := 'SELECT coalesce(jsonb_agg(x), ''[]''::jsonb)::text FROM public.list_whatsapp_templates() x';
  c_keys CONSTANT text[] := ARRAY['business_name', 'order_number', 'status_label'];
  wa1    CONSTANT text := '50379990001';   -- telefono de cA (y de cB en el tenant B)
  wa2    CONSTANT text := '50379990002';   -- telefono compartido por cD1 y cD2 (ambiguo)
  waT    CONSTANT text := '50379990033';   -- conversacion vinculada a cT (gana sobre su telefono)
  waO    CONSTANT text := '50379990004';
  waK    CONSTANT text := '50379990005';
  waM    CONSTANT text := '50379990006';
  waY    CONSTANT text := '50379990007';
  v_stamp text := 'zzwa2a-' || substr(gen_random_uuid()::text, 1, 8);
  v_fail  text := '';
  v_svc   boolean := false;
  v_rls   boolean := false;
  v_users boolean := false;
  tA uuid := gen_random_uuid();
  tB uuid := gen_random_uuid();
  aA uuid; aB uuid;
  pA text := '8' || lpad(floor(random() * 1e12)::bigint::text, 12, '0');
  cA uuid; cB uuid; cD1 uuid; cD2 uuid; cM uuid; cK uuid; cT uuid; cO uuid; cX uuid; cY uuid;
  oW1 uuid; oT uuid; oBd uuid; oO uuid; oF uuid; oNw uuid;
  convA1 uuid; convA2 uuid; convB1 uuid; convU uuid;
  cV uuid;                        -- cliente asignado al vendedor uVen (scope own)
  cZ uuid;                        -- cliente que se borra (evidencia queda)
  uAdm uuid := gen_random_uuid();
  uNo  uuid := gen_random_uuid();
  uAdB uuid := gen_random_uuid();
  uVen uuid := gen_random_uuid();
  jAdm text; jNo text; jAdB text; jCus text; jVen text;
  uidU text;                      -- BSUID de un contacto sin telefono
  qK uuid; qE3 uuid; qE4 uuid; tokK uuid;
  v_res  text;
  v_j    jsonb;
  v_e    jsonb;
  v_n    bigint;
  v_nb   bigint;
  v_t    text;
  v_snap1 text;
  v_snap2 text;
BEGIN
  BEGIN  -- sub-bloque revertible (centinela ZZ001)
    -- ---------------------------------------------------------------- helpers temporales (mismos que Etapa 1)
    CREATE TEMP TABLE zz_fail2a (msg text) ON COMMIT DROP;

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

    -- sentencia como duenio (sin cambiar de rol); 'OK' o 'SQLSTATE|mensaje'
    CREATE FUNCTION pg_temp.zz_own(p_stmt text) RETURNS text LANGUAGE plpgsql AS $zz$
    DECLARE v_state text; v_msg text;
    BEGIN
      EXECUTE p_stmt;
      RETURN 'OK';
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
      RETURN v_state || '|' || coalesce(v_msg, '');
    END $zz$;

    CREATE FUNCTION pg_temp.zz_chk(p_label text, p_ok boolean) RETURNS void LANGUAGE plpgsql AS $zz$
    BEGIN
      IF p_ok IS NOT TRUE THEN INSERT INTO zz_fail2a VALUES (p_label); END IF;
    END $zz$;

    CREATE FUNCTION pg_temp.zz_ex(p_label text, p_got text, p_state text) RETURNS void LANGUAGE plpgsql AS $zz$
    BEGIN
      IF split_part(p_got, '|', 1) IS DISTINCT FROM p_state THEN
        INSERT INTO zz_fail2a VALUES (format('%s: resultado "%s" (esperado %s)', p_label, left(p_got, 300), p_state));
      END IF;
    END $zz$;

    CREATE FUNCTION pg_temp.zz_json(p_res text) RETURNS jsonb LANGUAGE plpgsql AS $zz$
    BEGIN
      IF p_res IS NULL OR left(p_res, 4) = 'ERR|' THEN RETURN NULL; END IF;
      RETURN p_res::jsonb;
    EXCEPTION WHEN OTHERS THEN
      RETURN NULL;
    END $zz$;

    CREATE FUNCTION pg_temp.zz_svc(p_sql text) RETURNS text LANGUAGE sql AS $zz$
      SELECT pg_temp.zz_q('{"role": "service_role"}', 'service_role', p_sql)
    $zz$;

    -- elemento de un array json con id dado (o NULL)
    CREATE FUNCTION pg_temp.zz_el(p_res text, p_key text, p_val text) RETURNS jsonb LANGUAGE sql AS $zz$
      SELECT CASE WHEN jsonb_typeof(pg_temp.zz_json(p_res)) = 'array' THEN
               (SELECT e FROM jsonb_array_elements(pg_temp.zz_json(p_res)) e WHERE e ->> p_key = p_val LIMIT 1)
             END
    $zz$;

    -- huella de consents + templates (los ataques no cambian nada)
    CREATE FUNCTION pg_temp.zz_snap2a() RETURNS text LANGUAGE sql AS $zz$
      SELECT md5(coalesce((SELECT string_agg(row_to_json(x)::text, '|' ORDER BY x.id) FROM public.whatsapp_consents x), '-')
              || coalesce((SELECT string_agg(row_to_json(x)::text, '|' ORDER BY x.id) FROM public.whatsapp_templates x), '-'));
    $zz$;

    BEGIN
      SET LOCAL ROLE service_role;
      RESET ROLE;
      v_svc := true;
    EXCEPTION WHEN OTHERS THEN
      v_svc := false;
      RAISE NOTICE 'WA2A VERIFY: no se puede asumir service_role (%): se omite el bloque service_role', SQLERRM;
    END;
    BEGIN
      SET LOCAL ROLE anon;
      RESET ROLE;
      SET LOCAL ROLE authenticated;
      RESET ROLE;
      v_rls := true;
    EXCEPTION WHEN OTHERS THEN
      v_rls := false;
      RAISE NOTICE 'WA2A VERIFY: no se puede asumir anon / authenticated (%): se omite el bloque RLS', SQLERRM;
    END;

    -- ---------------------------------------------------------------- fixtures (como duenio; un fallo aqui hace fallar el deploy)
    UPDATE public.tenants SET store_enabled = false WHERE store_enabled;   -- handle_new_user no crea customers
    INSERT INTO public.tenants (id, name) VALUES (tA, v_stamp || ' A'), (tB, v_stamp || ' B');
    INSERT INTO public.whatsapp_accounts (tenant_id, phone_number_id, enabled) VALUES (tA, pA, true) RETURNING id INTO aA;
    INSERT INTO public.whatsapp_accounts (tenant_id, phone_number_id) VALUES (tB, pA || '1') RETURNING id INTO aB;
    uidU := 'US.zzbsuid-' || v_stamp;

    -- usuarios internos reales (auth.users + user_profiles): los pedidos exigen seller_id (FK user_profiles,
    -- orders_seller_required_chk) y las RPCs de staff exigen perfil activo. SOLO la falta de privilegio sobre
    -- auth.users se tolera (NOTICE + bloques T / U / R-vendedor omitidos + marca 'skipped'); cualquier otro
    -- fallo de fixtures hace fallar el deploy.
    BEGIN
      INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, email_confirmed_at)
      SELECT x.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v_stamp || '-' || x.tag || '@test.invalid',
             '', '{}'::jsonb, '{}'::jsonb, now(), now(), now()
        FROM (VALUES (uAdm, 'adm'), (uNo, 'no'), (uAdB, 'adb'), (uVen, 'ven')) AS x(id, tag);
      v_users := true;
    EXCEPTION WHEN insufficient_privilege THEN
      RAISE NOTICE 'WA2A VERIFY: sin privilegio para crear usuarios de prueba en auth.users (%): se omiten los bloques de pedidos (T) y de staff (U)', SQLERRM;
    END;
    IF v_users THEN
      INSERT INTO public.user_profiles (id, tenant_id, role, full_name, email, is_active)
      VALUES (uAdm, tA, ARRAY['admin'],          'ZZ2A Admin',  v_stamp || '-adm@test.invalid', true),
             (uNo,  tA, ARRAY['zzwa2a_sin_ver'], 'ZZ2A SinVer', v_stamp || '-no@test.invalid',  true),
             (uAdB, tB, ARRAY['admin'],          'ZZ2A AdminB', v_stamp || '-adb@test.invalid', true),
             (uVen, tA, ARRAY['vendedor'],       'ZZ2A Vend',   v_stamp || '-ven@test.invalid', true);
    END IF;

    -- matriz de clientes (como el seed; vendedor con scope own; rol sintetico sin ver)
    INSERT INTO public.permission_matrix (tenant_id, role_name, resource, can_view, can_create, can_edit, can_delete, can_export, can_approve, view_scope, edit_scope, delete_scope)
    VALUES (tA, 'admin',          'clientes', true,  true,  true,  true,  true,  true,  'all', 'all', 'all'),
           (tB, 'admin',          'clientes', true,  true,  true,  true,  true,  true,  'all', 'all', 'all'),
           (tA, 'vendedor',       'clientes', true,  true,  true,  false, true,  false, 'own', 'own', 'own'),
           (tA, 'zzwa2a_sin_ver', 'clientes', false, false, false, false, false, false, 'own', 'own', 'own')
    ON CONFLICT (tenant_id, role_name, resource) DO UPDATE SET
      can_view = EXCLUDED.can_view, can_create = EXCLUDED.can_create, can_edit = EXCLUDED.can_edit,
      can_delete = EXCLUDED.can_delete, can_export = EXCLUDED.can_export, can_approve = EXCLUDED.can_approve,
      view_scope = EXCLUDED.view_scope, edit_scope = EXCLUDED.edit_scope, delete_scope = EXCLUDED.delete_scope;

    INSERT INTO public.customers (tenant_id, business_name, status, phone) VALUES (tA, 'ZZ2A cA', 'activo', '7999-0001') RETURNING id INTO cA;
    INSERT INTO public.customers (tenant_id, business_name, status, phone) VALUES (tB, 'ZZ2A cB', 'activo', '79990001')  RETURNING id INTO cB;
    INSERT INTO public.customers (tenant_id, business_name, status, phone) VALUES (tA, 'ZZ2A cD1', 'activo', '7999 0002') RETURNING id INTO cD1;
    INSERT INTO public.customers (tenant_id, business_name, status, phone) VALUES (tA, 'ZZ2A cD2', 'activo', '+503 7999-0002') RETURNING id INTO cD2;
    INSERT INTO public.customers (tenant_id, business_name, status, phone) VALUES (tA, 'ZZ2A cM', 'activo', '7999-0006') RETURNING id INTO cM;
    INSERT INTO public.customers (tenant_id, business_name, status, phone) VALUES (tA, 'ZZ2A cK', 'activo', '7999-0005') RETURNING id INTO cK;
    INSERT INTO public.customers (tenant_id, business_name, status, phone) VALUES (tA, 'ZZ2A cT', 'activo', '7999-0003') RETURNING id INTO cT;
    INSERT INTO public.customers (tenant_id, business_name, status, phone) VALUES (tA, 'ZZ2A cO', 'activo', '7999-0004') RETURNING id INTO cO;
    INSERT INTO public.customers (tenant_id, business_name, status)        VALUES (tA, 'ZZ2A cX sin tel', 'activo')    RETURNING id INTO cX;
    INSERT INTO public.customers (tenant_id, business_name, status, phone) VALUES (tA, 'ZZ2A cY', 'activo', '7999-0007') RETURNING id INTO cY;
    IF v_users THEN   -- assigned_seller_id es FK a user_profiles
      INSERT INTO public.customers (tenant_id, business_name, status, phone, assigned_seller_id)
      VALUES (tA, 'ZZ2A cV del vendedor', 'activo', '7999-0008', uVen) RETURNING id INTO cV;
      INSERT INTO public.whatsapp_consents (tenant_id, customer_id, category, status, source, evidence_wamid, created_at)
      VALUES (tA, cV, 'marketing', 'opted_out', 'chat', 'wamid.' || v_stamp || '.v1', now() - interval '1 day');
    END IF;

    -- conversacion de cT con un numero DISTINTO a su telefono: el aviso debe ir a la conversacion
    INSERT INTO public.whatsapp_conversations (tenant_id, account_id, wa_id, customer_id, last_inbound_at)
    VALUES (tA, aA, waT, cT, now() - interval '1 hour');

    -- consentimientos base (como duenio): cA utility opted_in (t1) y opted_out (t2 > t1); cO utility opted_out;
    -- una fila de tB para las pruebas de RLS
    INSERT INTO public.whatsapp_consents (tenant_id, customer_id, wa_id, category, status, source, evidence_wamid, created_at)
    VALUES (tA, cA, NULL, 'utility', 'opted_in',  'chat', 'wamid.' || v_stamp || '.a1', now() - interval '2 days'),
           (tA, cA, NULL, 'utility', 'opted_out', 'chat', 'wamid.' || v_stamp || '.a2', now() - interval '1 day'),
           (tA, cO, waO,  'utility', 'opted_out', 'chat', 'wamid.' || v_stamp || '.o1', now() - interval '1 day'),
           (tB, cB, wa1,  'utility', 'opted_out', 'chat', 'wamid.' || v_stamp || '.b1', now() - interval '1 day'),
           (tA, NULL, waY, 'marketing', 'opted_out', 'chat', 'wamid.' || v_stamp || '.y1', now() - interval '3 days');

    -- plantillas (como duenio): order_status habilitada, repurchase_reminder deshabilitada
    INSERT INTO public.whatsapp_templates (tenant_id, event_type, template_name, language_code, category, param_keys, enabled)
    VALUES (tA, 'order_status',        'estado_pedido',         'es', 'utility',   c_keys, true),
           (tA, 'repurchase_reminder', 'recordatorio_recompra', 'es', 'marketing', ARRAY['customer_name', 'business_name'], false);

    -- ================================================================ T. trigger de avisos (como duenio; exige v_users)
    IF v_users THEN
    -- pedidos (como duenio: el guard WA005 solo bloquea a la API). orders_seller_required_chk: todo pedido que no
    -- sea web Pending / Cancelled lleva seller_id (FK user_profiles); el web Pending nace sin vendedor.
    INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, origin, channel, subtotal, total_amount)
    VALUES (tA, v_stamp || '-W1', cT, NULL, 'Pending',  'web', 'whatsapp', 10.00, 10.00) RETURNING id INTO oW1;
    INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, subtotal, total_amount)
    VALUES (tA, v_stamp || '-T',  cT, uAdm, 'Approved', 10.00, 10.00) RETURNING id INTO oT;   -- interno, channel tienda
    INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, origin, channel, subtotal, total_amount)
    VALUES (tB, v_stamp || '-BD', cB, uAdB, 'Approved', 'web', 'whatsapp', 10.00, 10.00) RETURNING id INTO oBd;
    INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, origin, channel, subtotal, total_amount)
    VALUES (tA, v_stamp || '-O',  cO, uAdm, 'Approved', 'web', 'whatsapp', 10.00, 10.00) RETURNING id INTO oO;
    INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, origin, channel, subtotal, total_amount)
    VALUES (tA, v_stamp || '-F',  cT, uAdm, 'Approved', 'web', 'whatsapp', 10.00, 10.00) RETURNING id INTO oF;
    INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, origin, channel, subtotal, total_amount)
    VALUES (tA, v_stamp || '-N',  cX, uAdm, 'Approved', 'web', 'whatsapp', 10.00, 10.00) RETURNING id INTO oNw;

    -- T1 aprobar (Pending -> Approved + seller, con la marca de approve_web_order, como lo hace esa RPC)
    PERFORM set_config('teknergy.web_order_op', oW1::text, true);
    v_res := pg_temp.zz_own(format($q$UPDATE public.orders SET status = 'Approved', seller_id = %L WHERE id = %L$q$, uAdm, oW1));
    PERFORM set_config('teknergy.web_order_op', '', true);
    PERFORM pg_temp.zz_ex('T1 aprobar pedido whatsapp no falla', v_res, 'OK');
    SELECT count(*) INTO v_n FROM public.whatsapp_outbox WHERE order_id = oW1;
    PERFORM pg_temp.zz_chk('T1 aprobar => exactamente 1 fila en outbox', v_n = 1);
    PERFORM pg_temp.zz_chk('T1 fila: evento, categoria, cliente, destinatario de la conversacion, dedupe, payload',
      EXISTS (SELECT 1 FROM public.whatsapp_outbox o
               WHERE o.order_id = oW1 AND o.tenant_id = tA AND o.event_type = 'order_status' AND o.kind = 'text'
                 AND o.category = 'utility' AND o.customer_id = cT AND o.to_wa_id = waT AND o.status = 'pending'
                 AND o.dedupe_key = format('order_status:%s:Approved', oW1)
                 AND o.payload -> 'vars' = jsonb_build_object('business_name', v_stamp || ' A', 'order_number', v_stamp || '-W1',
                                                              'status_label', 'Aprobado')
                 AND o.payload ->> 'body' = format('Hola, te escribimos de %s. Tu pedido %s cambió a estado: Aprobado.',
                                                   v_stamp || ' A', v_stamp || '-W1')));

    -- T2 replay: otra transicion suma 1; volver a un estado ya avisado no duplica; sin cambio no dispara
    v_res := pg_temp.zz_own(format($q$UPDATE public.orders SET status = 'In Preparation' WHERE id = %L$q$, oW1));
    PERFORM pg_temp.zz_ex('T2 In Preparation no falla', v_res, 'OK');
    v_res := pg_temp.zz_own(format($q$UPDATE public.orders SET status = 'Approved' WHERE id = %L$q$, oW1));
    PERFORM pg_temp.zz_ex('T2 volver a Approved no falla', v_res, 'OK');
    v_res := pg_temp.zz_own(format($q$UPDATE public.orders SET status = 'Approved' WHERE id = %L$q$, oW1));
    SELECT count(*) INTO v_n FROM public.whatsapp_outbox WHERE order_id = oW1;
    PERFORM pg_temp.zz_chk('T2 replay: 2 filas (Approved deduplicado, sin cambio no dispara)', v_n = 2);
    PERFORM pg_temp.zz_chk('T2 etiqueta En preparación',
      EXISTS (SELECT 1 FROM public.whatsapp_outbox WHERE order_id = oW1 AND payload -> 'vars' ->> 'status_label' = 'En preparación'));
    v_res := pg_temp.zz_own(format($q$UPDATE public.orders SET status = 'Delivered' WHERE id = %L$q$, oW1));
    v_res := v_res || pg_temp.zz_own(format($q$UPDATE public.orders SET status = 'Cancelled' WHERE id = %L$q$, oW1));
    PERFORM pg_temp.zz_chk('T2 Entregado y Cancelado encolados con su etiqueta',
      v_res = 'OKOK'
      AND (SELECT count(*) FROM public.whatsapp_outbox WHERE order_id = oW1) = 4
      AND EXISTS (SELECT 1 FROM public.whatsapp_outbox WHERE order_id = oW1 AND payload -> 'vars' ->> 'status_label' = 'Entregado')
      AND EXISTS (SELECT 1 FROM public.whatsapp_outbox WHERE order_id = oW1 AND payload -> 'vars' ->> 'status_label' = 'Cancelado'));

    -- T3 tienda / T4 cuenta disabled / T5 opted_out / T7 sin destinatario
    v_res := pg_temp.zz_own(format($q$UPDATE public.orders SET status = 'Delivered' WHERE id = %L$q$, oT));
    PERFORM pg_temp.zz_chk('T3 pedido tienda: sin fila', v_res = 'OK' AND NOT EXISTS (SELECT 1 FROM public.whatsapp_outbox WHERE order_id = oT));
    v_res := pg_temp.zz_own(format($q$UPDATE public.orders SET status = 'Delivered' WHERE id = %L$q$, oBd));
    PERFORM pg_temp.zz_chk('T4 cuenta disabled: sin fila', v_res = 'OK' AND NOT EXISTS (SELECT 1 FROM public.whatsapp_outbox WHERE order_id = oBd));
    v_res := pg_temp.zz_own(format($q$UPDATE public.orders SET status = 'Delivered' WHERE id = %L$q$, oO));
    PERFORM pg_temp.zz_chk('T5 cliente utility opted_out: sin fila y el pedido cambia',
      v_res = 'OK' AND NOT EXISTS (SELECT 1 FROM public.whatsapp_outbox WHERE order_id = oO)
      AND (SELECT status FROM public.orders WHERE id = oO) = 'Delivered');
    v_res := pg_temp.zz_own(format($q$UPDATE public.orders SET status = 'Delivered' WHERE id = %L$q$, oNw));
    PERFORM pg_temp.zz_chk('T7 cliente sin telefono ni conversacion: sin fila y el pedido cambia',
      v_res = 'OK' AND NOT EXISTS (SELECT 1 FROM public.whatsapp_outbox WHERE order_id = oNw)
      AND (SELECT status FROM public.orders WHERE id = oNw) = 'Delivered');

    -- T6 fallo forzado del enqueue: el UPDATE del pedido igual se confirma y no queda fila
    ALTER TABLE public.whatsapp_outbox ADD CONSTRAINT zz_wa2a_force_fail CHECK (event_type <> 'order_status') NOT VALID;
    v_res := pg_temp.zz_own(format($q$UPDATE public.orders SET status = 'Delivered' WHERE id = %L$q$, oF));
    ALTER TABLE public.whatsapp_outbox DROP CONSTRAINT zz_wa2a_force_fail;
    PERFORM pg_temp.zz_ex('T6 enqueue que falla NO rompe el UPDATE del pedido', v_res, 'OK');
    PERFORM pg_temp.zz_chk('T6 pedido con estado nuevo y sin fila en outbox',
      (SELECT status FROM public.orders WHERE id = oF) = 'Delivered'
      AND NOT EXISTS (SELECT 1 FROM public.whatsapp_outbox WHERE order_id = oF));

    PERFORM pg_temp.zz_ex('Y6 outbox category invalida',
      pg_temp.zz_own(format($q$UPDATE public.whatsapp_outbox SET category = 'promo' WHERE order_id = %L$q$, oW1)), '23514');
    ELSE
      RAISE NOTICE 'WA2A VERIFY: bloque de pedidos (T) OMITIDO: los pedidos exigen seller_id real y no se pudo crear el usuario';
    END IF;

    -- ================================================================ X. CHECKs (como duenio) => 23514
    FOR v_t, v_res IN SELECT * FROM (VALUES
        ('X1 chat sin evidence_wamid',
         format($q$INSERT INTO public.whatsapp_consents (tenant_id, customer_id, category, status, source) VALUES (%L, %L, 'utility', 'opted_out', 'chat')$q$, tA, cA)),
        ('X2 staff sin nota',
         format($q$INSERT INTO public.whatsapp_consents (tenant_id, customer_id, category, status, source, actor) VALUES (%L, %L, 'utility', 'opted_in', 'staff', %L)$q$, tA, cA, uAdm)),
        ('X3 staff con nota de 2 caracteres',
         format($q$INSERT INTO public.whatsapp_consents (tenant_id, customer_id, category, status, source, note, actor) VALUES (%L, %L, 'utility', 'opted_in', 'staff', 'ab', %L)$q$, tA, cA, uAdm)),
        ('X4 staff sin actor',
         format($q$INSERT INTO public.whatsapp_consents (tenant_id, customer_id, category, status, source, note) VALUES (%L, %L, 'utility', 'opted_in', 'staff', 'nota valida')$q$, tA, cA)),
        ('X5 opted_in sin cliente',
         format($q$INSERT INTO public.whatsapp_consents (tenant_id, wa_id, category, status, source, evidence_wamid) VALUES (%L, %L, 'marketing', 'opted_in', 'chat', 'wamid.x5')$q$, tA, wa1)),
        ('X6 sin cliente, wa_id ni user_id',
         format($q$INSERT INTO public.whatsapp_consents (tenant_id, category, status, source, evidence_wamid) VALUES (%L, 'marketing', 'opted_out', 'chat', 'wamid.x6')$q$, tA)),
        ('X7 categoria invalida',
         format($q$INSERT INTO public.whatsapp_consents (tenant_id, customer_id, category, status, source, evidence_wamid) VALUES (%L, %L, 'promo', 'opted_out', 'chat', 'wamid.x7')$q$, tA, cA)),
        ('Y1 plantilla con nombre "Estado Pedido"',
         format($q$INSERT INTO public.whatsapp_templates (tenant_id, event_type, template_name, category, param_keys) VALUES (%L, 'order_status', 'Estado Pedido', 'utility', ARRAY['order_number'])$q$, tB)),
        ('Y2 clave fuera de la lista del evento',
         format($q$INSERT INTO public.whatsapp_templates (tenant_id, event_type, template_name, category, param_keys) VALUES (%L, 'order_status', 'estado_pedido', 'utility', ARRAY['customer_name'])$q$, tB)),
        ('Y3 evento order_status con categoria marketing',
         format($q$INSERT INTO public.whatsapp_templates (tenant_id, event_type, template_name, category, param_keys) VALUES (%L, 'order_status', 'estado_pedido', 'marketing', ARRAY['order_number'])$q$, tB)),
        ('Y4 idioma invalido',
         format($q$INSERT INTO public.whatsapp_templates (tenant_id, event_type, template_name, language_code, category, param_keys) VALUES (%L, 'order_status', 'estado_pedido', 'español', 'utility', ARRAY['order_number'])$q$, tB)),
        ('Y5 sin claves',
         format($q$INSERT INTO public.whatsapp_templates (tenant_id, event_type, template_name, category, param_keys) VALUES (%L, 'order_status', 'estado_pedido', 'utility', ARRAY[]::text[])$q$, tB)),
        ('Y8 claves repetidas',
         format($q$INSERT INTO public.whatsapp_templates (tenant_id, event_type, template_name, category, param_keys) VALUES (%L, 'order_status', 'estado_pedido', 'utility', ARRAY['order_number', 'status_label', 'order_number'])$q$, tB)),
        ('Y9 mas de 3 claves (implica repeticion)',
         format($q$INSERT INTO public.whatsapp_templates (tenant_id, event_type, template_name, category, param_keys) VALUES (%L, 'repurchase_reminder', 'recordatorio', 'marketing', ARRAY['customer_name', 'business_name', 'customer_name', 'business_name'])$q$, tB))
      ) AS t(lbl, stmt)
    LOOP
      PERFORM pg_temp.zz_ex(v_t, pg_temp.zz_own(v_res), '23514');
    END LOOP;
    PERFORM pg_temp.zz_ex('Y7 segunda plantilla del mismo evento => 23505',
      pg_temp.zz_own(format($q$INSERT INTO public.whatsapp_templates (tenant_id, event_type, template_name, category, param_keys) VALUES (%L, 'order_status', 'otra', 'utility', ARRAY['order_number'])$q$, tA)),
      '23505');
    PERFORM pg_temp.zz_ex('X8 opt-out SOLO con wa_id es valido',
      pg_temp.zz_own(format($q$INSERT INTO public.whatsapp_consents (tenant_id, wa_id, category, status, source, evidence_wamid) VALUES (%L, %L, 'marketing', 'opted_out', 'chat', %L)$q$,
                            tA, '50379990999', 'wamid.' || v_stamp || '.x8')),
      'OK');
    PERFORM pg_temp.zz_ex('X8b opt-out SOLO con user_id (BSUID) es valido',
      pg_temp.zz_own(format($q$INSERT INTO public.whatsapp_consents (tenant_id, user_id, category, status, source, evidence_wamid) VALUES (%L, %L, 'marketing', 'opted_out', 'chat', %L)$q$,
                            tA, 'US.zzx8b-' || v_stamp, 'wamid.' || v_stamp || '.x8b')),
      'OK');
    PERFORM pg_temp.zz_ex('Y10 plantilla con 3 claves distintas es valida',
      pg_temp.zz_own(format($q$INSERT INTO public.whatsapp_templates (tenant_id, event_type, template_name, category, param_keys) VALUES (%L, 'order_status', 'estado_pedido', 'utility', ARRAY['status_label', 'order_number', 'business_name'])$q$, tB)),
      'OK');

    -- X9 borrar el cliente NO borra la evidencia: customer_id pasa a NULL (el guard solo mira INSERT)
    INSERT INTO public.customers (tenant_id, business_name, status, phone) VALUES (tA, 'ZZ2A cZ borrable', 'activo', '7999-0009') RETURNING id INTO cZ;
    INSERT INTO public.whatsapp_consents (tenant_id, customer_id, wa_id, category, status, source, evidence_wamid, note, actor)
    VALUES (tA, cZ, NULL,          'marketing', 'opted_in',  'staff', NULL, 'nota de staff', uAdm),
           (tA, cZ, '50379990009', 'utility',   'opted_out', 'chat',  'wamid.' || v_stamp || '.z1', NULL, NULL);
    v_res := pg_temp.zz_own(format('DELETE FROM public.customers WHERE id = %L', cZ));
    PERFORM pg_temp.zz_ex('X9 borrar un cliente con consentimientos no falla', v_res, 'OK');
    PERFORM pg_temp.zz_chk('X9 las 2 filas de evidencia quedan con customer_id NULL',
      (SELECT count(*) FROM public.whatsapp_consents
        WHERE tenant_id = tA AND customer_id IS NULL
          AND (note = 'nota de staff' OR evidence_wamid = 'wamid.' || v_stamp || '.z1')) = 2);

    -- ================================================================ S. service_role
    IF v_svc THEN
      -- C1 la ultima fila gana
      PERFORM pg_temp.zz_chk('C1 opted_in (t1) y opted_out (t2) => opted_out',
        pg_temp.zz_svc(format(c_cur, tA, cA, NULL, 'utility')) = 'opted_out');
      PERFORM pg_temp.zz_chk('C1b sin filas => NULL',
        pg_temp.zz_svc(format(c_cur, tA, cM, waM, 'utility')) = 'none');
      PERFORM pg_temp.zz_chk('C1c otro tenant no cuenta',
        pg_temp.zz_svc(format(c_cur, tB, cA, NULL, 'utility')) = 'none');
      -- C2 opt-out por wa_id aplica al cliente con ese numero, salvo opted_in mas nuevo
      PERFORM pg_temp.zz_chk('C2 opt-out por wa_id aplica al cliente vinculado',
        pg_temp.zz_svc(format(c_cur, tA, cY, waY, 'marketing')) = 'opted_out');
      v_res := pg_temp.zz_svc(format(c_rec, tA, cY, waY, 'marketing', 'opted_in', 'wamid.' || v_stamp || '.y2'));
      PERFORM pg_temp.zz_chk('C2b opted_in mas nuevo gana: ' || coalesce(v_res, 'NULL'),
        v_res = 'true' AND pg_temp.zz_svc(format(c_cur, tA, cY, waY, 'marketing')) = 'opted_in');

      -- C3 record idempotente por wamid
      -- (llamada y comprobacion en sentencias separadas: la sentencia que llama no ve sus propios cambios en su snapshot)
      v_res := pg_temp.zz_svc(format(c_rec, tA, cM, waM, 'marketing', 'opted_in', 'wamid.' || v_stamp || '.m1'));
      v_res := v_res || ',' || pg_temp.zz_svc(format(c_rec, tA, cM, waM, 'marketing', 'opted_in', 'wamid.' || v_stamp || '.m1'));
      PERFORM pg_temp.zz_chk('C3 record: primera vez true, repetido false: ' || coalesce(v_res, 'NULL'),
        v_res = 'true,false'
        AND (SELECT count(*) FROM public.whatsapp_consents WHERE evidence_wamid = 'wamid.' || v_stamp || '.m1') = 1);
      v_res := pg_temp.zz_svc(format(c_rec, tA, NULL, '50379990888', 'marketing', 'opted_out', 'wamid.' || v_stamp || '.u1'));
      v_res := v_res || ',' || pg_temp.zz_svc(format(c_rec, tA, NULL, '50379990888', 'utility', 'opted_out', 'wamid.' || v_stamp || '.u1'));
      PERFORM pg_temp.zz_chk('C3b BAJA de contacto sin cliente: 2 filas por wa_id: ' || coalesce(v_res, 'NULL'),
        v_res = 'true,true'
        AND (SELECT count(*) FROM public.whatsapp_consents WHERE evidence_wamid = 'wamid.' || v_stamp || '.u1' AND customer_id IS NULL) = 2);
      -- C3e BAJA de un contacto BSUID-only (sin telefono ni cliente): queda registrada por user_id y bloquea
      v_res := pg_temp.zz_svc(format(c_recu, tA, NULL, NULL, 'marketing', 'opted_out', 'wamid.' || v_stamp || '.bu', uidU));
      v_res := v_res || ',' || pg_temp.zz_svc(format(c_recu, tA, NULL, NULL, 'utility', 'opted_out', 'wamid.' || v_stamp || '.bu', uidU));
      PERFORM pg_temp.zz_chk('C3e BAJA BSUID-only: 2 filas por user_id: ' || coalesce(v_res, 'NULL'),
        v_res = 'true,true'
        AND (SELECT count(*) FROM public.whatsapp_consents
              WHERE evidence_wamid = 'wamid.' || v_stamp || '.bu' AND user_id = uidU AND customer_id IS NULL AND wa_id IS NULL) = 2);
      PERFORM pg_temp.zz_chk('C3e consent_current por user_id => opted_out',
        pg_temp.zz_svc(format(c_curu, tA, NULL, NULL, 'utility', uidU)) = 'opted_out');
      v_j := pg_temp.zz_json(pg_temp.zz_svc(format(c_enq, tA, 'order_status', 'zz-e9', NULL, 'text', '{"body":"x"}', NULL, uidU, NULL, 'utility')));
      PERFORM pg_temp.zz_chk('C3e enqueue utility a un BSUID dado de baja => no_consent: ' || coalesce(v_j::text, 'NULL'),
        v_j ->> 'reason' = 'no_consent' AND NOT EXISTS (SELECT 1 FROM public.whatsapp_outbox WHERE tenant_id = tA AND dedupe_key = 'zz-e9'));
      PERFORM pg_temp.zz_ex('C3c record con cliente de otro tenant',
        pg_temp.zz_try(c_svc, 'service_role', format(c_rec, tA, cB, NULL, 'utility', 'opted_out', 'wamid.' || v_stamp || '.c3c')), '22023');
      PERFORM pg_temp.zz_ex('C3d record opted_in sin cliente => 23514',
        pg_temp.zz_try(c_svc, 'service_role', format(c_rec, tA, NULL, waM, 'utility', 'opted_in', 'wamid.' || v_stamp || '.c3d')), '23514');

      -- C4 append-only: service_role no puede UPDATE / DELETE; tampoco escribir plantillas
      v_snap1 := pg_temp.zz_snap2a();
      PERFORM pg_temp.zz_ex('C4 service_role UPDATE consents',
        pg_temp.zz_try(c_svc, 'service_role', format('UPDATE public.whatsapp_consents SET note = note WHERE tenant_id = %L', tA)), '42501');
      PERFORM pg_temp.zz_ex('C4 service_role DELETE consents',
        pg_temp.zz_try(c_svc, 'service_role', format('DELETE FROM public.whatsapp_consents WHERE tenant_id = %L', tA)), '42501');
      PERFORM pg_temp.zz_ex('C4 service_role UPDATE templates',
        pg_temp.zz_try(c_svc, 'service_role', format('UPDATE public.whatsapp_templates SET enabled = true WHERE tenant_id = %L', tA)), '42501');
      PERFORM pg_temp.zz_chk('C4 consents/templates intactos', v_snap1 = pg_temp.zz_snap2a());

      -- E. enqueue con consentimiento
      v_j := pg_temp.zz_json(pg_temp.zz_svc(format(c_enq, tA, 'repurchase_reminder', 'zz-e1', waK, 'text', '{"body":"x"}', NULL, NULL, cK, 'marketing')));
      PERFORM pg_temp.zz_chk('E1 marketing sin opted_in => no_consent y 0 filas: ' || coalesce(v_j::text, 'NULL'),
        v_j = jsonb_build_object('enqueued', false, 'id', NULL, 'reason', 'no_consent')
        AND NOT EXISTS (SELECT 1 FROM public.whatsapp_outbox WHERE tenant_id = tA AND dedupe_key = 'zz-e1'));
      v_j := pg_temp.zz_json(pg_temp.zz_svc(format(c_enq, tA, 'order_status', 'zz-e2', waO, 'text', '{"body":"x"}', NULL, NULL, cO, 'utility')));
      PERFORM pg_temp.zz_chk('E2 utility con opted_out => no_consent: ' || coalesce(v_j::text, 'NULL'),
        v_j ->> 'reason' = 'no_consent' AND NOT EXISTS (SELECT 1 FROM public.whatsapp_outbox WHERE tenant_id = tA AND dedupe_key = 'zz-e2'));
      v_j := pg_temp.zz_json(pg_temp.zz_svc(format(c_enq, tA, 'order_status', 'zz-e2b', waO, 'text', '{"body":"x"}', NULL, NULL, NULL, 'utility')));
      PERFORM pg_temp.zz_chk('E2b utility opted_out por wa_id (sin cliente) => no_consent', v_j ->> 'reason' = 'no_consent');
      v_j := pg_temp.zz_json(pg_temp.zz_svc(format(c_enq, tA, 'order_status', 'zz-e3', waM, 'text', '{"body":"x"}', NULL, NULL, cM, 'utility')));
      qE3 := (v_j ->> 'id')::uuid;
      PERFORM pg_temp.zz_chk('E3 utility sin registros => encolado con cliente y categoria',
        (v_j ->> 'enqueued')::boolean
        AND EXISTS (SELECT 1 FROM public.whatsapp_outbox WHERE id = qE3 AND customer_id = cM AND category = 'utility'));
      v_j := pg_temp.zz_json(pg_temp.zz_svc(format(c_enq, tA, 'repurchase_reminder', 'zz-e4', waM, 'text', '{"body":"x"}', NULL, NULL, cM, 'marketing')));
      qE4 := (v_j ->> 'id')::uuid;
      PERFORM pg_temp.zz_chk('E4 marketing con opted_in vigente => encolado', (v_j ->> 'enqueued')::boolean AND qE4 IS NOT NULL);
      v_j := pg_temp.zz_json(pg_temp.zz_svc(format(c_enq, tB, 'repurchase_reminder', 'zz-e5', wa1, 'text', '{"body":"x"}', NULL, NULL, cB, 'marketing')));
      PERFORM pg_temp.zz_chk('E5 cuenta disabled => disabled (antes que el consentimiento)', v_j ->> 'reason' = 'disabled');
      v_j := pg_temp.zz_json(pg_temp.zz_svc(format(c_enq8, tA, 'order_approved', 'zz-e6', waK, 'text', '{"body":"x"}', NULL, NULL)));
      PERFORM pg_temp.zz_chk('E6 llamada de 8 args (Etapa 1) sigue funcionando como service: ' || coalesce(v_j::text, 'NULL'),
        (v_j ->> 'enqueued')::boolean
        AND EXISTS (SELECT 1 FROM public.whatsapp_outbox WHERE id = (v_j ->> 'id')::uuid AND category = 'service' AND customer_id IS NULL));
      v_j := pg_temp.zz_json(pg_temp.zz_svc(format(c_enq, tA, 'order_status', 'zz-e3', waM, 'text', '{"body":"x"}', NULL, NULL, cM, 'utility')));
      PERFORM pg_temp.zz_chk('E6b duplicado => duplicate', v_j ->> 'reason' = 'duplicate' AND (v_j ->> 'id')::uuid = qE3);
      PERFORM pg_temp.zz_ex('E7 categoria invalida',
        pg_temp.zz_try(c_svc, 'service_role', format(c_enq, tA, 'order_status', 'zz-e7', waM, 'text', '{}', NULL, NULL, cM, 'promo')), '22023');
      PERFORM pg_temp.zz_ex('E8 cliente de otro tenant',
        pg_temp.zz_try(c_svc, 'service_role', format(c_enq, tA, 'order_status', 'zz-e8', waM, 'text', '{}', NULL, NULL, cB, 'utility')), '22023');

      -- K. claim: template + consent_ok; BAJA despues del encolado => consent_ok false => finish cancelled
      v_j := pg_temp.zz_json(pg_temp.zz_svc(format(c_enq, tA, 'order_status', 'zz-k1', waK, 'text',
               jsonb_build_object('body', 'x', 'vars', jsonb_build_object('order_number', 'PED-1'))::text, NULL, NULL, cK, 'utility')));
      qK := (v_j ->> 'id')::uuid;
      v_res := pg_temp.zz_svc(format(c_clm, 50, 120));
      v_e := pg_temp.zz_el(v_res, 'id', qK::text);
      PERFORM pg_temp.zz_chk('K1 claim devuelve event_type, category, template habilitada y consent_ok true: ' || coalesce(v_e::text, left(v_res, 200)),
        v_e ->> 'event_type' = 'order_status' AND v_e ->> 'category' = 'utility'
        AND v_e -> 'template' = jsonb_build_object('name', 'estado_pedido', 'language', 'es', 'param_keys', to_jsonb(c_keys))
        AND (v_e ->> 'consent_ok')::boolean IS TRUE);
      tokK := (v_e ->> 'lease_token')::uuid;
      v_e := pg_temp.zz_el(v_res, 'id', qE4::text);
      PERFORM pg_temp.zz_chk('K1b plantilla deshabilitada => template NULL; marketing opted_in => consent_ok',
        v_e IS NOT NULL AND jsonb_typeof(v_e -> 'template') = 'null' AND (v_e ->> 'consent_ok')::boolean IS TRUE
        AND v_e ->> 'category' = 'marketing');

      v_res := pg_temp.zz_svc(format(c_rec, tA, cK, waK, 'utility', 'opted_out', 'wamid.' || v_stamp || '.k2'));
      PERFORM pg_temp.zz_chk('K2 BAJA registrada', v_res = 'true');
      PERFORM pg_temp.zz_chk('K2 devolver a pending',
        pg_temp.zz_svc(format(c_fin, qK, tokK, 'pending', NULL, 'x', 'x', now())) = 'true');
      v_res := pg_temp.zz_svc(format(c_clm, 50, 120));
      v_e := pg_temp.zz_el(v_res, 'id', qK::text);
      PERFORM pg_temp.zz_chk('K2 re-claim tras BAJA => consent_ok false: ' || coalesce(v_e::text, left(v_res, 200)),
        (v_e ->> 'consent_ok')::boolean IS FALSE);
      tokK := (v_e ->> 'lease_token')::uuid;
      PERFORM pg_temp.zz_chk('K3 finish cancelled => true',
        pg_temp.zz_svc(format(c_fin, qK, tokK, 'cancelled', NULL, 'no_consent', 'sin consentimiento', NULL)) = 'true');
      PERFORM pg_temp.zz_chk('K3 fila cancelled, codigo no_consent, lease limpio',
        EXISTS (SELECT 1 FROM public.whatsapp_outbox WHERE id = qK AND status = 'cancelled' AND last_error_code = 'no_consent'
                   AND lease_token IS NULL AND lease_until IS NULL));
      PERFORM pg_temp.zz_ex('K4 resultado invalido sigue rechazado',
        pg_temp.zz_try(c_svc, 'service_role', format(c_fin, qK, gen_random_uuid(), 'bogus', NULL, NULL, NULL, NULL)), '22023');

      -- I. claim de entrantes del bot
      INSERT INTO public.whatsapp_conversations (tenant_id, account_id, wa_id) VALUES (tA, aA, wa1) RETURNING id INTO convA1;
      INSERT INTO public.whatsapp_conversations (tenant_id, account_id, wa_id) VALUES (tA, aA, wa2) RETURNING id INTO convA2;
      INSERT INTO public.whatsapp_conversations (tenant_id, account_id, wa_id) VALUES (tB, aB, wa1) RETURNING id INTO convB1;
      INSERT INTO public.whatsapp_conversations (tenant_id, account_id, user_id) VALUES (tA, aA, uidU) RETURNING id INTO convU;
      INSERT INTO public.whatsapp_messages (tenant_id, account_id, conversation_id, wamid, direction, wa_id, user_id, kind, body, status)
      VALUES (tA, aA, convA1, 'wamid.' || v_stamp || '.i1', 'in', wa1,  NULL, 'text',        'Hola',  'received'),
             (tA, aA, convA2, 'wamid.' || v_stamp || '.i2', 'in', wa2,  NULL, 'text',        'baja.', 'received'),
             (tA, aA, convA1, 'wamid.' || v_stamp || '.i3', 'in', wa1,  NULL, 'unsupported', NULL,    'received'),
             (tA, aA, convU,  'wamid.' || v_stamp || '.iU', 'in', NULL, uidU, 'text',        'BAJA',  'received'),
             (tB, aB, convB1, 'wamid.' || v_stamp || '.iB', 'in', wa1,  NULL, 'text',        'Hola',  'received');

      v_res := pg_temp.zz_svc(format(c_cin, tA, ARRAY['wamid.' || v_stamp || '.i1', 'wamid.' || v_stamp || '.i2',
                                                      'wamid.' || v_stamp || '.i3', 'wamid.' || v_stamp || '.iB',
                                                      'wamid.' || v_stamp || '.iU', 'wamid.nope']));
      v_j := pg_temp.zz_json(v_res);
      PERFORM pg_temp.zz_chk('I1 claim devuelve solo los 3 textos entrantes del tenant: ' || left(coalesce(v_res, 'NULL'), 300),
        jsonb_typeof(v_j) = 'array' AND jsonb_array_length(v_j) = 3);
      v_e := pg_temp.zz_el(v_res, 'wamid', 'wamid.' || v_stamp || '.iU');
      PERFORM pg_temp.zz_chk('I1b contacto BSUID-only: devuelve user_id, sin cliente, con su baja registrada',
        v_e ->> 'user_id' = uidU AND jsonb_typeof(v_e -> 'wa_id') = 'null' AND jsonb_typeof(v_e -> 'customer_id') = 'null'
        AND (v_e ->> 'has_consent_rows')::boolean IS TRUE);
      v_e := pg_temp.zz_el(v_res, 'wamid', 'wamid.' || v_stamp || '.i1');
      PERFORM pg_temp.zz_chk('I1 match unico por telefono vincula al cliente (y tiene consentimientos)',
        (v_e ->> 'customer_id')::uuid = cA AND (v_e ->> 'conversation_id')::uuid = convA1 AND v_e ->> 'body' = 'Hola'
        AND v_e ->> 'wa_id' = wa1 AND (v_e ->> 'has_consent_rows')::boolean IS TRUE AND v_e -> 'conversation_state' = '{}'::jsonb
        AND (SELECT customer_id FROM public.whatsapp_conversations WHERE id = convA1) = cA);
      v_e := pg_temp.zz_el(v_res, 'wamid', 'wamid.' || v_stamp || '.i2');
      PERFORM pg_temp.zz_chk('I2 telefono ambiguo => customer_id NULL',
        v_e IS NOT NULL AND jsonb_typeof(v_e -> 'customer_id') = 'null' AND (v_e ->> 'has_consent_rows')::boolean IS FALSE
        AND (SELECT customer_id FROM public.whatsapp_conversations WHERE id = convA2) IS NULL);
      PERFORM pg_temp.zz_chk('I3 otro tenant y no-texto quedan sin procesar; la conversacion de B no se vincula',
        (SELECT bot_processed_at FROM public.whatsapp_messages WHERE wamid = 'wamid.' || v_stamp || '.iB') IS NULL
        AND (SELECT bot_processed_at FROM public.whatsapp_messages WHERE wamid = 'wamid.' || v_stamp || '.i3') IS NULL
        AND (SELECT customer_id FROM public.whatsapp_conversations WHERE id = convB1) IS NULL);
      v_res := pg_temp.zz_svc(format(c_cin, tA, ARRAY['wamid.' || v_stamp || '.i1', 'wamid.' || v_stamp || '.i2']));
      PERFORM pg_temp.zz_chk('I4 reintento de Meta => 0 filas: ' || coalesce(v_res, 'NULL'), v_res = '[]');
      PERFORM pg_temp.zz_chk('I5 lista vacia => 0 filas', pg_temp.zz_svc(format(c_cin, tA, ARRAY[]::text[])) = '[]');
      PERFORM pg_temp.zz_ex('I6 mas de 50 wamids',
        pg_temp.zz_try(c_svc, 'service_role', format(c_cin, tA, ARRAY(SELECT 'w' || g FROM generate_series(1, 51) g))), '22023');
      PERFORM pg_temp.zz_ex('I7 mark_prompted', pg_temp.zz_try(c_svc, 'service_role', format(c_mp, convA1)), 'OK');
      PERFORM pg_temp.zz_chk('I7 state.consent_prompt_at registrado',
        (SELECT state ? 'consent_prompt_at' FROM public.whatsapp_conversations WHERE id = convA1));
    END IF;

    -- ================================================================ R. RLS + EXECUTE (anon / authenticated)
    IF v_rls THEN
      -- (la matriz 'clientes' de prueba ya se cargo en los fixtures)
      jAdm := jsonb_build_object('sub', uAdm, 'role', 'authenticated', 'app_metadata', jsonb_build_object('tenant_id', tA, 'roles', jsonb_build_array('admin')))::text;
      jNo  := jsonb_build_object('sub', uNo,  'role', 'authenticated', 'app_metadata', jsonb_build_object('tenant_id', tA, 'roles', jsonb_build_array('zzwa2a_sin_ver')))::text;
      jAdB := jsonb_build_object('sub', uAdB, 'role', 'authenticated', 'app_metadata', jsonb_build_object('tenant_id', tB, 'roles', jsonb_build_array('admin')))::text;
      jCus := jsonb_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text;   -- cliente de tienda: sin tenant
      jVen := jsonb_build_object('sub', uVen, 'role', 'authenticated', 'app_metadata', jsonb_build_object('tenant_id', tA, 'roles', jsonb_build_array('vendedor')))::text;

      SELECT count(*) INTO v_n  FROM public.whatsapp_consents WHERE tenant_id = tA;
      SELECT count(*) INTO v_nb FROM public.whatsapp_consents WHERE tenant_id = tB;
      PERFORM pg_temp.zz_chk('R0 hay consentimientos de A y de B', v_n > 0 AND v_nb > 0);
      PERFORM pg_temp.zz_chk('R1 staff de A (clientes.view) ve todos los de A y ninguno ajeno',
        pg_temp.zz_q(jAdm, 'authenticated',
          format($q$SELECT count(*) FILTER (WHERE tenant_id = %L) || ':' || count(*) FILTER (WHERE tenant_id IS DISTINCT FROM %L) FROM public.whatsapp_consents$q$, tA, tA))
        = v_n || ':0');
      PERFORM pg_temp.zz_chk('R2 staff de B no ve los de A',
        pg_temp.zz_q(jAdB, 'authenticated',
          format($q$SELECT count(*) FILTER (WHERE tenant_id = %L) || ':' || count(*) FILTER (WHERE tenant_id = %L) FROM public.whatsapp_consents$q$, tA, tB))
        = '0:' || v_nb);
      PERFORM pg_temp.zz_chk('R3 cliente de tienda ve 0',
        pg_temp.zz_q(jCus, 'authenticated', 'SELECT count(*) FROM public.whatsapp_consents') = '0');
      PERFORM pg_temp.zz_chk('R4 staff de A sin clientes.view ve 0',
        pg_temp.zz_q(jNo, 'authenticated', 'SELECT count(*) FROM public.whatsapp_consents') = '0');
      PERFORM pg_temp.zz_chk('R1b staff de A (scope all) tambien ve filas sin cliente',
        pg_temp.zz_q(jAdm, 'authenticated', 'SELECT count(*) FROM public.whatsapp_consents WHERE customer_id IS NULL')::bigint
        = (SELECT count(*) FROM public.whatsapp_consents WHERE tenant_id = tA AND customer_id IS NULL)
        AND (SELECT count(*) FROM public.whatsapp_consents WHERE tenant_id = tA AND customer_id IS NULL) > 0);
      IF v_users THEN
        -- R10 vendedor con scope 'own': solo los consentimientos de SUS clientes (cV); ni ajenos ni sin cliente
        SELECT count(*) INTO v_n FROM public.whatsapp_consents WHERE customer_id = cV;
        PERFORM pg_temp.zz_chk('R10 vendedor (own) ve solo los de su cliente cV',
          v_n > 0
          AND pg_temp.zz_q(jVen, 'authenticated',
                format($q$SELECT count(*) FILTER (WHERE customer_id = %L) || ':' || count(*) FILTER (WHERE customer_id IS DISTINCT FROM %L) FROM public.whatsapp_consents$q$, cV, cV))
              = v_n || ':0');
      END IF;

      v_snap1 := pg_temp.zz_snap2a();
      PERFORM pg_temp.zz_ex('R5 anon SELECT consents', pg_temp.zz_try(c_anon, 'anon', 'SELECT count(*) FROM public.whatsapp_consents'), '42501');
      PERFORM pg_temp.zz_ex('R5 authenticated SELECT templates', pg_temp.zz_try(jAdm, 'authenticated', 'SELECT count(*) FROM public.whatsapp_templates'), '42501');
      PERFORM pg_temp.zz_ex('R6 staff INSERT consents',
        pg_temp.zz_try(jAdm, 'authenticated', format($q$INSERT INTO public.whatsapp_consents (tenant_id, customer_id, category, status, source, note, actor) VALUES (%L, %L, 'marketing', 'opted_in', 'staff', 'directo', %L)$q$, tA, cA, uAdm)), '42501');
      PERFORM pg_temp.zz_ex('R6 staff UPDATE consents',
        pg_temp.zz_try(jAdm, 'authenticated', format('UPDATE public.whatsapp_consents SET status = status WHERE tenant_id = %L', tA)), '42501');
      PERFORM pg_temp.zz_ex('R6 staff DELETE consents',
        pg_temp.zz_try(jAdm, 'authenticated', format('DELETE FROM public.whatsapp_consents WHERE tenant_id = %L', tA)), '42501');
      PERFORM pg_temp.zz_ex('R6 staff UPDATE templates',
        pg_temp.zz_try(jAdm, 'authenticated', format('UPDATE public.whatsapp_templates SET enabled = true WHERE tenant_id = %L', tA)), '42501');

      FOREACH v_t IN ARRAY ARRAY[
          format(c_cur, tA, cA, NULL, 'utility'),
          format(c_rec, tA, cA, NULL, 'utility', 'opted_out', 'wamid.zzR'),
          format(c_cin, tA, ARRAY['wamid.zzR']),
          format(c_mp, gen_random_uuid()),
          format(c_enq, tA, 'order_status', 'k-rls', wa1, 'text', '{}', NULL, NULL, cA, 'utility'),
          format(c_clm, 50, 120),
          format(c_fin, gen_random_uuid(), gen_random_uuid(), 'cancelled', NULL, NULL, NULL, NULL)]
      LOOP
        PERFORM pg_temp.zz_ex(format('R7 authenticated EXECUTE: %s', left(v_t, 70)), pg_temp.zz_try(jAdm, 'authenticated', v_t), '42501');
        PERFORM pg_temp.zz_ex(format('R7 anon EXECUTE: %s', left(v_t, 70)), pg_temp.zz_try(c_anon, 'anon', v_t), '42501');
      END LOOP;
      FOREACH v_t IN ARRAY ARRAY[
          format(c_scc, cA, 'marketing', 'opted_in', 'nota anon'),
          format(c_upt, 'order_status', 'estado_pedido', 'es', c_keys, true),
          c_lst]
      LOOP
        PERFORM pg_temp.zz_ex(format('R8 anon EXECUTE: %s', left(v_t, 70)), pg_temp.zz_try(c_anon, 'anon', v_t), '42501');
      END LOOP;
      -- (EXECUTE de fn_whatsapp_order_status se verifica en la seccion A: llamarla fuera de un trigger da 0A000)
      PERFORM pg_temp.zz_chk('R9 tras los intentos de anon / authenticated consents y templates quedaron IDENTICOS',
        v_snap1 = pg_temp.zz_snap2a());

      -- ============================================================== U. RPCs de staff con usuarios reales
      -- (auth.users + user_profiles se crean en los fixtures; sin privilegio, v_users = false y se omite)
      IF v_users THEN
        -- U1 staff de A con clientes.edit registra consentimiento (source staff, actor, nota)
        v_res := pg_temp.zz_q(jAdm, 'authenticated', format(c_scc, cA, 'marketing', 'opted_in', '  Aceptó por teléfono  '));
        v_j := pg_temp.zz_json(v_res);
        PERFORM pg_temp.zz_chk('U1 set_customer_whatsapp_consent OK: ' || left(coalesce(v_res, 'NULL'), 200),
          v_j ->> 'status' = 'opted_in' AND v_j ->> 'source' = 'staff'
          AND EXISTS (SELECT 1 FROM public.whatsapp_consents
                       WHERE id = (v_j ->> 'id')::uuid AND tenant_id = tA AND customer_id = cA AND source = 'staff'
                         AND actor = uAdm AND note = 'Aceptó por teléfono' AND evidence_wamid IS NULL));
        SELECT count(*) INTO v_n FROM public.whatsapp_consents WHERE customer_id = cA;
        PERFORM pg_temp.zz_ex('U2 staff de B sobre cliente de A', pg_temp.zz_try(jAdB, 'authenticated', format(c_scc, cA, 'marketing', 'opted_out', 'nota ajena')), 'P0002');
        PERFORM pg_temp.zz_ex('U3 nota de 2 caracteres', pg_temp.zz_try(jAdm, 'authenticated', format(c_scc, cA, 'marketing', 'opted_out', 'ab')), '22023');
        PERFORM pg_temp.zz_ex('U3b categoria invalida', pg_temp.zz_try(jAdm, 'authenticated', format(c_scc, cA, 'promo', 'opted_out', 'nota ok')), '22023');
        PERFORM pg_temp.zz_ex('U4 sin clientes.edit', pg_temp.zz_try(jNo, 'authenticated', format(c_scc, cA, 'marketing', 'opted_out', 'nota ok')), '42501');
        PERFORM pg_temp.zz_ex('U5 cliente de tienda (sin perfil interno)', pg_temp.zz_try(jCus, 'authenticated', format(c_scc, cA, 'marketing', 'opted_out', 'nota ok')), '42501');
        PERFORM pg_temp.zz_chk('U2-U5 no guardaron nada', (SELECT count(*) FROM public.whatsapp_consents WHERE customer_id = cA) = v_n);

        -- U6 plantillas: admin guarda; no admin y nombre invalido fallan sin cambiar nada
        v_res := pg_temp.zz_q(jAdm, 'authenticated', format(c_upt, 'order_status', 'estado_pedido_v2', 'es', c_keys, false));
        v_j := pg_temp.zz_json(v_res);
        PERFORM pg_temp.zz_chk('U6 admin upsert: categoria derivada y fila actualizada: ' || left(coalesce(v_res, 'NULL'), 200),
          v_j ->> 'category' = 'utility' AND v_j ->> 'template_name' = 'estado_pedido_v2'
          AND (SELECT count(*) FROM public.whatsapp_templates WHERE tenant_id = tA AND event_type = 'order_status') = 1
          AND (SELECT NOT enabled AND updated_by = uAdm FROM public.whatsapp_templates WHERE tenant_id = tA AND event_type = 'order_status'));
        v_snap1 := pg_temp.zz_snap2a();
        PERFORM pg_temp.zz_ex('U7 no admin upsert', pg_temp.zz_try(jNo, 'authenticated', format(c_upt, 'order_status', 'hack', 'es', c_keys, true)), '42501');
        PERFORM pg_temp.zz_ex('U7 no admin list', pg_temp.zz_try(jNo, 'authenticated', c_lst), '42501');
        PERFORM pg_temp.zz_ex('U8 nombre "Estado Pedido"', pg_temp.zz_try(jAdm, 'authenticated', format(c_upt, 'order_status', 'Estado Pedido', 'es', c_keys, true)), '23514');
        PERFORM pg_temp.zz_ex('U8b evento invalido', pg_temp.zz_try(jAdm, 'authenticated', format(c_upt, 'promo', 'x', 'es', c_keys, true)), '22023');
        PERFORM pg_temp.zz_ex('U8c clave fuera de la lista', pg_temp.zz_try(jAdm, 'authenticated', format(c_upt, 'order_status', 'x', 'es', ARRAY['customer_name'], true)), '23514');
        PERFORM pg_temp.zz_chk('U7-U8 no cambiaron nada', v_snap1 = pg_temp.zz_snap2a());
        PERFORM pg_temp.zz_chk('U9 list de admin A: solo sus 2 plantillas',
          jsonb_array_length(pg_temp.zz_json(pg_temp.zz_q(jAdm, 'authenticated', c_lst))) = 2);
        PERFORM pg_temp.zz_chk('U9 list de admin B: solo la suya (Y10), ninguna de A',
          (SELECT count(*) FROM jsonb_array_elements(pg_temp.zz_json(pg_temp.zz_q(jAdB, 'authenticated', c_lst))) e
            WHERE e ->> 'template_name' = 'estado_pedido')
          = (SELECT count(*) FROM public.whatsapp_templates WHERE tenant_id = tB)
          AND jsonb_array_length(pg_temp.zz_json(pg_temp.zz_q(jAdB, 'authenticated', c_lst)))
          = (SELECT count(*) FROM public.whatsapp_templates WHERE tenant_id = tB));
      END IF;
    END IF;

    SELECT string_agg(msg, E'\n - ') INTO v_fail FROM zz_fail2a;
    RAISE EXCEPTION 'wa2a_sentinel' USING ERRCODE = 'ZZ001', DETAIL = coalesce(v_fail, '');
  EXCEPTION WHEN SQLSTATE 'ZZ001' THEN
    GET STACKED DIAGNOSTICS v_fail = PG_EXCEPTION_DETAIL;   -- fixtures, GUCs, rol y constraint temporal deshechos
  END;

  PERFORM set_config('request.jwt.claims', '', true);

  IF NOT v_svc THEN
    RAISE NOTICE 'WA2A VERIFY: bloque service_role OMITIDO (consent / enqueue / claim / finish / claim_inbound sin probar en ejecucion)';
  END IF;
  IF NOT v_rls THEN
    RAISE NOTICE 'WA2A VERIFY: bloque RLS OMITIDO (faltan los roles anon / authenticated)';
  END IF;
  IF NOT v_users THEN
    RAISE NOTICE 'WA2A VERIFY: bloques T (trigger de pedidos), U (staff) y R10 (vendedor) OMITIDOS (sin privilegio sobre auth.users)';
  END IF;
  PERFORM set_config('wa2a.behavior',
    CASE WHEN v_svc AND v_rls AND v_users THEN 'ran'
         ELSE format('skipped: service_role=%s rls=%s users=%s', v_svc, v_rls, v_users) END, true);

  IF coalesce(v_fail, '') <> '' THEN
    RAISE EXCEPTION E'WA2A VERIFY FAIL (comportamiento):\n - %', v_fail;
  END IF;
END
$verify_behavior_2a$;

COMMIT;
