-- =============================================================================
-- WhatsApp core (change: whatsapp-bot) - nucleo agnostico de proveedor, INERTE al aplicarse
--
-- QUE CREA
--   Tablas (RLS activada, UNA policy de SELECT para staff del tenant con pedidos.view, sin policies de
--   escritura; anon nada, authenticated solo SELECT, service_role SELECT/INSERT/UPDATE/DELETE):
--     * whatsapp_accounts       un numero por tenant (UNIQUE tenant_id, UNIQUE phone_number_id),
--                               enabled DEFAULT false (feature flag), retention_days NULL (pregunta abierta)
--     * whatsapp_conversations  (account_id, wa_id) unico; last_inbound_at = ventana de 24h
--     * whatsapp_messages       wamid UNIQUE (dedupe); estados monotonos por status_rank
--                               (sent 1 < delivered 2 < read 3 < failed 9); placeholder kind='status_only'
--     * whatsapp_outbox         cola de salida: dedupe UNIQUE(tenant_id, dedupe_key), lease con lease_token,
--                               status pending | sending | sent | template_required | dead | cancelled
--   D-BSUID: Meta puede identificar al cliente solo por su BSUID (user_id) y omitir el telefono. wa_id /
--     to_wa_id son nullable, hay user_id / to_user_id y cada fila exige al menos uno. La conversacion es
--     unica por (account_id, contact_key = COALESCE(wa_id, 'bsuid:' || user_id)); como hay UNIQUE(tenant_id)
--     en whatsapp_accounts, eso equivale a "por tenant".
--   RPCs (SECURITY INVOKER, search_path fijo, EXECUTE SOLO service_role; service_role ya tiene BYPASSRLS):
--     * whatsapp_ingest(p_phone_number_id, p_events)          webhook -> mensajes, ecos, estados
--     * whatsapp_enqueue_outbound(...)                         productores -> outbox (rechaza si disabled)
--     * whatsapp_outbox_claim(p_limit, p_lease_seconds)        sender: FOR UPDATE OF o SKIP LOCKED + lease
--     * whatsapp_outbox_finish(p_id, p_lease_token, ...)       sender: cierra SOLO con el lease_token vigente
--
-- INERTE EN PRODUCCION: cero filas, enabled false, sin triggers (en orders ni en estas tablas), sin
--   CREATE EXTENSION (pg_cron / pg_net se habilitan desde el runbook, design D9), sin cron.schedule.
--   ACTIVACION: supabase/runbooks/whatsapp-bot.md (manual).
--
-- ORDEN DE MERGE (W5): R3b (20261225090000, rama feat/tienda-web-clientes) va a main ANTES que esta
--   migracion; si no, `db push` rechaza una migracion mas vieja sin aplicar. Si whatsapp debe ir primero,
--   renombrar la migracion (no pusheada) de R3b a un timestamp posterior. Sin dependencia de objetos de R3b.
--
-- lock_timeout 3s: las FK a tenants / customers / orders toman locks sobre esas tablas; si hay trafico
--   que los retiene, la migracion falla rapido (reintentar) en vez de encolar y bloquear el panel.
--
-- AUTOVERIFICACION (cualquier fallo => RAISE EXCEPTION => rollback total; un push a main aplica en PROD)
--   A. catalogo: 4 tablas, RLS, exactamente 1 policy SELECT por tabla con su qual, ACLs (anon nada,
--      authenticated solo SELECT, service_role SIUD, PUBLIC nada), UNIQUEs, CHECKs, defaults, FKs,
--      indices, 4 RPCs (firma exacta, INVOKER, search_path, EXECUTE solo service_role, texto clave),
--      inercia (tablas vacias, sin triggers, sin job de cron whatsapp, sin extensiones nuevas).
--   B. comportamiento con fixtures (centinela ZZ001, todo se deshace): ingest (dedupe, lote con
--      duplicados, estados fuera de orden, failed terminal, placeholder status_only, ventana que no
--      retrocede, ecos sin ventana, pnid desconocido, cuenta disabled), enqueue (disabled, no_account,
--      duplicate), claim (limite y clamp, lease, disabled, futuro, lease vencido, agotados -> dead, dos
--      claims sin solape), finish (token ajeno, sent + mensaje, upgrade de placeholder, pending, dead,
--      template_required, agotado), CHECKs 23514, RLS (staff A/B, cliente de tienda, sin permiso, anon,
--      escrituras y EXECUTE de authenticated/anon => 42501). El bloque service_role se OMITE (NOTICE)
--      solo si no se puede SET ROLE service_role; el de RLS solo si faltan los roles anon/authenticated.
--
-- Rollback: supabase/rollback/20261228090000_whatsapp_core.down.sql
-- Requiere: get_auth_tenant_id (20261130090000), has_permission (20261124090000), tenants, customers, orders.
-- =============================================================================

BEGIN;

SET LOCAL lock_timeout = '3s';

-- extensiones presentes ANTES de esta migracion (la seccion A exige que no aparezca ninguna nueva)
DO $wa_pre$
BEGIN
  PERFORM set_config('teknergy.wa_ext_before',
                     coalesce((SELECT string_agg(e.extname::text, ',' ORDER BY e.extname) FROM pg_extension e), ''),
                     true);
END
$wa_pre$;

-- >>> IMPLEMENTACION

-- -----------------------------------------------------------------------------
-- 1. Tablas
--    Identidad del cliente (D-BSUID): Meta puede mandar el BSUID (`user_id`, business-scoped user id) y
--    OMITIR el telefono (`wa_id`). Por eso wa_id es nullable y toda fila exige wa_id O user_id.
--    La conversacion es unica por (account_id, contact_key) con contact_key = COALESCE(wa_id, 'bsuid:'||user_id)
--    (columna generada). account_id equivale a tenant porque whatsapp_accounts tiene UNIQUE(tenant_id).
-- -----------------------------------------------------------------------------
CREATE TABLE public.whatsapp_accounts (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid        NOT NULL UNIQUE REFERENCES public.tenants(id) ON DELETE CASCADE,
  phone_number_id text        NOT NULL UNIQUE CHECK (phone_number_id ~ '^[0-9]{5,30}$'),
  waba_id         text        CHECK (waba_id ~ '^[0-9]{5,30}$'),
  display_phone   text        CHECK (display_phone ~ '^[0-9]{8,15}$'),
  provider        text        NOT NULL DEFAULT 'meta_cloud' CHECK (provider IN ('meta_cloud')),
  enabled         boolean     NOT NULL DEFAULT false,            -- feature flag: apagado hasta el runbook
  retention_days  int         CHECK (retention_days BETWEEN 1 AND 3650),   -- NULL = sin decidir (W3)
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  -- destino de las FK compuestas: una fila hija no puede quedar en un tenant distinto al de su cuenta
  CONSTRAINT whatsapp_accounts_id_tenant_key UNIQUE (id, tenant_id)
);

CREATE TABLE public.whatsapp_conversations (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid        NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  account_id      uuid        NOT NULL,                          -- FK compuesta (account_id, tenant_id)
  wa_id           text        CHECK (wa_id ~ '^[0-9]{6,20}$'),
  user_id         text        CHECK (length(user_id) BETWEEN 1 AND 200 AND user_id !~ '[[:space:]]'),
  contact_key     text        GENERATED ALWAYS AS (COALESCE(wa_id, 'bsuid:' || user_id)) STORED,
  customer_id     uuid        REFERENCES public.customers(id) ON DELETE SET NULL,
  last_inbound_at timestamptz,                                   -- ventana de 24h; solo inbound la mueve
  state           jsonb       NOT NULL DEFAULT '{}'::jsonb,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT whatsapp_conversations_account_tenant_fkey FOREIGN KEY (account_id, tenant_id)
    REFERENCES public.whatsapp_accounts (id, tenant_id) ON DELETE CASCADE,
  CONSTRAINT whatsapp_conversations_contact_chk CHECK (wa_id IS NOT NULL OR user_id IS NOT NULL),
  CONSTRAINT whatsapp_conversations_account_contact_key UNIQUE (account_id, contact_key)
);
CREATE INDEX ix_wa_conversations_user     ON public.whatsapp_conversations (account_id, user_id) WHERE user_id IS NOT NULL;
CREATE INDEX ix_wa_conversations_customer ON public.whatsapp_conversations (customer_id) WHERE customer_id IS NOT NULL;

CREATE TABLE public.whatsapp_messages (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid        NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  account_id      uuid        NOT NULL,                          -- FK compuesta (account_id, tenant_id)
  conversation_id uuid        REFERENCES public.whatsapp_conversations(id) ON DELETE SET NULL,
  outbox_id       uuid,                                          -- FK agregada despues del outbox
  wamid           text        NOT NULL UNIQUE CHECK (length(wamid) BETWEEN 1 AND 200),
  direction       text        NOT NULL CHECK (direction IN ('in', 'out')),
  wa_id           text        CHECK (wa_id ~ '^[0-9]{6,20}$'),
  user_id         text        CHECK (length(user_id) BETWEEN 1 AND 200 AND user_id !~ '[[:space:]]'),
  kind            text        NOT NULL CHECK (kind ~ '^[a-z_]{2,30}$'),   -- text|unsupported|echo|status_only|template
  body            text        CHECK (length(body) <= 4096),
  payload         jsonb,
  status          text        CHECK (status IN ('received', 'sent', 'delivered', 'read', 'failed')),
  status_rank     smallint    NOT NULL DEFAULT 0,                -- sent 1 < delivered 2 < read 3 < failed 9
  status_at       timestamptz,
  error_code      text,
  provider_ts     timestamptz,
  redacted_at     timestamptz,                                   -- retencion futura (W3)
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT whatsapp_messages_account_tenant_fkey FOREIGN KEY (account_id, tenant_id)
    REFERENCES public.whatsapp_accounts (id, tenant_id) ON DELETE CASCADE,
  CONSTRAINT whatsapp_messages_contact_chk CHECK (wa_id IS NOT NULL OR user_id IS NOT NULL)
);
CREATE INDEX ix_wa_messages_conv         ON public.whatsapp_messages (tenant_id, wa_id, created_at DESC);
CREATE INDEX ix_wa_messages_conversation ON public.whatsapp_messages (conversation_id, created_at DESC);   -- incluye BSUID-only
CREATE INDEX ix_wa_messages_outbox       ON public.whatsapp_messages (outbox_id) WHERE outbox_id IS NOT NULL;

CREATE TABLE public.whatsapp_outbox (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid        NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  account_id      uuid        NOT NULL,                          -- FK compuesta (account_id, tenant_id)
  order_id        uuid        REFERENCES public.orders(id) ON DELETE SET NULL,
  event_type      text        NOT NULL CHECK (event_type ~ '^[a-z][a-z0-9_]{2,40}$'),
  dedupe_key      text        NOT NULL CHECK (length(dedupe_key) BETWEEN 1 AND 200),
  to_wa_id        text        CHECK (to_wa_id ~ '^[0-9]{6,20}$'),
  to_user_id      text        CHECK (length(to_user_id) BETWEEN 1 AND 200 AND to_user_id !~ '[[:space:]]'),
  kind            text        NOT NULL DEFAULT 'text' CHECK (kind IN ('text', 'template')),
  payload         jsonb       NOT NULL DEFAULT '{}'::jsonb,
  status          text        NOT NULL DEFAULT 'pending'
                              CHECK (status IN ('pending', 'sending', 'sent', 'template_required', 'dead', 'cancelled')),
  attempts        int         NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts    int         NOT NULL DEFAULT 8 CHECK (max_attempts BETWEEN 1 AND 20),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  lease_until     timestamptz,
  lease_token     uuid,
  last_error_code text,
  last_error      text        CHECK (length(last_error) <= 500),
  sent_wamid      text,
  sent_at         timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT whatsapp_outbox_account_tenant_fkey FOREIGN KEY (account_id, tenant_id)
    REFERENCES public.whatsapp_accounts (id, tenant_id) ON DELETE CASCADE,
  CONSTRAINT whatsapp_outbox_tenant_dedupe_key UNIQUE (tenant_id, dedupe_key),
  CONSTRAINT whatsapp_outbox_contact_chk CHECK (to_wa_id IS NOT NULL OR to_user_id IS NOT NULL),
  CONSTRAINT whatsapp_outbox_lease_chk CHECK ((status = 'sending') = (lease_token IS NOT NULL AND lease_until IS NOT NULL))
);
CREATE INDEX ix_wa_outbox_due   ON public.whatsapp_outbox (next_attempt_at) WHERE status = 'pending';
CREATE INDEX ix_wa_outbox_lease ON public.whatsapp_outbox (lease_until)     WHERE status = 'sending';
CREATE INDEX ix_wa_outbox_order ON public.whatsapp_outbox (order_id)        WHERE order_id IS NOT NULL;   -- FK desde orders

ALTER TABLE public.whatsapp_messages
  ADD CONSTRAINT whatsapp_messages_outbox_id_fkey
  FOREIGN KEY (outbox_id) REFERENCES public.whatsapp_outbox(id) ON DELETE SET NULL;

-- -----------------------------------------------------------------------------
-- 2. RLS y privilegios. Supabase da ALL por default a anon/authenticated/service_role en tablas nuevas
--    de public: se revoca todo y se otorga lo minimo. Sin policies de escritura (solo service_role,
--    que tiene BYPASSRLS, escribe).
-- -----------------------------------------------------------------------------
ALTER TABLE public.whatsapp_accounts      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_messages      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_outbox        ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.whatsapp_accounts, public.whatsapp_conversations, public.whatsapp_messages, public.whatsapp_outbox
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.whatsapp_accounts, public.whatsapp_conversations, public.whatsapp_messages, public.whatsapp_outbox
  TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.whatsapp_accounts, public.whatsapp_conversations, public.whatsapp_messages, public.whatsapp_outbox
  TO service_role;

-- staff del tenant con permiso de ver Pedidos. Un cliente de tienda no tiene claim de tenant
-- (get_auth_tenant_id() = NULL) => 0 filas.
CREATE POLICY whatsapp_accounts_select_staff ON public.whatsapp_accounts
  FOR SELECT TO authenticated
  USING (tenant_id = public.get_auth_tenant_id() AND public.has_permission('pedidos', 'view'));
CREATE POLICY whatsapp_conversations_select_staff ON public.whatsapp_conversations
  FOR SELECT TO authenticated
  USING (tenant_id = public.get_auth_tenant_id() AND public.has_permission('pedidos', 'view'));
CREATE POLICY whatsapp_messages_select_staff ON public.whatsapp_messages
  FOR SELECT TO authenticated
  USING (tenant_id = public.get_auth_tenant_id() AND public.has_permission('pedidos', 'view'));
CREATE POLICY whatsapp_outbox_select_staff ON public.whatsapp_outbox
  FOR SELECT TO authenticated
  USING (tenant_id = public.get_auth_tenant_id() AND public.has_permission('pedidos', 'view'));

-- -----------------------------------------------------------------------------
-- 3. whatsapp_ingest: un lote del webhook para UN phone_number_id (una transaccion).
--    p_events = {"messages": [...], "echoes": [...], "statuses": [...]} con eventos normalizados por
--    _shared/whatsappInbound.ts: {wamid, wa_id?, user_id?, timestamp (ISO), kind, body, payload} y para
--    estados {wamid, wa_id?, user_id?, timestamp, status, error_code, payload}. wa_id y/o user_id (BSUID).
--    Un evento invalido se SALTA (skipped) en vez de abortar: abortar => 500 => Meta reintenta para siempre.
--    Devuelve {found, enabled, tenant_id, inserted, duplicates, echoes_stored, statuses_applied, skipped}.
--    NUNCA encola salida (la cuenta disabled igual guarda mensajes).
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.whatsapp_ingest(p_phone_number_id text, p_events jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_acc     record;
  v_ev      record;
  v_e       jsonb;
  v_wamid   text;
  v_wa      text;
  v_uid     text;
  v_ts      timestamptz;
  v_kind    text;
  v_status  text;
  v_rank    smallint;
  v_msg     uuid;
  v_conv    uuid;
  v_cwa     text;
  v_win     timestamptz;
  v_n       int;
  v_ins     int := 0;
  v_dup     int := 0;
  v_echo    int := 0;
  v_applied int := 0;
  v_skip    int := 0;
BEGIN
  IF p_phone_number_id IS NULL OR p_events IS NULL OR jsonb_typeof(p_events) <> 'object' THEN
    RAISE EXCEPTION 'invalid_events: se espera un objeto {messages, echoes, statuses}' USING ERRCODE = '22023';
  END IF;

  -- el tenant sale SOLO de la cuenta del phone_number_id (nunca del contenido del cliente)
  SELECT a.id, a.tenant_id, a.enabled INTO v_acc
    FROM public.whatsapp_accounts a
   WHERE a.phone_number_id = p_phone_number_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('found', false, 'enabled', false, 'tenant_id', NULL, 'inserted', 0, 'duplicates', 0,
                              'echoes_stored', 0, 'statuses_applied', 0, 'skipped', 0);
  END IF;

  -- ---------------------------------------------------------------- mensajes entrantes y ecos
  FOR v_ev IN
    SELECT x.value AS e, 'in'::text AS src
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_events -> 'messages') = 'array' THEN p_events -> 'messages' ELSE '[]'::jsonb END) x
    UNION ALL
    SELECT x.value, 'echo'
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_events -> 'echoes') = 'array' THEN p_events -> 'echoes' ELSE '[]'::jsonb END) x
  LOOP
    v_e     := v_ev.e;
    v_wamid := v_e ->> 'wamid';
    v_wa    := nullif(v_e ->> 'wa_id', '');
    v_uid   := nullif(v_e ->> 'user_id', '');
    v_ts    := NULL;
    BEGIN
      v_ts := (v_e ->> 'timestamp')::timestamptz;
    EXCEPTION WHEN data_exception THEN
      v_ts := NULL;
    END;
    IF jsonb_typeof(v_e) <> 'object' OR v_wamid IS NULL OR length(v_wamid) NOT BETWEEN 1 AND 200 OR v_ts IS NULL
       OR (v_wa IS NULL AND v_uid IS NULL)
       OR (v_wa IS NOT NULL AND v_wa !~ '^[0-9]{6,20}$')
       OR (v_uid IS NOT NULL AND (length(v_uid) > 200 OR v_uid ~ '[[:space:]]')) THEN
      v_skip := v_skip + 1;
      CONTINUE;
    END IF;

    IF v_ev.src = 'in' THEN
      v_kind := coalesce(v_e ->> 'kind', 'unsupported');
      IF v_kind !~ '^[a-z_]{2,30}$' OR v_kind IN ('echo', 'status_only') THEN
        v_kind := 'unsupported';
      END IF;
      v_msg := NULL;
      INSERT INTO public.whatsapp_messages AS m
             (tenant_id, account_id, wamid, direction, wa_id, user_id, kind, body, payload, status, status_rank, status_at, provider_ts)
      VALUES (v_acc.tenant_id, v_acc.id, v_wamid, 'in', v_wa, v_uid, v_kind, left(v_e ->> 'body', 4096), v_e -> 'payload',
              'received', 0, v_ts, v_ts)
      ON CONFLICT (wamid) DO NOTHING
      RETURNING m.id INTO v_msg;
      IF v_msg IS NULL THEN
        v_dup := v_dup + 1;        -- reintento / duplicado: sin segundo efecto
        CONTINUE;
      END IF;
      v_ins := v_ins + 1;
    END IF;

    -- conversacion: primero la del telefono (contact_key = wa_id usa el indice unico; un BSUID-only tiene
    -- clave 'bsuid:...' y nunca coincide), despues por BSUID; si no existe se crea. Solo el inbound mueve
    -- la ventana (GREATEST: nunca retrocede) y con tope now() + 5 min (un timestamp futuro erroneo no deja
    -- la ventana abierta para siempre; el valor crudo queda en provider_ts). Se completa user_id si faltaba
    -- y, si la conversacion era BSUID-only y no hay otra con ese telefono, se le asigna wa_id (merge).
    v_win := CASE WHEN v_ev.src = 'in' THEN LEAST(v_ts, now() + interval '5 minutes') END;
    v_conv := NULL;
    SELECT c.id, c.wa_id INTO v_conv, v_cwa
      FROM public.whatsapp_conversations c
     WHERE c.account_id = v_acc.id
       AND ((v_wa IS NOT NULL AND c.contact_key = v_wa) OR (v_uid IS NOT NULL AND c.user_id = v_uid))
     ORDER BY coalesce(v_wa IS NOT NULL AND c.contact_key = v_wa, false) DESC, c.created_at, c.id
     LIMIT 1
       FOR UPDATE;
    IF v_conv IS NULL THEN
      INSERT INTO public.whatsapp_conversations AS c (tenant_id, account_id, wa_id, user_id, last_inbound_at)
      VALUES (v_acc.tenant_id, v_acc.id, v_wa, v_uid, v_win)
      ON CONFLICT (account_id, contact_key) DO UPDATE
         SET last_inbound_at = GREATEST(c.last_inbound_at, EXCLUDED.last_inbound_at),
             user_id         = COALESCE(c.user_id, EXCLUDED.user_id),
             updated_at      = now()
      RETURNING c.id INTO v_conv;
    ELSE
      IF v_cwa IS NULL AND v_wa IS NOT NULL THEN
        BEGIN   -- merge BSUID-only -> telefono; una carrera con otra conversacion del telefono no aborta el lote
          UPDATE public.whatsapp_conversations c SET wa_id = v_wa, updated_at = now() WHERE c.id = v_conv;
        EXCEPTION WHEN unique_violation THEN
          NULL;
        END;
      END IF;
      IF v_ev.src = 'in' OR v_uid IS NOT NULL THEN
        UPDATE public.whatsapp_conversations c
           SET last_inbound_at = GREATEST(c.last_inbound_at, v_win),
               user_id         = COALESCE(c.user_id, v_uid),
               updated_at      = now()
         WHERE c.id = v_conv;
      END IF;
    END IF;

    IF v_ev.src = 'in' THEN
      UPDATE public.whatsapp_messages m SET conversation_id = v_conv WHERE m.id = v_msg;
    ELSE
      -- eco (mensaje enviado desde la app del negocio): saliente, no mueve la ventana. Si un estado llego
      -- antes, mejora el placeholder status_only conservando su estado.
      INSERT INTO public.whatsapp_messages AS m
             (tenant_id, account_id, conversation_id, wamid, direction, wa_id, user_id, kind, body, payload,
              status, status_rank, status_at, provider_ts)
      VALUES (v_acc.tenant_id, v_acc.id, v_conv, v_wamid, 'out', v_wa, v_uid, 'echo', left(v_e ->> 'body', 4096), v_e -> 'payload',
              'sent', 1, v_ts, v_ts)
      ON CONFLICT (wamid) DO UPDATE
         SET kind            = 'echo',
             body            = EXCLUDED.body,
             payload         = EXCLUDED.payload,
             provider_ts     = EXCLUDED.provider_ts,
             conversation_id = COALESCE(m.conversation_id, EXCLUDED.conversation_id),
             wa_id           = COALESCE(m.wa_id, EXCLUDED.wa_id),
             user_id         = COALESCE(m.user_id, EXCLUDED.user_id)
       WHERE m.kind = 'status_only' AND m.account_id = EXCLUDED.account_id;
      GET DIAGNOSTICS v_n = ROW_COUNT;
      v_echo := v_echo + v_n;
    END IF;
  END LOOP;

  -- ---------------------------------------------------------------- estados (monotonos; failed terminal)
  FOR v_e IN
    SELECT x.value
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_events -> 'statuses') = 'array' THEN p_events -> 'statuses' ELSE '[]'::jsonb END) x
  LOOP
    v_wamid  := v_e ->> 'wamid';
    v_wa     := nullif(v_e ->> 'wa_id', '');
    v_uid    := nullif(v_e ->> 'user_id', '');
    v_status := v_e ->> 'status';
    v_rank   := CASE v_status WHEN 'sent' THEN 1 WHEN 'delivered' THEN 2 WHEN 'read' THEN 3 WHEN 'failed' THEN 9 END;
    v_ts     := NULL;
    BEGIN
      v_ts := (v_e ->> 'timestamp')::timestamptz;
    EXCEPTION WHEN data_exception THEN
      v_ts := NULL;
    END;
    IF jsonb_typeof(v_e) <> 'object' OR v_wamid IS NULL OR length(v_wamid) NOT BETWEEN 1 AND 200 OR v_ts IS NULL OR v_rank IS NULL
       OR (v_wa IS NOT NULL AND v_wa !~ '^[0-9]{6,20}$')
       OR (v_uid IS NOT NULL AND (length(v_uid) > 200 OR v_uid ~ '[[:space:]]')) THEN
      v_skip := v_skip + 1;
      CONTINUE;
    END IF;

    -- sin telefono ni BSUID: solo puede avanzar un mensaje que YA existe (no hay con que crear el placeholder)
    IF v_wa IS NULL AND v_uid IS NULL THEN
      UPDATE public.whatsapp_messages m
         SET status = v_status, status_rank = v_rank, status_at = v_ts,
             error_code = CASE WHEN v_status = 'failed' THEN left(v_e ->> 'error_code', 50) END
       WHERE m.wamid = v_wamid AND m.status_rank < v_rank AND m.direction = 'out' AND m.account_id = v_acc.id;
      GET DIAGNOSTICS v_n = ROW_COUNT;
      IF v_n = 0 THEN
        v_skip := v_skip + 1;
      END IF;
      v_applied := v_applied + v_n;
      CONTINUE;
    END IF;

    -- estado de un wamid desconocido => placeholder status_only (el sender lo mejora al registrar el envio).
    -- Solo avanza (rango mayor), solo mensajes salientes y solo de ESTA cuenta.
    INSERT INTO public.whatsapp_messages AS m
           (tenant_id, account_id, wamid, direction, wa_id, user_id, kind, payload, status, status_rank, status_at, error_code)
    VALUES (v_acc.tenant_id, v_acc.id, v_wamid, 'out', v_wa, v_uid, 'status_only', v_e -> 'payload', v_status, v_rank, v_ts,
            CASE WHEN v_status = 'failed' THEN left(v_e ->> 'error_code', 50) END)
    ON CONFLICT (wamid) DO UPDATE
       SET status      = EXCLUDED.status,
           status_rank = EXCLUDED.status_rank,
           status_at   = EXCLUDED.status_at,
           error_code  = EXCLUDED.error_code
     WHERE m.status_rank < EXCLUDED.status_rank
       AND m.direction = 'out'
       AND m.account_id = EXCLUDED.account_id;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_applied := v_applied + v_n;
  END LOOP;

  RETURN jsonb_build_object('found', true, 'enabled', v_acc.enabled, 'tenant_id', v_acc.tenant_id,
                            'inserted', v_ins, 'duplicates', v_dup, 'echoes_stored', v_echo,
                            'statuses_applied', v_applied, 'skipped', v_skip);
END;
$$;

REVOKE ALL ON FUNCTION public.whatsapp_ingest(text, jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.whatsapp_ingest(text, jsonb) TO service_role;

-- -----------------------------------------------------------------------------
-- 4. whatsapp_enqueue_outbound: hook de los productores (Etapa 1/2). Destinatario por telefono y/o BSUID.
--    Devuelve {enqueued, id, reason: 'disabled' | 'no_account' | 'duplicate' | null}. Nunca falla por duplicado.
-- -----------------------------------------------------------------------------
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

-- -----------------------------------------------------------------------------
-- 5. whatsapp_outbox_claim: el sender reclama hasta p_limit (1..50) filas vencidas de cuentas enabled.
--    (a) filas agotadas (lease vencido o pending con attempts >= max_attempts) => dead.
--    (b) CTE con FOR UPDATE OF o SKIP LOCKED: dos workers nunca reciben la misma fila. Cada fila sale
--        'sending', attempts + 1, lease_token NUEVO y lease_until = now() + lease (30..600 s).
-- -----------------------------------------------------------------------------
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

-- -----------------------------------------------------------------------------
-- 6. whatsapp_outbox_finish: cierra una fila SOLO si sigue 'sending' con ESE lease_token (un worker tardio
--    cuyo lease fue reclamado es un no-op => false). p_result: sent | pending | dead | template_required.
--    pending sin intentos restantes => dead. sent registra/mejora el mensaje saliente.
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

-- >>> AUTOVERIFICACION

-- -----------------------------------------------------------------------------
-- AUTOVERIFICACION A: catalogo
-- -----------------------------------------------------------------------------
DO $verify_catalog$
DECLARE
  c_tables CONSTANT text[] := ARRAY['whatsapp_accounts', 'whatsapp_conversations', 'whatsapp_messages', 'whatsapp_outbox'];
  r       record;
  v_t     text;
  v_rel   regclass;
  v_oid   oid;
  v_n     int;
  v_def   text;
  v_src   text;
BEGIN
  -- ---------------------------------------------------------------- tablas, RLS, policies, ACLs
  FOREACH v_t IN ARRAY c_tables LOOP
    v_rel := to_regclass('public.' || v_t);
    IF v_rel IS NULL THEN
      RAISE EXCEPTION 'WA VERIFY FAIL: falta la tabla public.%', v_t;
    END IF;
    IF NOT (SELECT c.relrowsecurity FROM pg_class c WHERE c.oid = v_rel) THEN
      RAISE EXCEPTION 'WA VERIFY FAIL: % sin RLS', v_t;
    END IF;

    SELECT count(*) INTO v_n FROM pg_policies WHERE schemaname = 'public' AND tablename = v_t;
    SELECT coalesce(qual, '') || ' ## ' || cmd || ' ## ' || permissive || ' ## ' || array_to_string(roles, ',')
           || ' ## ' || coalesce(with_check, '')
      INTO v_def
      FROM pg_policies WHERE schemaname = 'public' AND tablename = v_t AND policyname = v_t || '_select_staff';
    IF v_n <> 1 OR v_def IS NULL
       OR v_def !~* 'tenant_id = (public\.)?get_auth_tenant_id\(\)'
       OR v_def !~* 'has_permission\(''pedidos''(::text)?,\s*''view''(::text)?\)'
       OR v_def ~* '\mOR\M'
       OR v_def NOT ILIKE '%## SELECT ## PERMISSIVE ## authenticated ## ' THEN
      RAISE EXCEPTION 'WA VERIFY FAIL: % debe tener exactamente 1 policy (%_select_staff, SELECT, authenticated, tenant + pedidos.view); hay % / %',
        v_t, v_t, v_n, coalesce(v_def, 'NULL');
    END IF;

    SELECT count(*) INTO v_n
      FROM pg_class c, LATERAL aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
     WHERE c.oid = v_rel AND a.grantee = 0;
    IF v_n <> 0 THEN
      RAISE EXCEPTION 'WA VERIFY FAIL: % tiene privilegios para PUBLIC', v_t;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      IF has_table_privilege('anon', v_rel, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
         OR has_any_column_privilege('anon', v_rel, 'SELECT,INSERT,UPDATE,REFERENCES') THEN
        RAISE EXCEPTION 'WA VERIFY FAIL: anon no debe tener ningun privilegio sobre %', v_t;
      END IF;
    ELSE
      RAISE NOTICE 'WA VERIFY: rol anon inexistente: chequeo de ACL de anon sobre % OMITIDO', v_t;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
      IF NOT has_table_privilege('authenticated', v_rel, 'SELECT')
         OR has_table_privilege('authenticated', v_rel, 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
         OR has_any_column_privilege('authenticated', v_rel, 'INSERT,UPDATE,REFERENCES') THEN
        RAISE EXCEPTION 'WA VERIFY FAIL: authenticated debe tener SOLO SELECT sobre %', v_t;
      END IF;
    ELSE
      RAISE NOTICE 'WA VERIFY: rol authenticated inexistente: chequeo de ACL de authenticated sobre % OMITIDO', v_t;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
      IF NOT has_table_privilege('service_role', v_rel, 'SELECT')
         OR NOT has_table_privilege('service_role', v_rel, 'INSERT')
         OR NOT has_table_privilege('service_role', v_rel, 'UPDATE')
         OR NOT has_table_privilege('service_role', v_rel, 'DELETE')
         OR has_table_privilege('service_role', v_rel, 'TRUNCATE,TRIGGER') THEN
        RAISE EXCEPTION 'WA VERIFY FAIL: service_role debe tener exactamente SELECT/INSERT/UPDATE/DELETE sobre % (sin TRUNCATE/TRIGGER)', v_t;
      END IF;
    ELSE
      RAISE NOTICE 'WA VERIFY: rol service_role inexistente: chequeo de ACL de service_role sobre % OMITIDO', v_t;
    END IF;

    -- FK a tenants con ON DELETE CASCADE (todas las tablas)
    IF NOT EXISTS (SELECT 1 FROM pg_constraint c
                    WHERE c.conrelid = v_rel AND c.contype = 'f' AND c.confrelid = 'public.tenants'::regclass
                      AND c.confdeltype = 'c') THEN
      RAISE EXCEPTION 'WA VERIFY FAIL: % sin FK tenant_id -> tenants ON DELETE CASCADE', v_t;
    END IF;

    -- inercia: sin filas y sin triggers de usuario
    EXECUTE format('SELECT count(*) FROM public.%I', v_t) INTO v_n;
    IF v_n <> 0 THEN
      RAISE EXCEPTION 'WA VERIFY FAIL: % debe quedar vacia (sin seed); tiene % filas', v_t, v_n;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = v_rel AND NOT t.tgisinternal) THEN
      RAISE EXCEPTION 'WA VERIFY FAIL: % no debe tener triggers', v_t;
    END IF;
  END LOOP;

  -- ---------------------------------------------------------------- columnas clave
  FOR r IN SELECT * FROM (VALUES
      ('whatsapp_accounts',      'enabled',         'boolean'),
      ('whatsapp_accounts',      'retention_days',  'integer'),
      ('whatsapp_accounts',      'phone_number_id', 'text'),
      ('whatsapp_conversations', 'last_inbound_at', 'timestamp with time zone'),
      ('whatsapp_conversations', 'customer_id',     'uuid'),
      ('whatsapp_messages',      'status_rank',     'smallint'),
      ('whatsapp_messages',      'redacted_at',     'timestamp with time zone'),
      ('whatsapp_messages',      'outbox_id',       'uuid'),
      ('whatsapp_outbox',        'lease_token',     'uuid'),
      ('whatsapp_outbox',        'lease_until',     'timestamp with time zone'),
      ('whatsapp_outbox',        'next_attempt_at', 'timestamp with time zone'),
      ('whatsapp_outbox',        'order_id',        'uuid'),
      ('whatsapp_conversations', 'user_id',         'text'),
      ('whatsapp_conversations', 'contact_key',     'text'),
      ('whatsapp_messages',      'user_id',         'text'),
      ('whatsapp_outbox',        'to_user_id',      'text')
    ) AS t(tbl, col, typ)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                    WHERE table_schema = 'public' AND table_name = r.tbl AND column_name = r.col AND data_type = r.typ) THEN
      RAISE EXCEPTION 'WA VERIFY FAIL: falta %.% (%)', r.tbl, r.col, r.typ;
    END IF;
  END LOOP;

  -- D-BSUID: el cliente se identifica por wa_id y/o user_id => ambas columnas nullable
  FOR r IN SELECT * FROM (VALUES
      ('whatsapp_conversations', 'wa_id'), ('whatsapp_conversations', 'user_id'),
      ('whatsapp_messages',      'wa_id'), ('whatsapp_messages',      'user_id'),
      ('whatsapp_outbox',        'to_wa_id'), ('whatsapp_outbox',     'to_user_id')
    ) AS t(tbl, col)
  LOOP
    IF (SELECT a.attnotnull FROM pg_attribute a WHERE a.attrelid = ('public.' || r.tbl)::regclass AND a.attname = r.col) THEN
      RAISE EXCEPTION 'WA VERIFY FAIL: %.% debe ser nullable (D-BSUID)', r.tbl, r.col;
    END IF;
  END LOOP;

  -- contact_key generada: COALESCE(wa_id, 'bsuid:' || user_id)
  SELECT pg_get_expr(d.adbin, d.adrelid) INTO v_def
    FROM pg_attribute a JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
   WHERE a.attrelid = 'public.whatsapp_conversations'::regclass AND a.attname = 'contact_key' AND a.attgenerated = 's';
  IF v_def IS NULL OR v_def !~* 'COALESCE\(wa_id,\s*\(''bsuid:''(::text)?\s*\|\|\s*user_id\)\)' THEN
    RAISE EXCEPTION 'WA VERIFY FAIL: whatsapp_conversations.contact_key debe ser GENERATED COALESCE(wa_id, ''bsuid:'' || user_id) STORED (es %)', coalesce(v_def, 'NULL');
  END IF;

  -- defaults: enabled false NOT NULL (feature flag apagado), outbox pending / 0 / 8
  FOR r IN SELECT * FROM (VALUES
      ('whatsapp_accounts', 'enabled',      'false'),
      ('whatsapp_outbox',   'status',       '''pending''::text'),
      ('whatsapp_outbox',   'attempts',     '0'),
      ('whatsapp_outbox',   'max_attempts', '8')
    ) AS t(tbl, col, dflt)
  LOOP
    SELECT pg_get_expr(d.adbin, d.adrelid) INTO v_def
      FROM pg_attribute a JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
     WHERE a.attrelid = ('public.' || r.tbl)::regclass AND a.attname = r.col AND a.attnotnull;
    IF v_def IS DISTINCT FROM r.dflt THEN
      RAISE EXCEPTION 'WA VERIFY FAIL: %.% debe ser NOT NULL DEFAULT % (es %)', r.tbl, r.col, r.dflt, coalesce(v_def, 'NULL');
    END IF;
  END LOOP;

  -- ---------------------------------------------------------------- UNIQUEs
  FOR r IN SELECT * FROM (VALUES
      ('whatsapp_accounts',      ARRAY['tenant_id']),
      ('whatsapp_accounts',      ARRAY['phone_number_id']),
      ('whatsapp_accounts',      ARRAY['id', 'tenant_id']),
      ('whatsapp_conversations', ARRAY['account_id', 'contact_key']),
      ('whatsapp_messages',      ARRAY['wamid']),
      ('whatsapp_outbox',        ARRAY['tenant_id', 'dedupe_key'])
    ) AS t(tbl, cols)
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint c
       WHERE c.conrelid = ('public.' || r.tbl)::regclass AND c.contype = 'u'
         AND (SELECT array_agg(a.attname::text ORDER BY k.ord)
                FROM unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord)
                JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum) = r.cols
    ) THEN
      RAISE EXCEPTION 'WA VERIFY FAIL: falta UNIQUE % en %', r.cols, r.tbl;
    END IF;
  END LOOP;

  -- ---------------------------------------------------------------- CHECKs (un CHECK que contenga ambos fragmentos)
  FOR r IN SELECT * FROM (VALUES
      ('whatsapp_accounts',      'phone_number_id', '^[0-9]{5,30}$'),
      ('whatsapp_accounts',      'provider',        'meta_cloud'),
      ('whatsapp_accounts',      'retention_days',  '3650'),
      ('whatsapp_conversations', 'wa_id',           '^[0-9]{6,20}$'),
      ('whatsapp_messages',      'wa_id',           '^[0-9]{6,20}$'),
      ('whatsapp_messages',      'direction',       '''out'''),
      ('whatsapp_messages',      'status',          '''delivered'''),
      ('whatsapp_messages',      'body',            '4096'),
      ('whatsapp_messages',      'wamid',           '200'),
      ('whatsapp_outbox',        'to_wa_id',        '^[0-9]{6,20}$'),
      ('whatsapp_outbox',        'status',          '''template_required'''),
      ('whatsapp_outbox',        'max_attempts',    '20'),
      ('whatsapp_outbox',        'last_error',      '500'),
      ('whatsapp_outbox',        'lease_token IS NOT NULL', 'lease_until IS NOT NULL'),
      ('whatsapp_conversations', 'wa_id IS NOT NULL',       'user_id IS NOT NULL'),
      ('whatsapp_messages',      'wa_id IS NOT NULL',       'user_id IS NOT NULL'),
      ('whatsapp_outbox',        'to_wa_id IS NOT NULL',    'to_user_id IS NOT NULL'),
      ('whatsapp_conversations', 'user_id',                 '200'),
      ('whatsapp_messages',      'user_id',                 '200'),
      ('whatsapp_outbox',        'to_user_id',              '200')
    ) AS t(tbl, frag1, frag2)
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint c
       WHERE c.conrelid = ('public.' || r.tbl)::regclass AND c.contype = 'c'
         AND strpos(pg_get_constraintdef(c.oid), r.frag1) > 0
         AND strpos(pg_get_constraintdef(c.oid), r.frag2) > 0
    ) THEN
      RAISE EXCEPTION 'WA VERIFY FAIL: falta el CHECK de %.% (%)', r.tbl, r.frag1, r.frag2;
    END IF;
  END LOOP;

  -- status del outbox: los 6 valores del design y ninguno mas (sin 'retry' ni 'failed')
  SELECT pg_get_constraintdef(c.oid) INTO v_def
    FROM pg_constraint c
   WHERE c.conrelid = 'public.whatsapp_outbox'::regclass AND c.contype = 'c'
     AND strpos(pg_get_constraintdef(c.oid), 'template_required') > 0;
  IF v_def IS NULL OR v_def NOT ILIKE '%''pending''%' OR v_def NOT ILIKE '%''sending''%' OR v_def NOT ILIKE '%''sent''%'
     OR v_def NOT ILIKE '%''dead''%' OR v_def NOT ILIKE '%''cancelled''%' OR v_def ILIKE '%''retry''%' OR v_def ILIKE '%''failed''%' THEN
    RAISE EXCEPTION 'WA VERIFY FAIL: CHECK de whatsapp_outbox.status distinto del design: %', coalesce(v_def, 'NULL');
  END IF;

  -- lease: status = 'sending' <=> (lease_token y lease_until NOT NULL)
  SELECT pg_get_constraintdef(c.oid) INTO v_def
    FROM pg_constraint c
   WHERE c.conrelid = 'public.whatsapp_outbox'::regclass AND c.contype = 'c'
     AND strpos(pg_get_constraintdef(c.oid), 'lease_token IS NOT NULL') > 0;
  IF v_def IS NULL OR v_def NOT ILIKE '%''sending''%' OR v_def NOT ILIKE '%= ((lease_token IS NOT NULL) AND (lease_until IS NOT NULL))%' THEN
    RAISE EXCEPTION 'WA VERIFY FAIL: CHECK del lease distinto del design: %', coalesce(v_def, 'NULL');
  END IF;

  -- ---------------------------------------------------------------- FKs e indices
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
     WHERE c.conrelid = 'public.whatsapp_messages'::regclass AND c.contype = 'f'
       AND c.conname = 'whatsapp_messages_outbox_id_fkey'
       AND c.confrelid = 'public.whatsapp_outbox'::regclass AND c.confdeltype = 'n'
  ) THEN
    RAISE EXCEPTION 'WA VERIFY FAIL: falta FK whatsapp_messages_outbox_id_fkey -> whatsapp_outbox ON DELETE SET NULL';
  END IF;
  FOR r IN SELECT * FROM (VALUES
      ('whatsapp_conversations', 'public.whatsapp_accounts', 'c'),
      ('whatsapp_messages',      'public.whatsapp_accounts', 'c'),
      ('whatsapp_outbox',        'public.whatsapp_accounts', 'c'),
      ('whatsapp_outbox',        'public.orders',            'n'),
      ('whatsapp_conversations', 'public.customers',         'n'),
      ('whatsapp_messages',      'public.whatsapp_conversations', 'n')
    ) AS t(tbl, ref, del)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint c
                    WHERE c.conrelid = ('public.' || r.tbl)::regclass AND c.contype = 'f'
                      AND c.confrelid = r.ref::regclass AND c.confdeltype = r.del::"char") THEN
      RAISE EXCEPTION 'WA VERIFY FAIL: falta FK % -> % (on delete %)', r.tbl, r.ref, r.del;
    END IF;
  END LOOP;

  -- FK compuesta (account_id, tenant_id) -> whatsapp_accounts(id, tenant_id): la fila hija y su cuenta
  -- comparten tenant (la RLS filtra por tenant_id)
  FOREACH v_t IN ARRAY ARRAY['whatsapp_conversations', 'whatsapp_messages', 'whatsapp_outbox'] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint c
       WHERE c.conrelid = ('public.' || v_t)::regclass AND c.contype = 'f'
         AND c.confrelid = 'public.whatsapp_accounts'::regclass AND c.confdeltype = 'c'
         AND (SELECT array_agg(a.attname::text ORDER BY k.ord)
                FROM unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord)
                JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum) = ARRAY['account_id', 'tenant_id']
    ) THEN
      RAISE EXCEPTION 'WA VERIFY FAIL: % sin FK (account_id, tenant_id) -> whatsapp_accounts(id, tenant_id) ON DELETE CASCADE', v_t;
    END IF;
  END LOOP;

  FOR r IN SELECT * FROM (VALUES
      ('ix_wa_messages_conv', 'whatsapp_messages', NULL),
      ('ix_wa_messages_conversation', 'whatsapp_messages', NULL),
      ('ix_wa_messages_outbox', 'whatsapp_messages', NULL),
      ('ix_wa_outbox_order', 'whatsapp_outbox', NULL),
      ('ix_wa_conversations_customer', 'whatsapp_conversations', NULL),
      ('ix_wa_conversations_user', 'whatsapp_conversations', NULL),
      ('ix_wa_outbox_due',    'whatsapp_outbox',   'pending'),
      ('ix_wa_outbox_lease',  'whatsapp_outbox',   'sending')
    ) AS t(idx, tbl, pred)
  LOOP
    SELECT pg_get_expr(i.indpred, i.indrelid) INTO v_def
      FROM pg_index i
     WHERE i.indexrelid = to_regclass('public.' || r.idx) AND i.indrelid = ('public.' || r.tbl)::regclass;
    IF NOT FOUND OR (r.pred IS NOT NULL AND coalesce(v_def, '') NOT ILIKE '%''' || r.pred || '''%') THEN
      RAISE EXCEPTION 'WA VERIFY FAIL: falta el indice % sobre % (predicado %)', r.idx, r.tbl, coalesce(r.pred, '-');
    END IF;
  END LOOP;

  -- ---------------------------------------------------------------- RPCs
  SELECT count(*) INTO v_n
    FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
   WHERE ns.nspname = 'public'
     AND p.proname IN ('whatsapp_ingest', 'whatsapp_enqueue_outbound', 'whatsapp_outbox_claim', 'whatsapp_outbox_finish');
  IF v_n <> 4 THEN
    RAISE EXCEPTION 'WA VERIFY FAIL: se esperan exactamente 4 RPCs whatsapp (sin sobrecargas); hay %', v_n;
  END IF;

  FOR r IN SELECT * FROM (VALUES
      ('whatsapp_ingest(text,jsonb)',
       'p_phone_number_id text, p_events jsonb',
       'jsonb'),
      ('whatsapp_enqueue_outbound(uuid,text,text,text,text,jsonb,uuid,text)',
       'p_tenant_id uuid, p_event_type text, p_dedupe_key text, p_to_wa_id text, p_kind text, p_payload jsonb, p_order_id uuid DEFAULT NULL::uuid, p_to_user_id text DEFAULT NULL::text',
       'jsonb'),
      ('whatsapp_outbox_claim(integer,integer)',
       'p_limit integer DEFAULT 10, p_lease_seconds integer DEFAULT 120',
       'TABLE(id uuid, tenant_id uuid, account_id uuid, phone_number_id text, to_wa_id text, to_user_id text, kind text, payload jsonb, attempts integer, max_attempts integer, lease_token uuid, last_inbound_at timestamp with time zone)'),
      ('whatsapp_outbox_finish(uuid,uuid,text,text,text,text,timestamp with time zone)',
       'p_id uuid, p_lease_token uuid, p_result text, p_wamid text, p_error_code text, p_error text, p_next_attempt_at timestamp with time zone',
       'boolean')
    ) AS t(sig, fargs, fret)
  LOOP
    v_oid := to_regprocedure('public.' || r.sig);
    IF v_oid IS NULL OR NOT EXISTS (
      SELECT 1 FROM pg_proc p
       WHERE p.oid = v_oid
         AND pg_get_function_arguments(p.oid) = r.fargs
         AND pg_get_function_result(p.oid) = r.fret
         AND NOT p.prosecdef
         AND p.proconfig IS NOT NULL
         AND EXISTS (SELECT 1 FROM unnest(p.proconfig) c WHERE c ILIKE 'search_path=%public%pg_temp%')
    ) THEN
      RAISE EXCEPTION 'WA VERIFY FAIL: % debe existir como SECURITY INVOKER con search_path fijo y firma (%) -> %', r.sig, r.fargs, r.fret;
    END IF;

    SELECT count(*) INTO v_n
      FROM pg_proc p, LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
     WHERE p.oid = v_oid AND a.grantee = 0 AND a.privilege_type = 'EXECUTE';
    IF v_n <> 0 THEN
      RAISE EXCEPTION 'WA VERIFY FAIL: % sigue ejecutable por PUBLIC', r.sig;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') AND has_function_privilege('anon', v_oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'WA VERIFY FAIL: % no debe ser ejecutable por anon', r.sig;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') AND has_function_privilege('authenticated', v_oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'WA VERIFY FAIL: % no debe ser ejecutable por authenticated', r.sig;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
      IF NOT has_function_privilege('service_role', v_oid, 'EXECUTE') THEN
        RAISE EXCEPTION 'WA VERIFY FAIL: % debe ser ejecutable por service_role', r.sig;
      END IF;
    ELSE
      RAISE NOTICE 'WA VERIFY: rol service_role inexistente: chequeo de EXECUTE de % OMITIDO', r.sig;
    END IF;

    SELECT p.prosrc INTO v_src FROM pg_proc p WHERE p.oid = v_oid;
    IF v_src ~* 'SECURITY\s+DEFINER' OR v_src ~* 'cron\.' OR v_src ~* 'net\.http' THEN
      RAISE EXCEPTION 'WA VERIFY FAIL: % no debe mencionar DEFINER, cron ni pg_net', r.sig;
    END IF;
  END LOOP;

  -- texto clave de cada RPC
  SELECT p.prosrc INTO v_src FROM pg_proc p WHERE p.oid = to_regprocedure('public.whatsapp_outbox_claim(integer,integer)');
  IF v_src !~* 'FOR\s+UPDATE\s+OF\s+o\s+SKIP\s+LOCKED' OR v_src !~* 'a\.enabled' OR v_src !~* 'gen_random_uuid\(\)'
     OR v_src !~* 'lease_until\s*<\s*now\(\)' OR v_src !~* 'least\(greatest\(' OR v_src !~* '''dead''' THEN
    RAISE EXCEPTION 'WA VERIFY FAIL: whatsapp_outbox_claim debe usar FOR UPDATE OF o SKIP LOCKED, solo cuentas enabled, lease_token nuevo, lease vencido, clamp y dead para agotados';
  END IF;
  SELECT p.prosrc INTO v_src FROM pg_proc p WHERE p.oid = to_regprocedure('public.whatsapp_outbox_finish(uuid,uuid,text,text,text,text,timestamp with time zone)');
  IF v_src !~* 'lease_token\s*=\s*p_lease_token' OR v_src !~* 'status\s*=\s*''sending''' OR v_src !~* 'FOR\s+UPDATE'
     OR v_src !~* 'kind\s*=\s*''status_only''' THEN
    RAISE EXCEPTION 'WA VERIFY FAIL: whatsapp_outbox_finish debe exigir status sending + lease_token vigente, bloquear la fila y mejorar el placeholder';
  END IF;
  SELECT p.prosrc INTO v_src FROM pg_proc p WHERE p.oid = to_regprocedure('public.whatsapp_ingest(text,jsonb)');
  IF v_src !~* 'ON\s+CONFLICT\s*\(wamid\)\s+DO\s+NOTHING' OR v_src !~* 'status_rank\s*<\s*EXCLUDED\.status_rank'
     OR v_src !~* 'GREATEST\(' OR v_src !~* '''status_only''' OR v_src ~* 'whatsapp_outbox'
     OR v_src !~* 'user_id' OR v_src !~* 'ON\s+CONFLICT\s*\(account_id,\s*contact_key\)' THEN
    RAISE EXCEPTION 'WA VERIFY FAIL: whatsapp_ingest debe deduplicar por wamid, aplicar estados monotonos, GREATEST en la ventana, placeholder status_only, aceptar BSUID y NO encolar';
  END IF;
  SELECT p.prosrc INTO v_src FROM pg_proc p WHERE p.oid = to_regprocedure('public.whatsapp_enqueue_outbound(uuid,text,text,text,text,jsonb,uuid,text)');
  IF v_src !~* 'enabled' OR v_src !~* 'ON\s+CONFLICT\s*\(tenant_id,\s*dedupe_key\)\s+DO\s+NOTHING'
     OR v_src !~* '''disabled''' OR v_src !~* '''no_account''' OR v_src !~* '''duplicate''' THEN
    RAISE EXCEPTION 'WA VERIFY FAIL: whatsapp_enqueue_outbound debe rechazar cuentas disabled / inexistentes y deduplicar por (tenant_id, dedupe_key)';
  END IF;

  -- ---------------------------------------------------------------- inercia global
  SELECT count(*) INTO v_n
    FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
   WHERE t.tgrelid = 'public.orders'::regclass AND NOT t.tgisinternal
     AND p.prosrc ~* 'whatsapp_(accounts|conversations|messages|outbox|ingest|enqueue)';
  IF v_n <> 0 THEN
    RAISE EXCEPTION 'WA VERIFY FAIL: hay % trigger(s) en orders que referencian objetos whatsapp_*', v_n;
  END IF;

  IF coalesce((SELECT string_agg(e.extname::text, ',' ORDER BY e.extname) FROM pg_extension e), '')
     IS DISTINCT FROM current_setting('teknergy.wa_ext_before', true) THEN
    RAISE EXCEPTION 'WA VERIFY FAIL: esta migracion no debe crear extensiones (antes: %)', current_setting('teknergy.wa_ext_before', true);
  END IF;

  v_n := NULL;
  BEGIN
    IF to_regclass('cron.job') IS NOT NULL THEN
      EXECUTE $q$SELECT count(*) FROM cron.job WHERE jobname ILIKE '%whatsapp%' OR command ILIKE '%whatsapp%'$q$ INTO v_n;
    END IF;
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'WA VERIFY: sin privilegio para leer cron.job: chequeo de job whatsapp OMITIDO';
  END;
  IF coalesce(v_n, 0) <> 0 THEN
    RAISE EXCEPTION 'WA VERIFY FAIL: no debe existir ningun job de cron whatsapp tras la migracion (hay %)', v_n;
  END IF;
END
$verify_catalog$;

-- -----------------------------------------------------------------------------
-- AUTOVERIFICACION B: comportamiento (JWT simulados + SET LOCAL ROLE; todo se deshace con ZZ001)
-- -----------------------------------------------------------------------------
DO $verify_behavior$
DECLARE
  c_anon CONSTANT text := '{"role": "anon"}';
  c_ing  CONSTANT text := 'SELECT public.whatsapp_ingest(%L, %L::jsonb)::text';
  c_enq  CONSTANT text := 'SELECT public.whatsapp_enqueue_outbound(%L::uuid, %L, %L, %L, %L, %L::jsonb, %L::uuid)::text';
  c_enq8 CONSTANT text := 'SELECT public.whatsapp_enqueue_outbound(%L::uuid, %L, %L, %L, %L, %L::jsonb, %L::uuid, %L)::text';
  u1     CONSTANT text := 'US.zzbsuid-1';    -- BSUID sin telefono
  uA     CONSTANT text := 'US.zzbsuid-A';    -- BSUID del mismo cliente que wa1
  c_clm  CONSTANT text := 'SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.id), ''[]''::jsonb)::text FROM public.whatsapp_outbox_claim(%L::int, %L::int) c';
  c_fin  CONSTANT text := 'SELECT public.whatsapp_outbox_finish(%L::uuid, %L::uuid, %L, %L, %L, %L, %L::timestamptz)::text';
  c_t0   CONSTANT text := '2026-12-01T09:00:00Z';
  c_t1   CONSTANT text := '2026-12-01T10:00:00Z';
  c_t2   CONSTANT text := '2026-12-01T11:00:00Z';
  c_t3   CONSTANT text := '2026-12-02T00:00:00Z';
  wa1    CONSTANT text := '50370000001';
  wa2    CONSTANT text := '50370000002';
  wa3    CONSTANT text := '50370000003';
  wa4    CONSTANT text := '50370000004';
  wa5    CONSTANT text := '50370000005';
  wa9    CONSTANT text := '50370000009';
  cA uuid; cB uuid; oA uuid; oB uuid;   -- cliente y pedido (Draft) por tenant, para E6
  c_tables CONSTANT text[] := ARRAY['whatsapp_accounts', 'whatsapp_conversations', 'whatsapp_messages', 'whatsapp_outbox'];
  v_stamp text := 'zzwa-' || substr(gen_random_uuid()::text, 1, 8);
  v_fail  text := '';
  v_svc   boolean := false;   -- se puede asumir service_role
  v_rls   boolean := false;   -- existen anon y authenticated
  tA uuid := gen_random_uuid();
  tB uuid := gen_random_uuid();
  tC uuid := gen_random_uuid();   -- tenant SIN cuenta whatsapp
  aA uuid;                        -- cuenta de A, enabled
  aB uuid;                        -- cuenta de B, disabled (default)
  pA text := '7' || lpad(floor(random() * 1e12)::bigint::text, 12, '0');
  pB text;
  pX text;                        -- phone_number_id sin cuenta
  v_res  text;
  v_j    jsonb;
  v_ids  uuid[];
  v_ids2 uuid[];
  qX uuid; qY uuid; qZ uuid; qW uuid; q5 uuid; q6 uuid; q7 uuid;
  tokX uuid; tokX2 uuid; tokZ uuid; tokW uuid; tok5 uuid; tok6 uuid; tok7 uuid;
  v_t    text;
  v_n    bigint;
  v_nb   bigint;
  v_snap1 text;
  v_snap2 text;
  jA text; jB text; jCus text; jNo text;
BEGIN
  pB := pA || '1';
  pX := pA || '2';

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

    -- espera un SQLSTATE concreto ('OK' = sin error)
    CREATE FUNCTION pg_temp.zz_ex(p_label text, p_got text, p_state text) RETURNS void LANGUAGE plpgsql AS $zz$
    BEGIN
      IF split_part(p_got, '|', 1) IS DISTINCT FROM p_state THEN
        INSERT INTO zz_fail VALUES (format('%s: resultado "%s" (esperado %s)', p_label, left(p_got, 300), p_state));
      END IF;
    END $zz$;

    -- texto -> jsonb sin abortar (un 'ERR|...' o texto invalido => NULL)
    CREATE FUNCTION pg_temp.zz_json(p_res text) RETURNS jsonb LANGUAGE plpgsql AS $zz$
    BEGIN
      IF p_res IS NULL OR left(p_res, 4) = 'ERR|' THEN RETURN NULL; END IF;
      RETURN p_res::jsonb;
    EXCEPTION WHEN OTHERS THEN
      RETURN NULL;
    END $zz$;

    -- consulta como service_role (texto) y como jsonb ({"error": ...} si fallo, para el mensaje)
    CREATE FUNCTION pg_temp.zz_svc(p_sql text) RETURNS text LANGUAGE sql AS $zz$
      SELECT pg_temp.zz_q('{"role": "service_role"}', 'service_role', p_sql)
    $zz$;
    CREATE FUNCTION pg_temp.zz_svcj(p_sql text) RETURNS jsonb LANGUAGE plpgsql AS $zz$
    DECLARE v text;
    BEGIN
      v := pg_temp.zz_svc(p_sql);
      RETURN coalesce(pg_temp.zz_json(v), jsonb_build_object('error', coalesce(v, 'NULL')));
    END $zz$;

    -- ids devueltos por un claim (array json) -> uuid[] ordenado. Si el claim FALLO ('ERR|...') => NULL, asi
    -- ninguna asercion ("vacio", "no contiene X") pasa por accidente con un claim roto.
    CREATE FUNCTION pg_temp.zz_ids(p_res text) RETURNS uuid[] LANGUAGE sql AS $zz$
      SELECT CASE WHEN jsonb_typeof(pg_temp.zz_json(p_res)) = 'array' THEN
               (SELECT coalesce(array_agg((e ->> 'id')::uuid ORDER BY (e ->> 'id')), ARRAY[]::uuid[])
                  FROM jsonb_array_elements(pg_temp.zz_json(p_res)) e)
             END
    $zz$;

    -- eventos normalizados con la forma que produce _shared/whatsappInbound.ts
    -- (wa_id y/o user_id = BSUID; Meta puede omitir el telefono)
    CREATE FUNCTION pg_temp.zz_m(p_wamid text, p_wa text, p_ts text, p_body text, p_uid text DEFAULT NULL) RETURNS jsonb LANGUAGE sql AS $zz$
      SELECT jsonb_build_object('wamid', p_wamid, 'wa_id', p_wa, 'user_id', p_uid, 'timestamp', p_ts, 'kind', 'text', 'body', p_body,
                                'payload', jsonb_build_object('id', p_wamid, 'from', p_wa, 'from_user_id', p_uid, 'type', 'text'))
    $zz$;
    CREATE FUNCTION pg_temp.zz_e(p_wamid text, p_wa text, p_ts text, p_uid text DEFAULT NULL) RETURNS jsonb LANGUAGE sql AS $zz$
      SELECT jsonb_build_object('wamid', p_wamid, 'wa_id', p_wa, 'user_id', p_uid, 'timestamp', p_ts, 'kind', 'echo', 'body', 'eco',
                                'payload', jsonb_build_object('id', p_wamid, 'to', p_wa, 'to_user_id', p_uid, 'type', 'text'))
    $zz$;
    CREATE FUNCTION pg_temp.zz_s(p_wamid text, p_wa text, p_ts text, p_status text, p_err text DEFAULT NULL, p_uid text DEFAULT NULL)
      RETURNS jsonb LANGUAGE sql AS $zz$
      SELECT jsonb_build_object('wamid', p_wamid, 'wa_id', p_wa, 'user_id', p_uid, 'timestamp', p_ts, 'status', p_status, 'error_code', p_err,
                                'payload', jsonb_build_object('id', p_wamid, 'recipient_id', p_wa, 'recipient_user_id', p_uid, 'status', p_status))
    $zz$;
    CREATE FUNCTION pg_temp.zz_ev(p_m jsonb DEFAULT '[]'::jsonb, p_e jsonb DEFAULT '[]'::jsonb, p_s jsonb DEFAULT '[]'::jsonb)
      RETURNS text LANGUAGE sql AS $zz$
      SELECT jsonb_build_object('messages', p_m, 'echoes', p_e, 'statuses', p_s)::text
    $zz$;

    -- huella de las 4 tablas (para probar que los ataques no cambian nada)
    CREATE FUNCTION pg_temp.zz_snap() RETURNS text LANGUAGE sql AS $zz$
      SELECT md5(coalesce((SELECT string_agg(row_to_json(x)::text, '|' ORDER BY x.id) FROM public.whatsapp_accounts x), '-')
              || coalesce((SELECT string_agg(row_to_json(x)::text, '|' ORDER BY x.id) FROM public.whatsapp_conversations x), '-')
              || coalesce((SELECT string_agg(row_to_json(x)::text, '|' ORDER BY x.id) FROM public.whatsapp_messages x), '-')
              || coalesce((SELECT string_agg(row_to_json(x)::text, '|' ORDER BY x.id) FROM public.whatsapp_outbox x), '-'));
    $zz$;

    -- ¿se puede asumir service_role desde el rol que ejecuta la migracion?
    BEGIN
      SET LOCAL ROLE service_role;
      RESET ROLE;
      v_svc := true;
    EXCEPTION WHEN OTHERS THEN
      v_svc := false;
      RAISE NOTICE 'WA VERIFY: no se puede asumir service_role (%): se omite el bloque service_role', SQLERRM;
    END;
    -- ¿existen anon / authenticated y se pueden asumir? (si no, se omite el bloque RLS en vez de abortar)
    BEGIN
      SET LOCAL ROLE anon;
      RESET ROLE;
      SET LOCAL ROLE authenticated;
      RESET ROLE;
      v_rls := true;
    EXCEPTION WHEN OTHERS THEN
      v_rls := false;
      RAISE NOTICE 'WA VERIFY: no se puede asumir anon / authenticated (%): se omite el bloque RLS', SQLERRM;
    END;

    -- ---------------------------------------------------------------- fixtures (como duenio; un fallo aqui hace fallar el deploy)
    INSERT INTO public.tenants (id, name) VALUES (tA, v_stamp || ' A'), (tB, v_stamp || ' B'), (tC, v_stamp || ' C');
    INSERT INTO public.whatsapp_accounts (tenant_id, phone_number_id, display_phone, enabled)
    VALUES (tA, pA, '50370000999', true) RETURNING id INTO aA;
    INSERT INTO public.whatsapp_accounts (tenant_id, phone_number_id)
    VALUES (tB, pB) RETURNING id INTO aB;
    INSERT INTO public.customers (tenant_id, business_name, status) VALUES (tA, 'Cliente ZZ WA A', 'activo') RETURNING id INTO cA;
    INSERT INTO public.customers (tenant_id, business_name, status) VALUES (tB, 'Cliente ZZ WA B', 'activo') RETURNING id INTO cB;
    -- orders_seller_required_chk: sin vendedor solo se admite web Pending / Cancelled (como oW de R3b)
    INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, origin, subtotal, total_amount)
    VALUES (tA, v_stamp || '-A', cA, NULL, 'Pending', 'web', 10.00, 10.00) RETURNING id INTO oA;
    INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, origin, subtotal, total_amount)
    VALUES (tB, v_stamp || '-B', cB, NULL, 'Pending', 'web', 10.00, 10.00) RETURNING id INTO oB;
    PERFORM pg_temp.zz_chk('D1 una cuenta nueva nace con enabled = false',
      (SELECT NOT enabled FROM public.whatsapp_accounts WHERE id = aB));

    -- filas minimas de A y de B en las 4 tablas (para RLS, independientes del bloque service_role)
    INSERT INTO public.whatsapp_conversations (tenant_id, account_id, wa_id) VALUES (tA, aA, wa3), (tB, aB, wa3);
    INSERT INTO public.whatsapp_messages (tenant_id, account_id, wamid, direction, wa_id, kind, status)
    VALUES (tA, aA, 'wamid.' || v_stamp || '.rA', 'in', wa3, 'text', 'received'),
           (tB, aB, 'wamid.' || v_stamp || '.rB', 'in', wa3, 'text', 'received');
    INSERT INTO public.whatsapp_outbox (tenant_id, account_id, event_type, dedupe_key, to_wa_id, next_attempt_at)
    VALUES (tA, aA, 'zz_event', 'k-fut', wa1, now() + interval '1 hour'),   -- A, no vencida
           (tB, aB, 'zz_event', 'kB-direct', wa1, now());                   -- B (disabled), vencida

    IF v_svc THEN
      -- ================================================================ ingest
      v_j := pg_temp.zz_svcj(format(c_ing, pA, pg_temp.zz_ev(jsonb_build_array(pg_temp.zz_m('wamid.zz1', wa1, c_t1, 'hola')))));
      PERFORM pg_temp.zz_chk(format('I1 inbound nuevo: found/enabled/tenant/inserted (%s)', v_j),
        v_j ->> 'found' = 'true' AND v_j ->> 'enabled' = 'true' AND v_j ->> 'tenant_id' = tA::text
        AND (v_j ->> 'inserted')::int = 1 AND (v_j ->> 'duplicates')::int = 0);
      PERFORM pg_temp.zz_chk('I1b fila del mensaje: tenant de la cuenta, in, text, received, cuerpo, conversacion',
        (SELECT count(*) = 1 AND bool_and(m.tenant_id = tA AND m.account_id = aA AND m.direction = 'in' AND m.kind = 'text'
                                          AND m.status = 'received' AND m.status_rank = 0 AND m.body = 'hola'
                                          AND m.provider_ts = c_t1::timestamptz AND m.conversation_id IS NOT NULL
                                          AND m.payload ->> 'id' = 'wamid.zz1')
           FROM public.whatsapp_messages m WHERE m.wamid = 'wamid.zz1'));
      PERFORM pg_temp.zz_chk('I1c conversacion creada con last_inbound_at = t1',
        (SELECT c.tenant_id = tA AND c.last_inbound_at = c_t1::timestamptz
           FROM public.whatsapp_conversations c WHERE c.account_id = aA AND c.wa_id = wa1));

      v_j := pg_temp.zz_svcj(format(c_ing, pA, pg_temp.zz_ev(jsonb_build_array(pg_temp.zz_m('wamid.zz1', wa1, c_t1, 'hola')))));
      PERFORM pg_temp.zz_chk(format('I2 reintento del mismo wamid: 0 insertados, 1 duplicado (%s)', v_j),
        (v_j ->> 'inserted')::int = 0 AND (v_j ->> 'duplicates')::int = 1
        AND (SELECT count(*) = 1 FROM public.whatsapp_messages WHERE wamid = 'wamid.zz1'));

      v_j := pg_temp.zz_svcj(format(c_ing, pA, pg_temp.zz_ev(jsonb_build_array(
               pg_temp.zz_m('wamid.zz2', wa1, c_t2, 'dos'), pg_temp.zz_m('wamid.zz2', wa1, c_t2, 'dos'),
               pg_temp.zz_m('wamid.zz1', wa1, c_t1, 'hola')))));
      PERFORM pg_temp.zz_chk(format('I3 lote con duplicados parciales: solo el nuevo (%s)', v_j),
        (v_j ->> 'inserted')::int = 1 AND (v_j ->> 'duplicates')::int = 2
        AND (SELECT count(*) = 1 FROM public.whatsapp_messages WHERE wamid = 'wamid.zz2')
        AND (SELECT last_inbound_at = c_t2::timestamptz FROM public.whatsapp_conversations WHERE account_id = aA AND wa_id = wa1));

      v_j := pg_temp.zz_svcj(format(c_ing, pA, pg_temp.zz_ev(jsonb_build_array(pg_temp.zz_m('wamid.zz3', wa1, c_t0, 'viejo')))));
      PERFORM pg_temp.zz_chk(format('I4 inbound fuera de orden: se guarda y last_inbound_at no retrocede (%s)', v_j),
        (v_j ->> 'inserted')::int = 1
        AND (SELECT last_inbound_at = c_t2::timestamptz FROM public.whatsapp_conversations WHERE account_id = aA AND wa_id = wa1));

      v_j := pg_temp.zz_svcj(format(c_ing, pA, pg_temp.zz_ev('[]'::jsonb, jsonb_build_array(
               pg_temp.zz_e('wamid.zzE1', wa1, c_t3), pg_temp.zz_e('wamid.zzE2', wa2, c_t3)))));
      PERFORM pg_temp.zz_chk(format('I5 ecos: se guardan como out/echo y NO mueven la ventana (%s)', v_j),
        (v_j ->> 'inserted')::int = 0 AND (v_j ->> 'echoes_stored')::int = 2
        AND (SELECT last_inbound_at = c_t2::timestamptz FROM public.whatsapp_conversations WHERE account_id = aA AND wa_id = wa1)
        AND (SELECT count(*) = 2 AND bool_and(direction = 'out' AND kind = 'echo' AND tenant_id = tA AND conversation_id IS NOT NULL)
               FROM public.whatsapp_messages WHERE wamid IN ('wamid.zzE1', 'wamid.zzE2')));
      PERFORM pg_temp.zz_chk('I6 un eco a un wa_id nuevo crea la conversacion SIN ventana (last_inbound_at NULL)',
        (SELECT count(*) = 1 AND bool_and(last_inbound_at IS NULL)
           FROM public.whatsapp_conversations WHERE account_id = aA AND wa_id = wa2));

      v_snap1 := pg_temp.zz_snap();
      v_j := pg_temp.zz_svcj(format(c_ing, pX, pg_temp.zz_ev(jsonb_build_array(pg_temp.zz_m('wamid.zz9', wa9, c_t1, 'x')),
                                                              '[]'::jsonb,
                                                              jsonb_build_array(pg_temp.zz_s('wamid.zz9s', wa9, c_t1, 'read')))));
      PERFORM pg_temp.zz_chk(format('I7 phone_number_id desconocido: found=false y no se escribe nada (%s)', v_j),
        v_j ->> 'found' = 'false' AND (v_j ->> 'inserted')::int = 0 AND v_snap1 = pg_temp.zz_snap());

      v_j := pg_temp.zz_svcj(format(c_ing, pA, pg_temp.zz_ev(jsonb_build_array(
               pg_temp.zz_m('wamid.zzBad1', 'abc', c_t1, 'x'), pg_temp.zz_m('wamid.zzBad2', wa1, 'no-es-fecha', 'x')),
               '[]'::jsonb, jsonb_build_array(pg_temp.zz_s('wamid.zzBad3', wa1, c_t1, 'deleted')))));
      PERFORM pg_temp.zz_chk(format('I8 eventos invalidos se saltan sin error (%s)', v_j),
        (v_j ->> 'skipped')::int = 3 AND (v_j ->> 'inserted')::int = 0
        AND NOT EXISTS (SELECT 1 FROM public.whatsapp_messages WHERE wamid LIKE 'wamid.zzBad%'));
      PERFORM pg_temp.zz_ex('I9 p_events que no es objeto => 22023',
        pg_temp.zz_try('{"role": "service_role"}', 'service_role', format(c_ing, pA, '[]')), '22023');

      v_j := pg_temp.zz_svcj(format(c_ing, pB, pg_temp.zz_ev(jsonb_build_array(pg_temp.zz_m('wamid.zzB1', wa1, c_t1, 'hola B')))));
      PERFORM pg_temp.zz_chk(format('I10 cuenta disabled: guarda mensaje y conversacion, sin outbox nuevo (%s)', v_j),
        v_j ->> 'found' = 'true' AND v_j ->> 'enabled' = 'false' AND (v_j ->> 'inserted')::int = 1
        AND (SELECT tenant_id = tB FROM public.whatsapp_messages WHERE wamid = 'wamid.zzB1')
        AND (SELECT last_inbound_at = c_t1::timestamptz FROM public.whatsapp_conversations WHERE account_id = aB AND wa_id = wa1)
        AND (SELECT count(*) = 1 FROM public.whatsapp_outbox WHERE tenant_id = tB));   -- solo kB-direct (fixture)

      -- ================================================================ D-BSUID (user_id sin telefono)
      v_j := pg_temp.zz_svcj(format(c_ing, pA, pg_temp.zz_ev(jsonb_build_array(pg_temp.zz_m('wamid.zzU1', NULL, c_t1, 'solo bsuid', u1)))));
      PERFORM pg_temp.zz_chk(format('U1 inbound solo con BSUID: se guarda con wa_id NULL y conversacion bsuid:<id> (%s)', v_j),
        (v_j ->> 'inserted')::int = 1 AND (v_j ->> 'skipped')::int = 0
        AND (SELECT wa_id IS NULL AND user_id = u1 AND conversation_id IS NOT NULL FROM public.whatsapp_messages WHERE wamid = 'wamid.zzU1')
        AND (SELECT count(*) = 1 AND bool_and(wa_id IS NULL AND contact_key = 'bsuid:' || u1 AND last_inbound_at = c_t1::timestamptz)
               FROM public.whatsapp_conversations WHERE account_id = aA AND user_id = u1));
      PERFORM pg_temp.zz_svcj(format(c_ing, pA, pg_temp.zz_ev(jsonb_build_array(pg_temp.zz_m('wamid.zzU2', NULL, c_t2, 'otra', u1)))));
      PERFORM pg_temp.zz_chk('U2 segundo inbound del mismo BSUID: misma conversacion, ventana avanza',
        (SELECT count(*) = 1 AND bool_and(last_inbound_at = c_t2::timestamptz)
           FROM public.whatsapp_conversations WHERE account_id = aA AND user_id = u1));
      PERFORM pg_temp.zz_svcj(format(c_ing, pA, pg_temp.zz_ev(jsonb_build_array(pg_temp.zz_m('wamid.zzU3', wa1, c_t1, 'con ambos', uA)))));
      PERFORM pg_temp.zz_chk('U3 inbound con telefono + BSUID: completa user_id en la conversacion del telefono (sin duplicarla)',
        (SELECT count(*) = 1 AND bool_and(user_id = uA AND contact_key = wa1 AND last_inbound_at = c_t2::timestamptz)
           FROM public.whatsapp_conversations WHERE account_id = aA AND wa_id = wa1));
      PERFORM pg_temp.zz_svcj(format(c_ing, pA, pg_temp.zz_ev(jsonb_build_array(pg_temp.zz_m('wamid.zzU4', NULL, c_t1, 'solo bsuid A', uA)))));
      PERFORM pg_temp.zz_chk('U4 inbound solo con el BSUID ya conocido: cae en la conversacion del telefono',
        (SELECT conversation_id = (SELECT c.id FROM public.whatsapp_conversations c WHERE c.account_id = aA AND c.wa_id = wa1)
           FROM public.whatsapp_messages WHERE wamid = 'wamid.zzU4')
        AND (SELECT count(*) = 0 FROM public.whatsapp_conversations WHERE account_id = aA AND contact_key = 'bsuid:' || uA));
      v_j := pg_temp.zz_svcj(format(c_ing, pA, pg_temp.zz_ev('[]'::jsonb, '[]'::jsonb,
               jsonb_build_array(pg_temp.zz_s('wamid.zzU5', NULL, c_t1, 'delivered', NULL, u1)))));
      PERFORM pg_temp.zz_chk(format('U5 estado solo con recipient_user_id: placeholder con user_id (%s)', v_j),
        (v_j ->> 'statuses_applied')::int = 1
        AND (SELECT kind = 'status_only' AND wa_id IS NULL AND user_id = u1 AND status = 'delivered' FROM public.whatsapp_messages WHERE wamid = 'wamid.zzU5'));
      v_j := pg_temp.zz_svcj(format(c_ing, pA, pg_temp.zz_ev(jsonb_build_array(pg_temp.zz_m('wamid.zzU6', NULL, c_t1, 'x', NULL),
                                                                                 pg_temp.zz_m('wamid.zzU7', NULL, c_t1, 'x', 'con espacio')),
                                                              '[]'::jsonb,
                                                              jsonb_build_array(pg_temp.zz_s('wamid.zzU8', NULL, c_t1, 'read')))));
      PERFORM pg_temp.zz_chk(format('U6 evento sin wa_id ni user_id (o BSUID invalido) se salta (%s)', v_j),
        (v_j ->> 'skipped')::int = 3 AND (v_j ->> 'inserted')::int = 0
        AND NOT EXISTS (SELECT 1 FROM public.whatsapp_messages WHERE wamid IN ('wamid.zzU6', 'wamid.zzU7', 'wamid.zzU8')));

      PERFORM pg_temp.zz_svcj(format(c_ing, pA, pg_temp.zz_ev(jsonb_build_array(pg_temp.zz_m('wamid.zzU9', wa1, c_t1, 'tel + bsuid ajeno', u1)))));
      PERFORM pg_temp.zz_chk('U7 si coinciden la conversacion del telefono y una BSUID-only, gana la del telefono',
        (SELECT conversation_id = (SELECT c.id FROM public.whatsapp_conversations c WHERE c.account_id = aA AND c.contact_key = wa1)
           FROM public.whatsapp_messages WHERE wamid = 'wamid.zzU9')
        AND (SELECT user_id = uA FROM public.whatsapp_conversations WHERE account_id = aA AND contact_key = wa1)
        AND (SELECT count(*) = 1 FROM public.whatsapp_conversations WHERE account_id = aA AND contact_key = 'bsuid:' || u1));

      PERFORM pg_temp.zz_svcj(format(c_ing, pA, pg_temp.zz_ev(jsonb_build_array(pg_temp.zz_m('wamid.zzU10', wa4, c_t1, 'merge', u1)))));
      PERFORM pg_temp.zz_chk('U8 conversacion BSUID-only + primer evento con telefono nuevo: se le asigna wa_id (sin duplicar)',
        (SELECT count(*) = 1 AND bool_and(wa_id = wa4 AND contact_key = wa4 AND last_inbound_at = c_t2::timestamptz)
           FROM public.whatsapp_conversations WHERE account_id = aA AND user_id = u1)
        AND NOT EXISTS (SELECT 1 FROM public.whatsapp_conversations WHERE account_id = aA AND contact_key = 'bsuid:' || u1));

      PERFORM pg_temp.zz_svcj(format(c_ing, pA, pg_temp.zz_ev(jsonb_build_array(pg_temp.zz_m('wamid.zzU11', wa5, '2099-01-01T00:00:00Z', 'futuro')))));
      PERFORM pg_temp.zz_chk('U9 timestamp futuro: la ventana se topa en now() + 5 min; provider_ts guarda el crudo',
        (SELECT last_inbound_at = now() + interval '5 minutes' FROM public.whatsapp_conversations WHERE account_id = aA AND contact_key = wa5)
        AND (SELECT provider_ts = '2099-01-01T00:00:00Z'::timestamptz FROM public.whatsapp_messages WHERE wamid = 'wamid.zzU11'));

      -- ================================================================ estados
      v_j := pg_temp.zz_svcj(format(c_ing, pA, pg_temp.zz_ev('[]'::jsonb, '[]'::jsonb,
               jsonb_build_array(pg_temp.zz_s('wamid.zzO1', wa1, c_t1, 'read')))));
      PERFORM pg_temp.zz_chk(format('S1 estado de wamid desconocido => placeholder status_only (%s)', v_j),
        (v_j ->> 'statuses_applied')::int = 1
        AND (SELECT kind = 'status_only' AND direction = 'out' AND status = 'read' AND status_rank = 3 AND tenant_id = tA
               FROM public.whatsapp_messages WHERE wamid = 'wamid.zzO1'));
      v_j := pg_temp.zz_svcj(format(c_ing, pA, pg_temp.zz_ev('[]'::jsonb, '[]'::jsonb,
               jsonb_build_array(pg_temp.zz_s('wamid.zzO1', wa1, c_t2, 'delivered')))));
      PERFORM pg_temp.zz_chk(format('S2 read y luego delivered tardio: sigue read (%s)', v_j),
        (v_j ->> 'statuses_applied')::int = 0
        AND (SELECT status = 'read' AND status_rank = 3 FROM public.whatsapp_messages WHERE wamid = 'wamid.zzO1'));
      PERFORM pg_temp.zz_svcj(format(c_ing, pA, pg_temp.zz_ev('[]'::jsonb, '[]'::jsonb,
               jsonb_build_array(pg_temp.zz_s('wamid.zzO1', wa1, c_t2, 'sent')))));
      PERFORM pg_temp.zz_chk('S2b sent tardio: sigue read',
        (SELECT status = 'read' FROM public.whatsapp_messages WHERE wamid = 'wamid.zzO1'));

      PERFORM pg_temp.zz_svcj(format(c_ing, pA, pg_temp.zz_ev('[]'::jsonb, '[]'::jsonb,
               jsonb_build_array(pg_temp.zz_s('wamid.zzO2', wa1, c_t1, 'failed', '131000')))));
      PERFORM pg_temp.zz_svcj(format(c_ing, pA, pg_temp.zz_ev('[]'::jsonb, '[]'::jsonb,
               jsonb_build_array(pg_temp.zz_s('wamid.zzO2', wa1, c_t2, 'read')))));
      PERFORM pg_temp.zz_svcj(format(c_ing, pA, pg_temp.zz_ev('[]'::jsonb, '[]'::jsonb,
               jsonb_build_array(pg_temp.zz_s('wamid.zzO2', wa1, c_t2, 'delivered')))));
      PERFORM pg_temp.zz_chk('S3 failed es terminal y conserva error_code',
        (SELECT status = 'failed' AND status_rank = 9 AND error_code = '131000' FROM public.whatsapp_messages WHERE wamid = 'wamid.zzO2'));

      PERFORM pg_temp.zz_svcj(format(c_ing, pA, pg_temp.zz_ev('[]'::jsonb, '[]'::jsonb, jsonb_build_array(pg_temp.zz_s('wamid.zzO3', wa1, c_t1, 'sent')))));
      PERFORM pg_temp.zz_chk('S4a orden normal: sent',
        (SELECT status = 'sent' FROM public.whatsapp_messages WHERE wamid = 'wamid.zzO3'));
      PERFORM pg_temp.zz_svcj(format(c_ing, pA, pg_temp.zz_ev('[]'::jsonb, '[]'::jsonb, jsonb_build_array(pg_temp.zz_s('wamid.zzO3', wa1, c_t1, 'delivered')))));
      PERFORM pg_temp.zz_svcj(format(c_ing, pA, pg_temp.zz_ev('[]'::jsonb, '[]'::jsonb, jsonb_build_array(pg_temp.zz_s('wamid.zzO3', wa1, c_t2, 'read')))));
      PERFORM pg_temp.zz_chk('S4b orden normal sent -> delivered -> read termina en read',
        (SELECT status = 'read' AND status_rank = 3 FROM public.whatsapp_messages WHERE wamid = 'wamid.zzO3'));

      PERFORM pg_temp.zz_svcj(format(c_ing, pA, pg_temp.zz_ev('[]'::jsonb, '[]'::jsonb, jsonb_build_array(pg_temp.zz_s('wamid.zz1', wa1, c_t2, 'read')))));
      PERFORM pg_temp.zz_chk('S5 un estado nunca toca un mensaje entrante',
        (SELECT status = 'received' AND status_rank = 0 AND kind = 'text' FROM public.whatsapp_messages WHERE wamid = 'wamid.zz1'));

      PERFORM pg_temp.zz_svcj(format(c_ing, pB, pg_temp.zz_ev('[]'::jsonb, '[]'::jsonb, jsonb_build_array(pg_temp.zz_s('wamid.zzOB', wa1, c_t1, 'sent')))));
      PERFORM pg_temp.zz_svcj(format(c_ing, pA, pg_temp.zz_ev('[]'::jsonb, '[]'::jsonb, jsonb_build_array(pg_temp.zz_s('wamid.zzOB', wa1, c_t2, 'read')))));
      PERFORM pg_temp.zz_chk('S6 un estado recibido por otra cuenta no toca el mensaje ajeno',
        (SELECT status = 'sent' AND tenant_id = tB FROM public.whatsapp_messages WHERE wamid = 'wamid.zzOB'));

      PERFORM pg_temp.zz_svcj(format(c_ing, pA, pg_temp.zz_ev('[]'::jsonb, '[]'::jsonb, jsonb_build_array(
               pg_temp.zz_s('wamid.zzO4', wa1, c_t1, 'delivered'), pg_temp.zz_s('wamid.zzO4', wa1, c_t2, 'read'),
               pg_temp.zz_s('wamid.zzO5', wa1, c_t2, 'read'), pg_temp.zz_s('wamid.zzO5', wa1, c_t1, 'delivered')))));
      PERFORM pg_temp.zz_chk('S7 varios estados del mismo wamid en un lote: gana el de mayor rango',
        (SELECT count(*) = 2 AND bool_and(status = 'read') FROM public.whatsapp_messages WHERE wamid IN ('wamid.zzO4', 'wamid.zzO5')));

      v_j := pg_temp.zz_svcj(format(c_ing, pA, pg_temp.zz_ev('[]'::jsonb, '[]'::jsonb,
               jsonb_build_array(pg_temp.zz_s('wamid.zzO5', NULL, c_t2, 'failed', '131026')))));
      PERFORM pg_temp.zz_chk(format('S8 estado sin telefono ni BSUID: avanza un mensaje existente (%s)', v_j),
        (v_j ->> 'statuses_applied')::int = 1
        AND (SELECT status = 'failed' AND error_code = '131026' FROM public.whatsapp_messages WHERE wamid = 'wamid.zzO5'));

      -- ================================================================ ecos sobre placeholders
      PERFORM pg_temp.zz_svcj(format(c_ing, pA, pg_temp.zz_ev('[]'::jsonb, '[]'::jsonb, jsonb_build_array(pg_temp.zz_s('wamid.zzEP', wa1, c_t1, 'delivered')))));
      v_j := pg_temp.zz_svcj(format(c_ing, pA, pg_temp.zz_ev('[]'::jsonb, jsonb_build_array(pg_temp.zz_e('wamid.zzEP', wa1, c_t1)))));
      PERFORM pg_temp.zz_chk(format('X1 eco despues de su estado: mejora el placeholder y conserva delivered (%s)', v_j),
        (v_j ->> 'echoes_stored')::int = 1
        AND (SELECT count(*) = 1 AND bool_and(kind = 'echo' AND status = 'delivered' AND body = 'eco' AND conversation_id IS NOT NULL)
               FROM public.whatsapp_messages WHERE wamid = 'wamid.zzEP'));
      v_j := pg_temp.zz_svcj(format(c_ing, pA, pg_temp.zz_ev('[]'::jsonb, jsonb_build_array(pg_temp.zz_e('wamid.zzOB', wa1, c_t1)))));
      PERFORM pg_temp.zz_chk(format('X2 eco de otra cuenta sobre un placeholder ajeno: no lo toca (%s)', v_j),
        (v_j ->> 'echoes_stored')::int = 0
        AND (SELECT kind = 'status_only' AND tenant_id = tB FROM public.whatsapp_messages WHERE wamid = 'wamid.zzOB'));
      v_j := pg_temp.zz_svcj(format(c_ing, pA, pg_temp.zz_ev('[]'::jsonb, jsonb_build_array(pg_temp.zz_e('wamid.zzEU', NULL, c_t3, u1)))));
      PERFORM pg_temp.zz_chk(format('X3 eco solo con BSUID: en la conversacion de ese BSUID, sin mover la ventana (%s)', v_j),
        (v_j ->> 'echoes_stored')::int = 1
        AND (SELECT wa_id IS NULL AND user_id = u1 AND direction = 'out'
                    AND conversation_id = (SELECT c.id FROM public.whatsapp_conversations c WHERE c.account_id = aA AND c.user_id = u1)
               FROM public.whatsapp_messages WHERE wamid = 'wamid.zzEU')
        AND (SELECT last_inbound_at = c_t2::timestamptz FROM public.whatsapp_conversations WHERE account_id = aA AND user_id = u1));

      -- ================================================================ enqueue
      v_j := pg_temp.zz_svcj(format(c_enq, tB, 'order_approved', 'k-b1', wa1, 'text', '{"body": "x"}', NULL));
      PERFORM pg_temp.zz_chk(format('E1 cuenta disabled: reason=disabled y 0 filas nuevas (%s)', v_j),
        v_j ->> 'enqueued' = 'false' AND v_j ->> 'reason' = 'disabled'
        AND NOT EXISTS (SELECT 1 FROM public.whatsapp_outbox WHERE dedupe_key = 'k-b1'));
      v_j := pg_temp.zz_svcj(format(c_enq, tC, 'order_approved', 'k-c1', wa1, 'text', '{"body": "x"}', NULL));
      PERFORM pg_temp.zz_chk(format('E2 tenant sin cuenta: reason=no_account (%s)', v_j),
        v_j ->> 'enqueued' = 'false' AND v_j ->> 'reason' = 'no_account'
        AND NOT EXISTS (SELECT 1 FROM public.whatsapp_outbox WHERE dedupe_key = 'k-c1'));
      v_j := pg_temp.zz_svcj(format(c_enq, tA, 'order_approved', 'k1', wa1, 'text', '{"body": "hola k1"}', NULL));
      PERFORM pg_temp.zz_chk(format('E3 primer encolado: pending, attempts 0, max 8 (%s)', v_j),
        v_j ->> 'enqueued' = 'true' AND (v_j -> 'reason') = 'null'::jsonb AND v_j ->> 'id' IS NOT NULL
        AND (SELECT status = 'pending' AND attempts = 0 AND max_attempts = 8 AND account_id = aA AND lease_token IS NULL
               FROM public.whatsapp_outbox WHERE id = (v_j ->> 'id')::uuid));
      v_res := v_j ->> 'id';
      v_j := pg_temp.zz_svcj(format(c_enq, tA, 'order_approved', 'k1', wa1, 'text', '{"body": "otra vez"}', NULL));
      PERFORM pg_temp.zz_chk(format('E4 mismo dedupe_key: sin segunda fila ni error, reason=duplicate (%s)', v_j),
        v_j ->> 'enqueued' = 'false' AND v_j ->> 'reason' = 'duplicate' AND v_j ->> 'id' = v_res
        AND (SELECT count(*) = 1 FROM public.whatsapp_outbox WHERE tenant_id = tA AND dedupe_key = 'k1'));
      PERFORM pg_temp.zz_ex('E5 to_wa_id invalido => 23514',
        pg_temp.zz_svc(format(c_enq, tA, 'order_approved', 'k-bad', 'abc', 'text', '{}', NULL)), 'ERR');
      PERFORM pg_temp.zz_chk('E5b el error es 23514',
        split_part(pg_temp.zz_svc(format(c_enq, tA, 'order_approved', 'k-bad', 'abc', 'text', '{}', NULL)), '|', 2) = '23514');
      PERFORM pg_temp.zz_chk('E6 pedido de OTRO tenant => 22023',
        split_part(pg_temp.zz_svc(format(c_enq, tA, 'order_approved', 'k-ord', wa1, 'text', '{}', oB)), '|', 2) = '22023'
        AND NOT EXISTS (SELECT 1 FROM public.whatsapp_outbox WHERE dedupe_key = 'k-ord'));
      PERFORM pg_temp.zz_chk('E6b pedido inexistente => 22023',
        split_part(pg_temp.zz_svc(format(c_enq, tA, 'order_approved', 'k-ord', wa1, 'text', '{}', gen_random_uuid())), '|', 2) = '22023');
      PERFORM pg_temp.zz_chk('E7 kind invalido => 23514',
        split_part(pg_temp.zz_svc(format(c_enq, tA, 'order_approved', 'k-kind', wa1, 'video', '{}', NULL)), '|', 2) = '23514');

      -- ================================================================ claim
      PERFORM pg_temp.zz_svcj(format(c_enq, tA, 'order_approved', 'k2', wa1, 'text', '{"body": "hola k2"}', NULL));
      PERFORM pg_temp.zz_svcj(format(c_enq, tA, 'order_approved', 'k3', wa1, 'text', '{"body": "hola k3"}', NULL));
      PERFORM pg_temp.zz_svcj(format(c_enq, tA, 'order_approved', 'k4', wa1, 'text', '{"body": "hola k4"}', NULL));
      PERFORM pg_temp.zz_chk('C0 4 filas vencidas de A (k1..k4)',
        (SELECT count(*) = 4 FROM public.whatsapp_outbox WHERE tenant_id = tA AND dedupe_key IN ('k1', 'k2', 'k3', 'k4') AND status = 'pending'));

      v_res := pg_temp.zz_svc(format(c_clm, 2, 120));
      v_ids := pg_temp.zz_ids(v_res);
      PERFORM pg_temp.zz_chk(format('C1 claim(2): 2 filas de A, leased (%s)', left(v_res, 300)),
        cardinality(v_ids) = 2
        AND (SELECT count(*) = 2 AND bool_and(dedupe_key IN ('k1', 'k2', 'k3', 'k4') AND status = 'sending' AND attempts = 1
                                             AND lease_token IS NOT NULL AND lease_until = now() + interval '120 seconds')
               FROM public.whatsapp_outbox WHERE id = ANY (v_ids)));
      PERFORM pg_temp.zz_chk('C1b el claim devuelve phone_number_id, lease_token y last_inbound_at de la conversacion',
        (SELECT bool_and(e ->> 'phone_number_id' = pA AND e ->> 'to_wa_id' = wa1 AND (e ->> 'attempts')::int = 1
                         AND (e ->> 'max_attempts')::int = 8 AND (e ->> 'lease_token')::uuid = o.lease_token
                         AND (e ->> 'last_inbound_at')::timestamptz = c_t2::timestamptz AND e ->> 'tenant_id' = tA::text)
           FROM jsonb_array_elements(pg_temp.zz_json(v_res)) e
           JOIN public.whatsapp_outbox o ON o.id = (e ->> 'id')::uuid));

      v_ids2 := pg_temp.zz_ids(pg_temp.zz_svc(format(c_clm, 50, 120)));
      PERFORM pg_temp.zz_chk('C2 segundo claim: las otras 2 de A, sin solape; nunca disabled ni futura',
        cardinality(v_ids2) = 2 AND NOT (v_ids && v_ids2)
        AND (SELECT bool_and(dedupe_key IN ('k1', 'k2', 'k3', 'k4')) FROM public.whatsapp_outbox WHERE id = ANY (v_ids2)));
      PERFORM pg_temp.zz_chk('C3 tercer claim: nada (leased, futura, disabled)',
        cardinality(pg_temp.zz_ids(pg_temp.zz_svc(format(c_clm, 10, 120)))) = 0
        AND (SELECT status = 'pending' FROM public.whatsapp_outbox WHERE dedupe_key = 'kB-direct')
        AND (SELECT status = 'pending' FROM public.whatsapp_outbox WHERE dedupe_key = 'k-fut'));

      qX := v_ids[1];  qZ := v_ids[2];  qW := v_ids2[1];  qY := v_ids2[2];
      SELECT lease_token INTO tokX FROM public.whatsapp_outbox WHERE id = qX;
      SELECT lease_token INTO tokZ FROM public.whatsapp_outbox WHERE id = qZ;
      SELECT lease_token INTO tokW FROM public.whatsapp_outbox WHERE id = qW;

      UPDATE public.whatsapp_outbox SET lease_until = now() - interval '1 second' WHERE id = qX;
      v_ids := pg_temp.zz_ids(pg_temp.zz_svc(format(c_clm, 10, 120)));
      SELECT lease_token INTO tokX2 FROM public.whatsapp_outbox WHERE id = qX;
      PERFORM pg_temp.zz_chk('C4 lease vencido: se reclama con token nuevo y attempts 2',
        v_ids = ARRAY[qX] AND tokX2 IS NOT NULL AND tokX2 <> tokX
        AND (SELECT status = 'sending' AND attempts = 2 FROM public.whatsapp_outbox WHERE id = qX));

      UPDATE public.whatsapp_outbox SET lease_until = now() - interval '1 second', attempts = max_attempts WHERE id = qY;
      v_ids := pg_temp.zz_ids(pg_temp.zz_svc(format(c_clm, 10, 120)));
      PERFORM pg_temp.zz_chk('C5 lease vencido sin intentos restantes: pasa a dead y no se devuelve',
        cardinality(v_ids) = 0
        AND (SELECT status = 'dead' AND lease_token IS NULL AND lease_until IS NULL AND last_error_code IS NOT NULL
               FROM public.whatsapp_outbox WHERE id = qY));

      PERFORM pg_temp.zz_chk('C6 worker tardio con el token viejo: no-op (false)',
        pg_temp.zz_svc(format(c_fin, qX, tokX, 'sent', 'wamid.zzLate', NULL, NULL, NULL)) = 'false'
        AND (SELECT status = 'sending' AND lease_token = tokX2 AND sent_wamid IS NULL FROM public.whatsapp_outbox WHERE id = qX)
        AND NOT EXISTS (SELECT 1 FROM public.whatsapp_messages WHERE wamid = 'wamid.zzLate'));

      -- ================================================================ finish
      PERFORM pg_temp.zz_chk('F1 token ajeno: false y la fila no cambia',
        pg_temp.zz_svc(format(c_fin, qZ, gen_random_uuid(), 'sent', 'wamid.zzF1', NULL, NULL, NULL)) = 'false'
        AND (SELECT status = 'sending' AND lease_token = tokZ AND sent_wamid IS NULL FROM public.whatsapp_outbox WHERE id = qZ));

      v_res := pg_temp.zz_svc(format(c_fin, qZ, tokZ, 'sent', 'wamid.zzF2', NULL, NULL, NULL));
      PERFORM pg_temp.zz_chk(format('F2 sent: outbox sent + sent_wamid + lease limpio (%s)', v_res),
        v_res = 'true'
        AND (SELECT status = 'sent' AND sent_wamid = 'wamid.zzF2' AND sent_at IS NOT NULL AND lease_token IS NULL AND lease_until IS NULL
               FROM public.whatsapp_outbox WHERE id = qZ));
      PERFORM pg_temp.zz_chk('F2b sent crea el mensaje saliente (out, text, sent, outbox_id, conversacion, cuerpo)',
        (SELECT count(*) = 1 AND bool_and(m.direction = 'out' AND m.kind = 'text' AND m.status = 'sent' AND m.status_rank = 1
                                          AND m.outbox_id = qZ AND m.tenant_id = tA AND m.wa_id = wa1 AND m.body LIKE 'hola k%'
                                          AND m.conversation_id = (SELECT c.id FROM public.whatsapp_conversations c WHERE c.account_id = aA AND c.wa_id = wa1))
           FROM public.whatsapp_messages m WHERE m.wamid = 'wamid.zzF2'));
      PERFORM pg_temp.zz_chk('F3 finish repetido con el mismo token: false',
        pg_temp.zz_svc(format(c_fin, qZ, tokZ, 'sent', 'wamid.zzF3', NULL, NULL, NULL)) = 'false');

      PERFORM pg_temp.zz_svcj(format(c_ing, pA, pg_temp.zz_ev('[]'::jsonb, '[]'::jsonb, jsonb_build_array(pg_temp.zz_s('wamid.zzF4', wa1, c_t2, 'delivered')))));
      v_res := pg_temp.zz_svc(format(c_fin, qW, tokW, 'sent', 'wamid.zzF4', NULL, NULL, NULL));
      PERFORM pg_temp.zz_chk(format('F4 sent sobre un placeholder status_only: se mejora sin perder el estado (%s)', v_res),
        v_res = 'true'
        AND (SELECT count(*) = 1 AND bool_and(kind = 'text' AND outbox_id = qW AND status = 'delivered' AND status_rank = 2 AND body IS NOT NULL)
               FROM public.whatsapp_messages WHERE wamid = 'wamid.zzF4'));

      v_res := pg_temp.zz_svc(format(c_fin, qX, tokX2, 'pending', NULL, '131000', 'fallo temporal', now() + interval '5 minutes'));
      PERFORM pg_temp.zz_chk(format('F5 pending (reintento): lease limpio, error guardado, next_attempt_at futuro (%s)', v_res),
        v_res = 'true'
        AND (SELECT status = 'pending' AND lease_token IS NULL AND lease_until IS NULL AND attempts = 2
                    AND last_error_code = '131000' AND last_error = 'fallo temporal'
                    AND next_attempt_at = now() + interval '5 minutes'
               FROM public.whatsapp_outbox WHERE id = qX));
      PERFORM pg_temp.zz_chk('F6 la fila en backoff no se reclama antes de tiempo',
        NOT (qX = ANY (pg_temp.zz_ids(pg_temp.zz_svc(format(c_clm, 10, 120))))));

      PERFORM pg_temp.zz_svcj(format(c_enq, tA, 'order_approved', 'k5', wa1, 'text', '{"body": "hola k5"}', NULL));
      PERFORM pg_temp.zz_svcj(format(c_enq, tA, 'order_approved', 'k6', wa1, 'text', '{"body": "hola k6"}', NULL));
      PERFORM pg_temp.zz_svcj(format(c_enq, tA, 'order_approved', 'k7', wa1, 'text', '{"body": "hola k7"}', NULL));
      SELECT id INTO q5 FROM public.whatsapp_outbox WHERE tenant_id = tA AND dedupe_key = 'k5';
      SELECT id INTO q6 FROM public.whatsapp_outbox WHERE tenant_id = tA AND dedupe_key = 'k6';
      SELECT id INTO q7 FROM public.whatsapp_outbox WHERE tenant_id = tA AND dedupe_key = 'k7';
      v_ids := pg_temp.zz_ids(pg_temp.zz_svc(format(c_clm, 10, 120)));
      PERFORM pg_temp.zz_chk('F7 claim de k5..k7',
        q5 IS NOT NULL AND v_ids @> ARRAY[q5, q6, q7] AND cardinality(v_ids) = 3);
      SELECT lease_token INTO tok5 FROM public.whatsapp_outbox WHERE id = q5;
      SELECT lease_token INTO tok6 FROM public.whatsapp_outbox WHERE id = q6;
      SELECT lease_token INTO tok7 FROM public.whatsapp_outbox WHERE id = q7;

      -- (llamada y comprobacion en sentencias separadas: la sentencia que llama no ve sus propios cambios en su snapshot)
      v_res := pg_temp.zz_svc(format(c_fin, q5, tok5, 'dead', NULL, '100', 'parametro invalido', NULL));
      PERFORM pg_temp.zz_chk('F8 dead (permanente): ' || coalesce(v_res, 'NULL'),
        v_res = 'true'
        AND (SELECT status = 'dead' AND lease_token IS NULL AND last_error_code = '100' FROM public.whatsapp_outbox WHERE id = q5));
      v_res := pg_temp.zz_svc(format(c_fin, q6, tok6, 'template_required', NULL, '131047', 'fuera de ventana', NULL));
      PERFORM pg_temp.zz_chk('F9 template_required (terminal en v1): ' || coalesce(v_res, 'NULL'),
        v_res = 'true'
        AND (SELECT status = 'template_required' AND lease_token IS NULL FROM public.whatsapp_outbox WHERE id = q6));
      UPDATE public.whatsapp_outbox SET max_attempts = 1 WHERE id = q7;   -- attempts = 1 = max
      v_res := pg_temp.zz_svc(format(c_fin, q7, tok7, 'pending', NULL, '131000', 'agotado', now() + interval '1 minute'));
      PERFORM pg_temp.zz_chk('F10 pending sin intentos restantes => dead: ' || coalesce(v_res, 'NULL'),
        v_res = 'true'
        AND (SELECT status = 'dead' AND lease_token IS NULL FROM public.whatsapp_outbox WHERE id = q7));
      UPDATE public.whatsapp_outbox SET next_attempt_at = now() - interval '1 hour' WHERE id IN (q5, q6, q7);
      v_ids := pg_temp.zz_ids(pg_temp.zz_svc(format(c_clm, 50, 120)));
      PERFORM pg_temp.zz_chk('F11 dead / template_required nunca se reclaman',
        NOT (v_ids && ARRAY[q5, q6, q7])
        AND (SELECT status = 'template_required' FROM public.whatsapp_outbox WHERE id = q6));

      PERFORM pg_temp.zz_chk('F12 resultado invalido => 22023',
        split_part(pg_temp.zz_svc(format(c_fin, gen_random_uuid(), gen_random_uuid(), 'retry', NULL, NULL, NULL, NULL)), '|', 2) = '22023');
      PERFORM pg_temp.zz_chk('F13 sent sin wamid => 22023',
        split_part(pg_temp.zz_svc(format(c_fin, gen_random_uuid(), gen_random_uuid(), 'sent', NULL, NULL, NULL, NULL)), '|', 2) = '22023');
      PERFORM pg_temp.zz_chk('F14 pending sin next_attempt_at => 22023',
        split_part(pg_temp.zz_svc(format(c_fin, gen_random_uuid(), gen_random_uuid(), 'pending', NULL, NULL, NULL, NULL)), '|', 2) = '22023');

      -- ================================================================ clamp de limite y lease
      INSERT INTO public.whatsapp_outbox (tenant_id, account_id, event_type, dedupe_key, to_wa_id, next_attempt_at)
      SELECT tA, aA, 'zz_event', 'kc-' || g, wa2, now() - interval '1 minute' FROM generate_series(1, 60) g;
      v_ids := pg_temp.zz_ids(pg_temp.zz_svc(format(c_clm, 0, 5)));
      PERFORM pg_temp.zz_chk('L1 claim(0, 5): limite >= 1 y lease minimo 30 s',
        cardinality(v_ids) = 1
        AND (SELECT lease_until = now() + interval '30 seconds' FROM public.whatsapp_outbox WHERE id = v_ids[1]));
      PERFORM pg_temp.zz_chk('L2 claim(1000): tope 50',
        cardinality(pg_temp.zz_ids(pg_temp.zz_svc(format(c_clm, 1000, 120)))) = 50);
      PERFORM pg_temp.zz_chk('L3 claim(NULL, NULL): defaults (quedan 9 de 60)',
        cardinality(pg_temp.zz_ids(pg_temp.zz_svc(format(c_clm, NULL, NULL)))) = 9);

      -- ================================================================ D-BSUID en el outbox
      v_j := pg_temp.zz_svcj(format(c_enq8, tA, 'order_approved', 'k-u1', NULL, 'text', '{"body": "hola bsuid"}', NULL, uA));
      PERFORM pg_temp.zz_chk(format('B1 encolar a un destinatario solo-BSUID (%s)', v_j),
        v_j ->> 'enqueued' = 'true'
        AND (SELECT to_wa_id IS NULL AND to_user_id = uA FROM public.whatsapp_outbox WHERE id = (v_j ->> 'id')::uuid));
      qX := (v_j ->> 'id')::uuid;
      v_res := pg_temp.zz_svc(format(c_clm, 10, 120));
      PERFORM pg_temp.zz_chk(format('B2 el claim devuelve to_user_id y la ventana de la conversacion con ese BSUID (%s)', left(v_res, 300)),
        pg_temp.zz_ids(v_res) = ARRAY[qX]
        AND (SELECT bool_and(e -> 'to_wa_id' = 'null'::jsonb AND e ->> 'to_user_id' = uA
                             AND (e ->> 'last_inbound_at')::timestamptz = c_t2::timestamptz)
               FROM jsonb_array_elements(pg_temp.zz_json(v_res)) e));
      SELECT lease_token INTO tokX FROM public.whatsapp_outbox WHERE id = qX;
      v_res := pg_temp.zz_svc(format(c_fin, qX, tokX, 'sent', 'wamid.zzBU', NULL, NULL, NULL));
      PERFORM pg_temp.zz_chk('B3 sent a un BSUID: mensaje saliente con user_id, sin wa_id, en la conversacion del cliente: ' || coalesce(v_res, 'NULL'),
        v_res = 'true'
        AND (SELECT wa_id IS NULL AND user_id = uA AND direction = 'out'
                    AND conversation_id = (SELECT c.id FROM public.whatsapp_conversations c WHERE c.account_id = aA AND c.wa_id = wa1)
               FROM public.whatsapp_messages WHERE wamid = 'wamid.zzBU'));
      PERFORM pg_temp.zz_chk('B4 encolar sin telefono ni BSUID => 23514',
        split_part(pg_temp.zz_svc(format(c_enq8, tA, 'order_approved', 'k-u0', NULL, 'text', '{}', NULL, NULL)), '|', 2) = '23514');
      v_j := pg_temp.zz_svcj(format(c_enq, tA, 'order_approved', 'k-ord-ok', wa1, 'text', '{"body": "pedido"}', oA));
      PERFORM pg_temp.zz_chk(format('E8 pedido del propio tenant: se encola con order_id (%s)', v_j),
        v_j ->> 'enqueued' = 'true'
        AND (SELECT order_id = oA FROM public.whatsapp_outbox WHERE id = (v_j ->> 'id')::uuid));

      -- ================================================================ CHECKs (23514) y escrituras de service_role
      PERFORM pg_temp.zz_ex('K1 phone_number_id no numerico',
        pg_temp.zz_try('{"role": "service_role"}', 'service_role',
          format('INSERT INTO public.whatsapp_accounts (tenant_id, phone_number_id) VALUES (%L, %L)', tC, 'abc')), '23514');
      PERFORM pg_temp.zz_ex('K2 status de outbox fuera del design',
        pg_temp.zz_try('{"role": "service_role"}', 'service_role',
          format('UPDATE public.whatsapp_outbox SET status = %L WHERE id = %L', 'retry', qZ)), '23514');
      PERFORM pg_temp.zz_ex('K3 sending sin lease',
        pg_temp.zz_try('{"role": "service_role"}', 'service_role',
          format('UPDATE public.whatsapp_outbox SET status = %L WHERE id = %L', 'sending', q5)), '23514');
      PERFORM pg_temp.zz_ex('K4 status de mensaje invalido',
        pg_temp.zz_try('{"role": "service_role"}', 'service_role',
          format('INSERT INTO public.whatsapp_messages (tenant_id, account_id, wamid, direction, wa_id, kind, status) VALUES (%L, %L, %L, %L, %L, %L, %L)',
                 tA, aA, 'wamid.zzK4', 'in', wa1, 'text', 'bogus')), '23514');
      PERFORM pg_temp.zz_ex('K5 max_attempts 0',
        pg_temp.zz_try('{"role": "service_role"}', 'service_role',
          format('INSERT INTO public.whatsapp_outbox (tenant_id, account_id, event_type, dedupe_key, to_wa_id, max_attempts) VALUES (%L, %L, %L, %L, %L, 0)',
                 tA, aA, 'zz_event', 'k-k5', wa1)), '23514');
      PERFORM pg_temp.zz_ex('K6 wa_id de mensaje invalido',
        pg_temp.zz_try('{"role": "service_role"}', 'service_role',
          format('INSERT INTO public.whatsapp_messages (tenant_id, account_id, wamid, direction, wa_id, kind) VALUES (%L, %L, %L, %L, %L, %L)',
                 tA, aA, 'wamid.zzK6', 'in', 'abc', 'text')), '23514');
      PERFORM pg_temp.zz_ex('K6b mensaje sin wa_id ni user_id',
        pg_temp.zz_try('{"role": "service_role"}', 'service_role',
          format('INSERT INTO public.whatsapp_messages (tenant_id, account_id, wamid, direction, kind) VALUES (%L, %L, %L, %L, %L)',
                 tA, aA, 'wamid.zzK6b', 'in', 'text')), '23514');
      PERFORM pg_temp.zz_ex('K6c conversacion sin wa_id ni user_id',
        pg_temp.zz_try('{"role": "service_role"}', 'service_role',
          format('INSERT INTO public.whatsapp_conversations (tenant_id, account_id) VALUES (%L, %L)', tA, aA)), '23514');
      PERFORM pg_temp.zz_ex('K6d BSUID con espacios',
        pg_temp.zz_try('{"role": "service_role"}', 'service_role',
          format('INSERT INTO public.whatsapp_conversations (tenant_id, account_id, user_id) VALUES (%L, %L, %L)', tA, aA, 'a b')), '23514');
      PERFORM pg_temp.zz_ex('K6e misma conversacion dos veces => 23505 (contact_key unico)',
        pg_temp.zz_try('{"role": "service_role"}', 'service_role',
          format('INSERT INTO public.whatsapp_conversations (tenant_id, account_id, wa_id) VALUES (%L, %L, %L)', tA, aA, wa1)), '23505');
      PERFORM pg_temp.zz_ex('K6f fila con tenant distinto al de su cuenta => 23503 (FK compuesta)',
        pg_temp.zz_try('{"role": "service_role"}', 'service_role',
          format('INSERT INTO public.whatsapp_conversations (tenant_id, account_id, wa_id) VALUES (%L, %L, %L)', tB, aA, wa9)), '23503');
      PERFORM pg_temp.zz_ex('K6g outbox con tenant distinto al de su cuenta => 23503',
        pg_temp.zz_try('{"role": "service_role"}', 'service_role',
          format('INSERT INTO public.whatsapp_outbox (tenant_id, account_id, event_type, dedupe_key, to_wa_id) VALUES (%L, %L, %L, %L, %L)',
                 tB, aA, 'zz_event', 'k-mix', wa1)), '23503');
      PERFORM pg_temp.zz_ex('K6h service_role borra un mensaje',
        pg_temp.zz_try('{"role": "service_role"}', 'service_role',
          format('DELETE FROM public.whatsapp_messages WHERE wamid = %L', 'wamid.zzE1')), 'OK');
      PERFORM pg_temp.zz_ex('K6i service_role borra una conversacion',
        pg_temp.zz_try('{"role": "service_role"}', 'service_role',
          format('DELETE FROM public.whatsapp_conversations WHERE account_id = %L AND contact_key = %L', aA, wa2)), 'OK');
      PERFORM pg_temp.zz_ex('K6j service_role borra una fila del outbox',
        pg_temp.zz_try('{"role": "service_role"}', 'service_role',
          format('DELETE FROM public.whatsapp_outbox WHERE id = %L', qY)), 'OK');
      PERFORM pg_temp.zz_chk('K6k los borrados de service_role se aplicaron',
        NOT EXISTS (SELECT 1 FROM public.whatsapp_messages WHERE wamid = 'wamid.zzE1')
        AND NOT EXISTS (SELECT 1 FROM public.whatsapp_conversations WHERE account_id = aA AND contact_key = wa2)
        AND NOT EXISTS (SELECT 1 FROM public.whatsapp_outbox WHERE id = qY)
        AND (SELECT conversation_id IS NULL FROM public.whatsapp_messages WHERE wamid = 'wamid.zzE2'));
      PERFORM pg_temp.zz_ex('K7 service_role inserta una cuenta',
        pg_temp.zz_try('{"role": "service_role"}', 'service_role',
          format('INSERT INTO public.whatsapp_accounts (tenant_id, phone_number_id) VALUES (%L, %L)', tC, pA || '3')), 'OK');
      PERFORM pg_temp.zz_ex('K8 service_role actualiza la cuenta',
        pg_temp.zz_try('{"role": "service_role"}', 'service_role',
          format('UPDATE public.whatsapp_accounts SET enabled = true WHERE tenant_id = %L', tC)), 'OK');
      PERFORM pg_temp.zz_ex('K9 service_role borra la cuenta',
        pg_temp.zz_try('{"role": "service_role"}', 'service_role',
          format('DELETE FROM public.whatsapp_accounts WHERE tenant_id = %L', tC)), 'OK');
      PERFORM pg_temp.zz_chk('K10 escrituras de service_role aplicadas (la cuenta de C ya no existe)',
        NOT EXISTS (SELECT 1 FROM public.whatsapp_accounts WHERE tenant_id = tC));
    END IF;

    -- ================================================================ RLS y privilegios (authenticated / anon)
    IF v_rls THEN
      INSERT INTO public.permission_matrix (tenant_id, role_name, resource, can_view, can_create, can_edit, can_delete, can_export, can_approve, view_scope, edit_scope, delete_scope)
      VALUES (tA, 'admin',        'pedidos', true,  true,  true,  true,  true,  true,  'all', 'all', 'all'),
             (tB, 'admin',        'pedidos', true,  true,  true,  true,  true,  true,  'all', 'all', 'all'),
             (tA, 'zzwa_sin_ver', 'pedidos', false, false, false, false, false, false, 'own', 'own', 'own')
      ON CONFLICT (tenant_id, role_name, resource) DO UPDATE SET
        can_view = EXCLUDED.can_view, can_create = EXCLUDED.can_create, can_edit = EXCLUDED.can_edit,
        can_delete = EXCLUDED.can_delete, can_export = EXCLUDED.can_export, can_approve = EXCLUDED.can_approve,
        view_scope = EXCLUDED.view_scope, edit_scope = EXCLUDED.edit_scope, delete_scope = EXCLUDED.delete_scope;

      jA   := jsonb_build_object('sub', gen_random_uuid(), 'role', 'authenticated', 'app_metadata', jsonb_build_object('tenant_id', tA, 'roles', jsonb_build_array('admin')))::text;
      jB   := jsonb_build_object('sub', gen_random_uuid(), 'role', 'authenticated', 'app_metadata', jsonb_build_object('tenant_id', tB, 'roles', jsonb_build_array('admin')))::text;
      jNo  := jsonb_build_object('sub', gen_random_uuid(), 'role', 'authenticated', 'app_metadata', jsonb_build_object('tenant_id', tA, 'roles', jsonb_build_array('zzwa_sin_ver')))::text;
      jCus := jsonb_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text;   -- cliente de tienda: sin tenant

      FOREACH v_t IN ARRAY c_tables LOOP
        EXECUTE format('SELECT count(*) FROM public.%I WHERE tenant_id = %L', v_t, tA) INTO v_n;
        EXECUTE format('SELECT count(*) FROM public.%I WHERE tenant_id = %L', v_t, tB) INTO v_nb;
        PERFORM pg_temp.zz_chk(format('R0 %s: hay filas de A y de B para que la prueba signifique algo', v_t), v_n > 0 AND v_nb > 0);
        PERFORM pg_temp.zz_chk(format('R1 %s: staff de A ve todas las de A y ninguna ajena', v_t),
          pg_temp.zz_q(jA, 'authenticated',
            format($q$SELECT count(*) FILTER (WHERE tenant_id = %L) || ':' || count(*) FILTER (WHERE tenant_id IS DISTINCT FROM %L) FROM public.%I$q$, tA, tA, v_t))
          = v_n || ':0');
        PERFORM pg_temp.zz_chk(format('R2 %s: staff de B no ve filas de A (y si las suyas)', v_t),
          pg_temp.zz_q(jB, 'authenticated',
            format($q$SELECT count(*) FILTER (WHERE tenant_id = %L) || ':' || count(*) FILTER (WHERE tenant_id = %L) FROM public.%I$q$, tA, tB, v_t))
          = '0:' || v_nb);
        PERFORM pg_temp.zz_chk(format('R3 %s: cliente de tienda (sin tenant) ve 0', v_t),
          pg_temp.zz_q(jCus, 'authenticated', format('SELECT count(*) FROM public.%I', v_t)) = '0');
        PERFORM pg_temp.zz_chk(format('R4 %s: staff de A sin pedidos.view ve 0', v_t),
          pg_temp.zz_q(jNo, 'authenticated', format('SELECT count(*) FROM public.%I', v_t)) = '0');
      END LOOP;

      v_snap1 := pg_temp.zz_snap();
      FOREACH v_t IN ARRAY c_tables LOOP
        PERFORM pg_temp.zz_ex(format('R5 %s: anon SELECT', v_t),
          pg_temp.zz_try(c_anon, 'anon', format('SELECT count(*) FROM public.%I', v_t)), '42501');
        PERFORM pg_temp.zz_ex(format('R6 %s: anon INSERT', v_t),
          pg_temp.zz_try(c_anon, 'anon', format('INSERT INTO public.%I (tenant_id) VALUES (%L)', v_t, tA)), '42501');
        PERFORM pg_temp.zz_ex(format('R7 %s: staff INSERT', v_t),
          pg_temp.zz_try(jA, 'authenticated', format('INSERT INTO public.%I (tenant_id) VALUES (%L)', v_t, tA)), '42501');
        PERFORM pg_temp.zz_ex(format('R8 %s: staff UPDATE', v_t),
          pg_temp.zz_try(jA, 'authenticated', format('UPDATE public.%I SET tenant_id = tenant_id WHERE tenant_id = %L', v_t, tA)), '42501');
        PERFORM pg_temp.zz_ex(format('R9 %s: staff DELETE', v_t),
          pg_temp.zz_try(jA, 'authenticated', format('DELETE FROM public.%I WHERE tenant_id = %L', v_t, tA)), '42501');
      END LOOP;

      FOREACH v_t IN ARRAY ARRAY[
          format(c_ing, pA, pg_temp.zz_ev(jsonb_build_array(pg_temp.zz_m('wamid.zzR', wa1, c_t3, 'x')))),
          format(c_enq, tA, 'order_approved', 'k-rls', wa1, 'text', '{}', NULL),
          format(c_clm, 50, 120),
          format(c_fin, gen_random_uuid(), gen_random_uuid(), 'dead', NULL, NULL, NULL, NULL)]
      LOOP
        PERFORM pg_temp.zz_ex(format('R10 authenticated EXECUTE: %s', left(v_t, 60)), pg_temp.zz_try(jA, 'authenticated', v_t), '42501');
        PERFORM pg_temp.zz_ex(format('R11 anon EXECUTE: %s', left(v_t, 60)), pg_temp.zz_try(c_anon, 'anon', v_t), '42501');
      END LOOP;
      v_snap2 := pg_temp.zz_snap();
      PERFORM pg_temp.zz_chk('R12 tras los intentos de anon / authenticated las 4 tablas quedaron IDENTICAS', v_snap1 = v_snap2);
    END IF;

    SELECT string_agg(msg, E'\n - ') INTO v_fail FROM zz_fail;
    RAISE EXCEPTION 'wa_sentinel' USING ERRCODE = 'ZZ001', DETAIL = coalesce(v_fail, '');
  EXCEPTION WHEN SQLSTATE 'ZZ001' THEN
    GET STACKED DIAGNOSTICS v_fail = PG_EXCEPTION_DETAIL;   -- fixtures, GUCs y rol deshechos
  END;

  PERFORM set_config('request.jwt.claims', '', true);

  -- las variables de plpgsql sobreviven al rollback del sub-bloque: si se omitio, el log dice POR QUE
  IF NOT v_svc THEN
    RAISE NOTICE 'WA VERIFY: bloque service_role OMITIDO (no se verificaron ingest / enqueue / claim / finish en ejecucion)';
  END IF;
  IF NOT v_rls THEN
    RAISE NOTICE 'WA VERIFY: bloque RLS OMITIDO (faltan los roles anon / authenticated)';
  END IF;
  -- marca legible para la prueba en seco (el SQL Editor puede ocultar los NOTICE)
  PERFORM set_config('wa.behavior',
    CASE WHEN v_svc AND v_rls THEN 'ran'
         ELSE format('skipped: service_role=%s rls=%s', v_svc, v_rls) END, true);

  IF coalesce(v_fail, '') <> '' THEN
    RAISE EXCEPTION E'WA VERIFY FAIL (comportamiento):\n - %', v_fail;
  END IF;
END
$verify_behavior$;

COMMIT;
