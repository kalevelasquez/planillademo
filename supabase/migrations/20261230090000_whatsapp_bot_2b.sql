-- =============================================================================
-- WhatsApp bot Etapa 2b (change: whatsapp-bot-2b) - pedidos por chat
-- DEPLOY: hacer el push a main en horario de poco trafico (ALTER TABLE sobre orders/products/tenants).
--
-- QUE CREA / CAMBIA
--   Columnas (datos, aditivas, sin backfill):
--     * orders.delivery_address   text NULL, CHECK orders_delivery_address_chk (NULL o 1..300 sin espacios extremos)
--     * products.sale_unit        text NULL (NULL = default del tenant), CHECK products_sale_unit_chk (lista cerrada)
--     * tenants.default_sale_unit text NOT NULL DEFAULT 'unidad', CHECK tenants_default_sale_unit_chk
--       Lista cerrada de unidades: caja, bolsa, unidad, libra, saco, docena (CHECK IN, sin tipo enum).
--   Consentimiento (D12): nivel 'minimal' de la categoria utility. La CHECK de status de 2a (auto-nombrada)
--     se busca POR DEFINICION en pg_constraint, se elimina y se recrea como whatsapp_consents_status_chk
--     (+ 'minimal') junto a whatsapp_consents_minimal_utility_chk (minimal => category utility). "minimal exige
--     cliente" va en el trigger guard (como opted_in: una CHECK sobre customer_id romperia el SET NULL de la FK).
--   Matriz de avisos (D13): whatsapp_utility_notice_allowed(level, event_type, payload) IMMUTABLE, UNA fuente:
--     opted_in => todo; opted_out => nada; cualquier otro (minimal, NULL = sin fila, desconocido) => solo
--     order_status con payload.order_status IN ('In Preparation', 'Cancelled'). La usan whatsapp_enqueue_outbound
--     (CREATE OR REPLACE) y whatsapp_outbox_claim (DROP + CREATE: agrega la columna consent_level text al final;
--     utility sin fila => 'minimal') para que el sender re-verifique la matriz. fn_whatsapp_order_status agrega
--     payload.order_status = NEW.status (filas viejas sin esa clave: el claim lo deriva de la dedupe_key
--     'order_status:<id>:<status>'; si no se puede derivar fallan seguro: solo opted_in las envia).
--   Tabla whatsapp_bot_orders (idempotencia D10): PK (conversation_id, flow_id). RLS sin policies, sin grants.
--   RPCs del bot (EXECUTE SOLO service_role; INVOKER salvo place_order):
--     * whatsapp_norm_text(text) IMMUTABLE                        normaliza (minusculas, sin acentos, singular)
--     * whatsapp_bot_catalog(p_tenant_id)                         grupos en stock (clave de tienda, FIFO, unidad)
--     * whatsapp_bot_search_products(p_tenant_id, p_query, p_limit DEFAULT 5)   top N por trigramas / LIKE
--     * whatsapp_bot_alternatives(p_tenant_id, p_product_key, p_limit DEFAULT 4) misma primera palabra
--     * whatsapp_bot_context(p_tenant_id, p_conversation_id) -> jsonb {customer|null, ambiguous, wa_id, user_id,
--         utility, marketing}. ambiguous = sin vincular y 2+ clientes con el telefono => el bot se queda callado.
--     * whatsapp_bot_save_flow(p_conversation_id, p_expected_rev, p_flow) -> boolean (CAS sobre state.bot_rev)
--     * whatsapp_bot_get_state(p_conversation_id) -> jsonb (state con bot_rev normalizado)
--     * whatsapp_bot_place_order(p_tenant_id, p_conversation_id, p_flow_id, p_items, p_name, p_delivery_address)
--         -> jsonb {result created|existing, order_id, order_number, total, customer_id}   SECURITY DEFINER
--         p_items = [{product_key, quantity}] (mismo formato que la tienda). SW001 se re-lanza con DETAIL = la
--         product_key que no alcanza (HINT = nombre). Telefono ambiguo => SW008, nunca otro cliente.
--     * whatsapp_bot_find_store_order(p_tenant_id, p_conversation_id, p_order_number) -> jsonb {found, order_number, ..}
--         solo pedidos Pending del cliente de ESTA conversacion; ajeno o inexistente => exactamente {"found": false}
--   RPCs de configuracion (DEFINER, EXECUTE SOLO authenticated): get_tenant_sale_unit() (personal interno),
--     set_tenant_sale_unit(p_unit) (solo admin; 22023 invalid_unit).
--   set_customer_whatsapp_consent: CREATE OR REPLACE, acepta 'minimal' solo para utility.
--
-- DESPLIEGUE: la migracion es aditiva e inerte para el codigo viejo SALVO la matriz (sin fila => minimal):
--   redeployar whatsapp-webhook y whatsapp-sender inmediatamente despues.
--
-- ROLLBACK: supabase/rollback/20261230090000_whatsapp_bot_2b.down.sql (ANTES del down de 2a).
--
-- AUTOVERIFICACION (cualquier fallo => RAISE EXCEPTION => rollback total)
--   A. catalogo: columnas + CHECKs (status de consents por definicion), tabla de idempotencia, firmas, DEFINER,
--      volatilidad, search_path (incluye el esquema de pg_trgm en las de busqueda), EXECUTE por rol, cuerpos.
--   B. comportamiento (centinela ZZ001, todo se deshace): normalizacion, matriz pura, busqueda (acentos,
--      mayusculas, plural, top 5, sin stock / inactivo / sin precio fuera, precio FIFO, unidad efectiva),
--      alternativas, contexto (telefono ambiguo => ambiguous), CAS, place_order (created / existing / SW001 con
--      DETAIL / SG004 / SG001 / SG003 / SW008 ambiguo / tenant ajeno, Pending web whatsapp sin vendedor, delivery_address, cliente nuevo y vinculo),
--      find_store_order (propio / ajeno / invitado / no Pending), matriz al encolar Y al reclamar (+ consent_level), trigger,
--      minimal (CHECK / guard / ultima gana / BAJA), CHECKs de unidad y direccion, unidades por RPC (admin / no
--      admin), EXECUTE de anon / authenticated. Marca: set_config('wa2b.behavior', 'ran' | 'skipped: ...').
--
-- Reglas (lecciones del deploy de 2a): sin palabras reservadas ni nombres de 1-2 letras como identificadores;
--   sin repeticion acotada > 255 en regex (char_length); en los self-tests la llamada que muta y su comprobacion
--   van en sentencias separadas; los pedidos de prueba respetan orders_seller_required_chk y el guard WA005.
--
-- Requiere: 20261229090000_whatsapp_bot_2a.sql, 20261217100000 (store_place_order_internal), pg_trgm
--   (20260320182000), normalize_sv_phone, assert_internal_user, get_auth_roles.
-- =============================================================================

BEGIN;

SET LOCAL lock_timeout = '3s';

-- >>> IMPLEMENTACION

-- -----------------------------------------------------------------------------
-- 1. Columnas de datos (D8, delivery address). IF NOT EXISTS + DROP/ADD de las CHECKs: el rollback conserva
--    estas columnas (son datos), asi que la migracion se puede re-aplicar despues de su down.
-- -----------------------------------------------------------------------------
ALTER TABLE public.orders   ADD COLUMN IF NOT EXISTS delivery_address  text;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS sale_unit         text;
ALTER TABLE public.tenants  ADD COLUMN IF NOT EXISTS default_sale_unit text NOT NULL DEFAULT 'unidad';

ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS orders_delivery_address_chk;
ALTER TABLE public.orders ADD CONSTRAINT orders_delivery_address_chk
  CHECK (delivery_address IS NULL OR char_length(btrim(delivery_address)) BETWEEN 1 AND 300) NOT VALID;
ALTER TABLE public.orders VALIDATE CONSTRAINT orders_delivery_address_chk;

ALTER TABLE public.products DROP CONSTRAINT IF EXISTS products_sale_unit_chk;
ALTER TABLE public.products ADD CONSTRAINT products_sale_unit_chk
  CHECK (sale_unit IN ('caja', 'bolsa', 'unidad', 'libra', 'saco', 'docena')) NOT VALID;
ALTER TABLE public.products VALIDATE CONSTRAINT products_sale_unit_chk;

ALTER TABLE public.tenants DROP CONSTRAINT IF EXISTS tenants_default_sale_unit_chk;
ALTER TABLE public.tenants ADD CONSTRAINT tenants_default_sale_unit_chk
  CHECK (default_sale_unit IN ('caja', 'bolsa', 'unidad', 'libra', 'saco', 'docena')) NOT VALID;
ALTER TABLE public.tenants VALIDATE CONSTRAINT tenants_default_sale_unit_chk;

-- -----------------------------------------------------------------------------
-- 2. Consentimiento 'minimal' (D12). La CHECK de status de 2a es inline (nombre generado por Postgres): se
--    busca POR DEFINICION (menciona status y opted_out) y se elimina; despues se recrea con nombre explicito.
-- -----------------------------------------------------------------------------
DO $wa2b_status_chk$
DECLARE
  rec record;
BEGIN
  FOR rec IN
    SELECT cns.conname
      FROM pg_constraint cns
     WHERE cns.conrelid = 'public.whatsapp_consents'::regclass
       AND cns.contype = 'c'
       AND pg_get_constraintdef(cns.oid) ~ '\mstatus\M'
       AND pg_get_constraintdef(cns.oid) ~ 'opted_out'
  LOOP
    EXECUTE format('ALTER TABLE public.whatsapp_consents DROP CONSTRAINT %I', rec.conname);
  END LOOP;
END
$wa2b_status_chk$;

ALTER TABLE public.whatsapp_consents DROP CONSTRAINT IF EXISTS whatsapp_consents_minimal_utility_chk;
ALTER TABLE public.whatsapp_consents ADD CONSTRAINT whatsapp_consents_status_chk
  CHECK (status IN ('opted_in', 'opted_out', 'minimal'));
ALTER TABLE public.whatsapp_consents ADD CONSTRAINT whatsapp_consents_minimal_utility_chk
  CHECK (status <> 'minimal' OR category = 'utility');

-- guard BEFORE INSERT: igual que 2a + "minimal exige cliente" (no puede ser CHECK: la FK es ON DELETE SET NULL)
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
  IF NEW.status = 'minimal' AND NEW.customer_id IS NULL THEN
    RAISE EXCEPTION 'whatsapp_consents_minimal_chk: el nivel minimal exige cliente' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_whatsapp_consents_guard() FROM PUBLIC, anon, authenticated, service_role;

-- staff: igual que 2a + 'minimal' (solo utility)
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
     OR p_status IS NULL OR p_status NOT IN ('opted_in', 'opted_out', 'minimal')
     OR (p_status = 'minimal' AND p_category <> 'utility') THEN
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
-- 3. Matriz de avisos utility (D13): UNA fuente para el encolado y el reclamo.
--    opted_in => todo; opted_out => nada; minimal / NULL (sin fila) / desconocido => solo In Preparation y
--    Cancelled de order_status (por payload.order_status: una fila vieja sin esa clave no se envia).
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.whatsapp_utility_notice_allowed(p_level text, p_event_type text, p_payload jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  SELECT CASE
           WHEN p_level = 'opted_in'  THEN true
           WHEN p_level = 'opted_out' THEN false
           ELSE coalesce(p_event_type = 'order_status'
                         AND (p_payload ->> 'order_status') IN ('In Preparation', 'Cancelled'), false)
         END
$$;

REVOKE ALL ON FUNCTION public.whatsapp_utility_notice_allowed(text, text, jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.whatsapp_utility_notice_allowed(text, text, jsonb) TO service_role;

-- enqueue: mismo cuerpo que 2a; utility decide la matriz (antes: solo bloqueaba opted_out)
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
       OR (v_cat = 'utility' AND NOT public.whatsapp_utility_notice_allowed(v_cur, p_event_type, p_payload)) THEN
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

-- claim: mismo cuerpo que 2a; consent_ok de utility = matriz con el nivel vigente AL RECLAMAR, y columna nueva
-- consent_level (utility: sin fila = 'minimal'; marketing: el nivel o NULL; service: NULL) para que el sender
-- re-verifique la matriz. Cambia el tipo de retorno => DROP + CREATE (CREATE OR REPLACE no puede).
DROP FUNCTION public.whatsapp_outbox_claim(int, int);
CREATE FUNCTION public.whatsapp_outbox_claim(p_limit int DEFAULT 10, p_lease_seconds int DEFAULT 120)
RETURNS TABLE(id uuid, tenant_id uuid, account_id uuid, phone_number_id text, to_wa_id text, to_user_id text,
              kind text, payload jsonb, attempts int, max_attempts int, lease_token uuid, last_inbound_at timestamptz,
              event_type text, category text, template jsonb, consent_ok boolean, consent_level text)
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
              w.kind AS rkind,
              -- filas 2a sin payload.order_status: el status sale de la dedupe_key 'order_status:<id>:<status>'
              CASE WHEN w.event_type = 'order_status' AND jsonb_typeof(w.payload) = 'object'
                        AND NOT (w.payload ? 'order_status') AND w.dedupe_key ~ '^order_status:[^:]+:.+$'
                   THEN w.payload || jsonb_build_object('order_status', regexp_replace(w.dedupe_key, '^order_status:[^:]+:', ''))
                   ELSE w.payload END AS rpayload,
              w.attempts AS ratt, w.max_attempts AS rmax, w.lease_token AS rtok,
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
           WHEN 'utility'   THEN public.whatsapp_utility_notice_allowed(lvq.lvl, u.revt, u.rpayload)
           WHEN 'marketing' THEN coalesce(lvq.lvl = 'opted_in', false)
           ELSE false
         END,
         CASE u.rcat
           WHEN 'utility'   THEN coalesce(lvq.lvl, 'minimal')
           WHEN 'marketing' THEN lvq.lvl
         END
    FROM upd u
    JOIN public.whatsapp_accounts a ON a.id = u.racc
    LEFT JOIN LATERAL (
      SELECT CASE WHEN u.rcat IN ('utility', 'marketing')
                  THEN public.whatsapp_consent_current(u.rtenant, u.rcus, u.rto, u.rcat, u.rtu) END AS lvl
    ) lvq ON true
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

-- trigger de avisos: mismo cuerpo que 2a + payload.order_status = NEW.status (lo lee la matriz)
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
            'vars', jsonb_build_object('business_name', v_business, 'order_number', NEW.order_number, 'status_label', v_label),
            'order_status', NEW.status),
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

-- -----------------------------------------------------------------------------
-- 4. Unidad de venta del tenant (D8): leer = personal interno; cambiar = solo admin
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.get_tenant_sale_unit()
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tenant uuid;
  v_unit   text;
BEGIN
  v_tenant := public.assert_internal_user();
  SELECT tnt.default_sale_unit INTO v_unit FROM public.tenants tnt WHERE tnt.id = v_tenant;
  RETURN coalesce(v_unit, 'unidad');
END;
$$;

REVOKE ALL ON FUNCTION public.get_tenant_sale_unit() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_tenant_sale_unit() TO authenticated;

CREATE FUNCTION public.set_tenant_sale_unit(p_unit text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tenant uuid;
  v_unit   text := lower(btrim(coalesce(p_unit, '')));
BEGIN
  v_tenant := public.assert_internal_user();
  IF NOT coalesce('admin' = ANY (public.get_auth_roles()), false) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF v_unit NOT IN ('caja', 'bolsa', 'unidad', 'libra', 'saco', 'docena') THEN
    RAISE EXCEPTION 'invalid_unit' USING ERRCODE = '22023';
  END IF;

  UPDATE public.tenants tnt SET default_sale_unit = v_unit WHERE tnt.id = v_tenant;
  RETURN v_unit;
END;
$$;

REVOKE ALL ON FUNCTION public.set_tenant_sale_unit(text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.set_tenant_sale_unit(text) TO authenticated;

-- -----------------------------------------------------------------------------
-- 5. Catalogo del bot (D6, D7, D8). Normalizacion IMMUTABLE en SQL (sin unaccent: no es IMMUTABLE y seria una
--    extension nueva). Grupo = clave de tienda md5(lower(name)|caliber|quality); solo lotes activos con precio
--    y stock entero (mismo criterio que store_place_order_internal); precio = lote mas viejo con stock (FIFO);
--    unidad efectiva = primer sale_unit no NULL en orden FIFO, si no el default del tenant, si no 'unidad'.
--    search_path con 'extensions': pg_trgm puede vivir en public o en extensions segun el proyecto.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.whatsapp_norm_text(p_text text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  SELECT btrim(regexp_replace(
           regexp_replace(
             regexp_replace(
               lower(translate(coalesce(p_text, ''),
                               'ÁÉÍÓÚÜÑáéíóúüñàèìòùÀÈÌÒÙäëïöÄËÏÖ',
                               'aeiouunaeiouunaeiouaeiouaeioaeio')),
               '[^a-z0-9]+', ' ', 'g'),
             's\M', '', 'g'),
           '\s+', ' ', 'g'))
$$;

REVOKE ALL ON FUNCTION public.whatsapp_norm_text(text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.whatsapp_norm_text(text) TO service_role;

CREATE FUNCTION public.whatsapp_bot_catalog(p_tenant_id uuid)
RETURNS TABLE(product_key text, name text, caliber text, quality text, sale_unit text, price numeric, available bigint)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, extensions, pg_temp
AS $$
  SELECT lots.pkey,
         (array_agg(lots.lname    ORDER BY lots.lentry NULLS LAST, lots.lcreated, lots.lot_id))[1],
         (array_agg(lots.lcaliber ORDER BY lots.lentry NULLS LAST, lots.lcreated, lots.lot_id))[1],
         (array_agg(lots.lquality ORDER BY lots.lentry NULLS LAST, lots.lcreated, lots.lot_id))[1],
         coalesce((array_agg(lots.lunit ORDER BY lots.lentry NULLS LAST, lots.lcreated, lots.lot_id)
                     FILTER (WHERE lots.lunit IS NOT NULL))[1],
                  (SELECT tnt.default_sale_unit FROM public.tenants tnt WHERE tnt.id = p_tenant_id),
                  'unidad'),
         (array_agg(lots.lprice   ORDER BY lots.lentry NULLS LAST, lots.lcreated, lots.lot_id))[1],
         sum(lots.lavail)::bigint
    FROM (SELECT md5(lower(prd.name) || '|' || coalesce(prd.caliber, '') || '|' || coalesce(prd.quality, '')) AS pkey,
                 prd.name AS lname, prd.caliber AS lcaliber, prd.quality AS lquality, prd.sale_unit AS lunit,
                 prd.price AS lprice, floor(prd.available_quantity)::bigint AS lavail,
                 prd.entry_date AS lentry, prd.created_at AS lcreated, prd.id AS lot_id
            FROM public.products prd
           WHERE prd.tenant_id = p_tenant_id
             AND prd.status = 'active'
             AND prd.price > 0
             AND prd.available_quantity >= 1) lots
   GROUP BY lots.pkey
$$;

REVOKE ALL ON FUNCTION public.whatsapp_bot_catalog(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.whatsapp_bot_catalog(uuid) TO service_role;

-- busqueda difusa: greatest(word_similarity(q, nombre), similarity(q, nombre+calibre+calidad)) >= 0.3, o LIKE
-- (la consulta normalizada solo tiene [a-z0-9 ]: sin comodines). Top N (1..10, default 5).
CREATE FUNCTION public.whatsapp_bot_search_products(p_tenant_id uuid, p_query text, p_limit int DEFAULT 5)
RETURNS TABLE(product_key text, name text, caliber text, quality text, sale_unit text, price numeric, available bigint)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, extensions, pg_temp
AS $$
  WITH qry AS (
    SELECT public.whatsapp_norm_text(left(coalesce(p_query, ''), 100)) AS qtext
  ), scored AS (
    SELECT cat.product_key AS skey, cat.name AS sname, cat.caliber AS scaliber, cat.quality AS squality,
           cat.sale_unit AS sunit, cat.price AS sprice, cat.available AS savail,
           public.whatsapp_norm_text(concat_ws(' ', cat.name, cat.caliber, cat.quality)) AS full_n,
           greatest(word_similarity(qry.qtext, public.whatsapp_norm_text(cat.name)),
                    similarity(qry.qtext, public.whatsapp_norm_text(concat_ws(' ', cat.name, cat.caliber, cat.quality)))) AS score,
           qry.qtext
      FROM public.whatsapp_bot_catalog(p_tenant_id) cat
     CROSS JOIN qry
     WHERE qry.qtext <> ''
  )
  SELECT scd.skey, scd.sname, scd.scaliber, scd.squality, scd.sunit, scd.sprice, scd.savail
    FROM scored scd
   WHERE scd.savail >= 1
     AND (scd.score >= 0.3 OR scd.full_n LIKE '%' || scd.qtext || '%')
   ORDER BY scd.score DESC, lower(scd.sname), scd.scaliber NULLS FIRST, scd.squality NULLS FIRST, scd.skey
   LIMIT least(greatest(coalesce(p_limit, 5), 1), 10)
$$;

REVOKE ALL ON FUNCTION public.whatsapp_bot_search_products(uuid, text, int) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.whatsapp_bot_search_products(uuid, text, int) TO service_role;

-- alternativas: misma primera palabra normalizada del nombre ("misma fruta"), otra clave, en stock
CREATE FUNCTION public.whatsapp_bot_alternatives(p_tenant_id uuid, p_product_key text, p_limit int DEFAULT 4)
RETURNS TABLE(product_key text, name text, caliber text, quality text, sale_unit text, price numeric, available bigint)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, extensions, pg_temp
AS $$
  WITH base AS (
    SELECT split_part(public.whatsapp_norm_text(prd.name), ' ', 1) AS first_word,
           lower(btrim(p_product_key)) AS bkey
      FROM public.products prd
     WHERE prd.tenant_id = p_tenant_id
       AND md5(lower(prd.name) || '|' || coalesce(prd.caliber, '') || '|' || coalesce(prd.quality, '')) = lower(btrim(p_product_key))
     ORDER BY prd.entry_date NULLS LAST, prd.created_at, prd.id
     LIMIT 1
  )
  SELECT cat.product_key, cat.name, cat.caliber, cat.quality, cat.sale_unit, cat.price, cat.available
    FROM public.whatsapp_bot_catalog(p_tenant_id) cat
   CROSS JOIN base
   WHERE base.first_word <> ''
     AND cat.product_key <> base.bkey
     AND cat.available >= 1
     AND split_part(public.whatsapp_norm_text(cat.name), ' ', 1) = base.first_word
   ORDER BY lower(cat.name), cat.caliber NULLS FIRST, cat.quality NULLS FIRST, cat.product_key
   LIMIT least(greatest(coalesce(p_limit, 4), 1), 10)
$$;

REVOKE ALL ON FUNCTION public.whatsapp_bot_alternatives(uuid, text, int) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.whatsapp_bot_alternatives(uuid, text, int) TO service_role;

-- -----------------------------------------------------------------------------
-- 6. Contexto y estado del flujo (D1, D2)
-- -----------------------------------------------------------------------------
-- cliente = el vinculado a la conversacion (claim_inbound vincula SOLO con telefono unico). Telefono ambiguo
-- (conversacion sin vincular y 2+ clientes no borrados del tenant con ese telefono) => ambiguous true: el bot
-- se queda CALLADO y no arranca el flujo. utility / marketing NULL = sin fila.
CREATE FUNCTION public.whatsapp_bot_context(p_tenant_id uuid, p_conversation_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_wa      text;
  v_uid     text;
  v_link    uuid;
  v_cid     uuid;
  v_cname   text;
  v_caddr   text;
  v_cstatus text;
  v_matches int := 0;
BEGIN
  SELECT conv.wa_id, conv.user_id, conv.customer_id INTO v_wa, v_uid, v_link
    FROM public.whatsapp_conversations conv
   WHERE conv.id = p_conversation_id AND conv.tenant_id = p_tenant_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'conversation_not_found' USING ERRCODE = '22023';
  END IF;

  IF v_link IS NULL AND v_wa IS NOT NULL THEN
    SELECT count(*) INTO v_matches
      FROM public.customers cus
     WHERE cus.tenant_id = p_tenant_id AND cus.deleted_at IS NULL AND public.normalize_sv_phone(cus.phone) = v_wa;
  END IF;

  IF v_link IS NOT NULL THEN
    SELECT cus.id, coalesce(nullif(btrim(cus.contact_name), ''), cus.business_name), nullif(btrim(coalesce(cus.address, '')), ''),
           coalesce(cus.status, 'activo')
      INTO v_cid, v_cname, v_caddr, v_cstatus
      FROM public.customers cus
     WHERE cus.id = v_link AND cus.tenant_id = p_tenant_id AND cus.deleted_at IS NULL;
  END IF;

  RETURN jsonb_build_object(
    'customer',  CASE WHEN v_cid IS NOT NULL THEN
                   jsonb_build_object('id', v_cid, 'name', v_cname, 'address', v_caddr, 'status', v_cstatus)
                 END,
    'ambiguous', v_matches >= 2,
    'wa_id',     v_wa,
    'user_id',   v_uid,
    'utility',   public.whatsapp_consent_current(p_tenant_id, v_cid, v_wa, 'utility', v_uid),
    'marketing', public.whatsapp_consent_current(p_tenant_id, v_cid, v_wa, 'marketing', v_uid));
END;
$$;

REVOKE ALL ON FUNCTION public.whatsapp_bot_context(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.whatsapp_bot_context(uuid, uuid) TO service_role;

-- CAS: escribe state.flow (o lo quita con NULL) y state.bot_rev = p_expected_rev + 1 SOLO si bot_rev vigente =
-- p_expected_rev (sin bot_rev = 0). Las demas claves de state (consent_prompt_at de 2a) se conservan.
CREATE FUNCTION public.whatsapp_bot_save_flow(p_conversation_id uuid, p_expected_rev int, p_flow jsonb)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_hit  uuid;
  -- SQL NULL o JSON null (supabase-js manda null como JSON) => limpiar el flujo
  v_flow jsonb := CASE WHEN jsonb_typeof(p_flow) = 'null' THEN NULL ELSE p_flow END;
BEGIN
  IF p_conversation_id IS NULL OR p_expected_rev IS NULL OR p_expected_rev < 0 THEN
    RAISE EXCEPTION 'invalid_args' USING ERRCODE = '22023';
  END IF;
  IF v_flow IS NOT NULL AND (jsonb_typeof(v_flow) <> 'object' OR length(v_flow::text) > 16000) THEN
    RAISE EXCEPTION 'invalid_flow' USING ERRCODE = '22023';
  END IF;

  UPDATE public.whatsapp_conversations conv
     SET state      = CASE WHEN v_flow IS NULL THEN coalesce(conv.state, '{}'::jsonb) - 'flow'
                           ELSE coalesce(conv.state, '{}'::jsonb) || jsonb_build_object('flow', v_flow) END
                      || jsonb_build_object('bot_rev', p_expected_rev + 1),
         updated_at = now()
   WHERE conv.id = p_conversation_id
     AND CASE WHEN jsonb_typeof(conv.state -> 'bot_rev') = 'number' THEN (conv.state ->> 'bot_rev')::numeric ELSE 0 END = p_expected_rev
  RETURNING conv.id INTO v_hit;

  RETURN v_hit IS NOT NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.whatsapp_bot_save_flow(uuid, int, jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.whatsapp_bot_save_flow(uuid, int, jsonb) TO service_role;

-- estado completo de la conversacion con bot_rev normalizado (entero, 0 si falta); NULL si no existe
CREATE FUNCTION public.whatsapp_bot_get_state(p_conversation_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  SELECT coalesce(conv.state, '{}'::jsonb)
         || jsonb_build_object('bot_rev', CASE WHEN jsonb_typeof(conv.state -> 'bot_rev') = 'number'
                                               THEN (conv.state ->> 'bot_rev')::numeric::int ELSE 0 END)
    FROM public.whatsapp_conversations conv
   WHERE conv.id = p_conversation_id
$$;

REVOKE ALL ON FUNCTION public.whatsapp_bot_get_state(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.whatsapp_bot_get_state(uuid) TO service_role;

-- -----------------------------------------------------------------------------
-- 7. Pedido por chat (D9, D10, D11)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.whatsapp_bot_orders (
  tenant_id       uuid        NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  conversation_id uuid        NOT NULL REFERENCES public.whatsapp_conversations(id) ON DELETE CASCADE,
  flow_id         uuid        NOT NULL,
  order_id        uuid        NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT whatsapp_bot_orders_pkey PRIMARY KEY (conversation_id, flow_id)
);
CREATE INDEX IF NOT EXISTS ix_wa_bot_orders_order  ON public.whatsapp_bot_orders (order_id);    -- FK desde orders
CREATE INDEX IF NOT EXISTS ix_wa_bot_orders_tenant ON public.whatsapp_bot_orders (tenant_id);   -- FK desde tenants
ALTER TABLE public.whatsapp_bot_orders ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.whatsapp_bot_orders FROM PUBLIC, anon, authenticated, service_role;

-- DEFINER (como store_create_guest_order): llama a store_place_order_internal (sin grants) y su INSERT de un web
-- Pending pasa el guard WA005 porque current_user es el duenio. Orden de locks: conversacion -> tenant ->
-- telefono (las dos ultimas con las MISMAS claves que store_create_guest_order: se serializan entre si).
-- Cliente: el de la conversacion (activo, no borrado) si no, el invitado unico (source whatsapp) del telefono,
-- si no uno nuevo (source whatsapp, telefono = wa_id normalizado, direccion = la del pedido).
-- Topes: SG005 por tenant (los de invitados: 20/h y 60 Pending), SG004 3 Pending por cliente.
-- delivery_address: marca teknergy.web_order_op = id SOLO para ese UPDATE y se limpia enseguida.
CREATE FUNCTION public.whatsapp_bot_place_order(
  p_tenant_id        uuid,
  p_conversation_id  uuid,
  p_flow_id          uuid,
  p_items            jsonb,
  p_name             text,
  p_delivery_address text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  c_guest_hourly_cap CONSTANT int := 20;
  c_guest_open_cap   CONSTANT int := 60;
  c_max_pending      CONSTANT int := 3;

  v_conv_wa   text;
  v_conv_cust uuid;
  v_phone     text;
  v_name      text;
  v_addr      text;
  v_cust_id   uuid;
  v_status    text;
  v_cnt       int;
  v_prev_id   uuid;
  v_prev_num  text;
  v_prev_tot  numeric;
  v_prev_cus  uuid;
  v_order     uuid;
  v_number    text;
  v_total     numeric;
  v_err_msg   text;
  v_err_name  text;
  v_short_key text;
BEGIN
  IF p_tenant_id IS NULL OR p_conversation_id IS NULL OR p_flow_id IS NULL THEN
    RAISE EXCEPTION 'invalid_args' USING ERRCODE = '22023';
  END IF;

  -- 1. serializa CONFIRMAR de la misma conversacion; luego idempotencia por (conversacion, flujo)
  PERFORM pg_advisory_xact_lock(hashtext('wa_bot_order:' || p_conversation_id::text));

  SELECT conv.wa_id, conv.customer_id INTO v_conv_wa, v_conv_cust
    FROM public.whatsapp_conversations conv
   WHERE conv.id = p_conversation_id AND conv.tenant_id = p_tenant_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'conversation_not_found' USING ERRCODE = '22023';
  END IF;

  SELECT ord.id, ord.order_number, ord.total_amount, ord.customer_id INTO v_prev_id, v_prev_num, v_prev_tot, v_prev_cus
    FROM public.whatsapp_bot_orders bord
    JOIN public.orders ord ON ord.id = bord.order_id
   WHERE bord.conversation_id = p_conversation_id AND bord.flow_id = p_flow_id;
  IF FOUND THEN
    RETURN jsonb_build_object('result', 'existing', 'order_id', v_prev_id, 'order_number', v_prev_num,
                              'total', v_prev_tot, 'customer_id', v_prev_cus);
  END IF;

  -- 2. direccion del pedido (opcional en E2 opcion 1): sin caracteres de control, 5..300
  v_addr := nullif(btrim(regexp_replace(coalesce(p_delivery_address, ''), '[[:cntrl:]]', '', 'g'), ' '), '');
  IF v_addr IS NOT NULL AND char_length(v_addr) NOT BETWEEN 5 AND 300 THEN
    -- E2 opcion 1 reenvia la direccion guardada del cliente: si es esa (aunque sea vieja y no cumpla 5..300)
    -- no se bloquea el pedido; se guarda NULL y el despacho cae a la direccion del cliente
    IF v_conv_cust IS NOT NULL AND EXISTS (
         SELECT 1 FROM public.customers cus
          WHERE cus.id = v_conv_cust AND cus.tenant_id = p_tenant_id AND cus.deleted_at IS NULL
            AND nullif(btrim(regexp_replace(coalesce(cus.address, ''), '[[:cntrl:]]', '', 'g'), ' '), '') = v_addr) THEN
      v_addr := NULL;
    ELSE
      RAISE EXCEPTION 'invalid_address' USING ERRCODE = 'SG003';
    END IF;
  END IF;

  -- 3. topes por tenant (mismas claves y consultas que store_create_guest_order)
  PERFORM pg_advisory_xact_lock(hashtext('store_guest_tenant:' || p_tenant_id::text));
  SELECT count(*) INTO v_cnt
    FROM public.orders ord
    JOIN public.customers cus ON cus.id = ord.customer_id
   WHERE ord.tenant_id = p_tenant_id AND ord.channel = 'whatsapp' AND cus.source = 'whatsapp'
     AND ord.created_at > now() - interval '60 minutes';
  IF v_cnt >= c_guest_hourly_cap THEN
    RAISE EXCEPTION 'guest_rate_limited' USING ERRCODE = 'SG005';
  END IF;
  SELECT count(*) INTO v_cnt
    FROM public.orders ord
    JOIN public.customers cus ON cus.id = ord.customer_id
   WHERE ord.tenant_id = p_tenant_id AND ord.channel = 'whatsapp' AND ord.origin = 'web' AND ord.status = 'Pending'
     AND cus.source = 'whatsapp';
  IF v_cnt >= c_guest_open_cap THEN
    RAISE EXCEPTION 'guest_rate_limited' USING ERRCODE = 'SG005';
  END IF;

  -- 4. cliente: el de la conversacion (E2)
  IF v_conv_cust IS NOT NULL THEN
    SELECT cus.id, coalesce(cus.status, 'activo') INTO v_cust_id, v_status
      FROM public.customers cus
     WHERE cus.id = v_conv_cust AND cus.tenant_id = p_tenant_id AND cus.deleted_at IS NULL;
  END IF;

  IF v_cust_id IS NULL THEN
    -- E1: invitado unico del telefono, o uno nuevo
    v_phone := public.normalize_sv_phone(v_conv_wa);
    IF v_phone IS NULL THEN
      RAISE EXCEPTION 'invalid_phone' USING ERRCODE = 'SG002';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtext('store_guest_phone:' || p_tenant_id::text || ':' || v_phone));

    -- cualquier cliente no borrado con ese telefono: 1 => se reutiliza (nunca un duplicado); 2+ => ambiguo:
    -- el bot no debio llegar aca (se queda callado), y nunca se crea OTRO cliente para ese telefono
    SELECT count(*) INTO v_cnt
      FROM public.customers cus
     WHERE cus.tenant_id = p_tenant_id AND cus.deleted_at IS NULL AND public.normalize_sv_phone(cus.phone) = v_phone;
    IF v_cnt >= 2 THEN
      RAISE EXCEPTION 'ambiguous_customer' USING ERRCODE = 'SW008';
    END IF;

    SELECT cus.id, coalesce(cus.status, 'activo') INTO v_cust_id, v_status
      FROM public.customers cus
     WHERE cus.tenant_id = p_tenant_id AND cus.deleted_at IS NULL AND public.normalize_sv_phone(cus.phone) = v_phone;

    IF v_cust_id IS NULL THEN
      v_name := btrim(regexp_replace(coalesce(p_name, ''), '[[:cntrl:]]', '', 'g'), ' ');
      IF char_length(v_name) < 2 OR char_length(v_name) > 120 THEN
        RAISE EXCEPTION 'invalid_name' USING ERRCODE = 'SG001';
      END IF;
      IF v_addr IS NULL THEN
        RAISE EXCEPTION 'invalid_address' USING ERRCODE = 'SG003';
      END IF;
      INSERT INTO public.customers (tenant_id, business_name, contact_name, phone, address, status, source)
      VALUES (p_tenant_id, v_name, v_name, v_phone, v_addr, 'activo', 'whatsapp')
      RETURNING id INTO v_cust_id;
      v_status := 'activo';
    END IF;
  END IF;

  IF v_status <> 'activo' THEN
    RAISE EXCEPTION 'store_unavailable' USING ERRCODE = 'SW008';   -- el staff lo bloqueo
  END IF;

  -- 5. tope de Pending por cliente: mismo lock que store_create_order (orden: conversacion -> tenant -> telefono -> cliente)
  PERFORM pg_advisory_xact_lock(hashtext('store_order:' || v_cust_id::text));
  SELECT count(*) INTO v_cnt
    FROM public.orders ord
   WHERE ord.customer_id = v_cust_id AND ord.origin = 'web' AND ord.status = 'Pending';
  IF v_cnt >= c_max_pending THEN
    RAISE EXCEPTION 'too_many_pending' USING ERRCODE = 'SG004';
  END IF;

  -- 6. items, FIFO, precio, numero e INSERT (Pending / web / whatsapp / sin vendedor): una sola fuente de verdad
  --    SW001 del interno trae el NOMBRE en DETAIL; el bot necesita la product_key: se re-lanza con
  --    DETAIL = primera clave del carrito cuya cantidad supera el stock entero disponible (FIFO, mismo criterio)
  BEGIN
    SELECT ins.order_id, ins.order_number, ins.total INTO v_order, v_number, v_total
      FROM public.store_place_order_internal(p_tenant_id, v_cust_id, p_items, NULL, 'whatsapp') ins;
  EXCEPTION WHEN SQLSTATE 'SW001' THEN
    GET STACKED DIAGNOSTICS v_err_msg = MESSAGE_TEXT, v_err_name = PG_EXCEPTION_DETAIL;
    SELECT lower(btrim(itm.elem ->> 'product_key')) INTO v_short_key
      FROM jsonb_array_elements(p_items) WITH ORDINALITY AS itm(elem, pos)
     WHERE (itm.elem ->> 'quantity')::numeric > coalesce((
             SELECT sum(floor(prd.available_quantity))
               FROM public.products prd
              WHERE prd.tenant_id = p_tenant_id AND prd.status = 'active' AND prd.price > 0
                AND prd.available_quantity >= 1
                AND md5(lower(prd.name) || '|' || coalesce(prd.caliber, '') || '|' || coalesce(prd.quality, ''))
                    = lower(btrim(itm.elem ->> 'product_key'))), 0)
     ORDER BY itm.pos
     LIMIT 1;
    RAISE EXCEPTION '%', v_err_msg USING ERRCODE = 'SW001', DETAIL = coalesce(v_short_key, ''), HINT = coalesce(v_err_name, '');
  END;

  -- 7. direccion de ESTE pedido (no toca customers.address); guard WA005: marca solo para este pedido
  IF v_addr IS NOT NULL THEN
    PERFORM set_config('teknergy.web_order_op', v_order::text, true);
    UPDATE public.orders ord SET delivery_address = v_addr WHERE ord.id = v_order;
    PERFORM set_config('teknergy.web_order_op', '', true);
  END IF;

  -- 8. vinculo de la conversacion (E1) e idempotencia
  UPDATE public.whatsapp_conversations conv
     SET customer_id = v_cust_id, updated_at = now()
   WHERE conv.id = p_conversation_id AND conv.customer_id IS NULL;

  INSERT INTO public.whatsapp_bot_orders (tenant_id, conversation_id, flow_id, order_id)
  VALUES (p_tenant_id, p_conversation_id, p_flow_id, v_order);

  RETURN jsonb_build_object('result', 'created', 'order_id', v_order, 'order_number', v_number,
                            'total', v_total, 'customer_id', v_cust_id);
END;
$$;

REVOKE ALL ON FUNCTION public.whatsapp_bot_place_order(uuid, uuid, uuid, jsonb, text, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.whatsapp_bot_place_order(uuid, uuid, uuid, jsonb, text, text) TO service_role;

-- E3 "Pedido: N": web Pending de canal whatsapp del cliente de ESTA conversacion (el vinculado o, si no hay, el
-- UNICO cliente no borrado con ese telefono; telefono ambiguo => ninguno). N = numero completo o su ultimo tramo numerico (sin ceros a la izquierda). Ajeno o
-- inexistente => {"found": false} exacto (sin filtrar nada). Si lo encuentra y la conversacion no tiene cliente,
-- la vincula a ese cliente.
CREATE FUNCTION public.whatsapp_bot_find_store_order(p_tenant_id uuid, p_conversation_id uuid, p_order_number text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_wa     text;
  v_link   uuid;
  v_num    text := upper(btrim(coalesce(p_order_number, '')));
  v_digits text;
  v_oid    uuid;
  v_onum   text;
  v_ocus   uuid;
BEGIN
  SELECT conv.wa_id, conv.customer_id INTO v_wa, v_link
    FROM public.whatsapp_conversations conv
   WHERE conv.id = p_conversation_id AND conv.tenant_id = p_tenant_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'conversation_not_found' USING ERRCODE = '22023';
  END IF;
  -- cliente de ESTA conversacion: el vinculado; si no hay, el UNICO cliente no borrado con ese telefono
  -- (0 o 2+ => ninguno => {"found": false}, igual que un pedido ajeno o inexistente)
  IF v_link IS NULL AND v_wa IS NOT NULL THEN
    SELECT CASE WHEN count(*) = 1 THEN (array_agg(cus.id))[1] END INTO v_link
      FROM public.customers cus
     WHERE cus.tenant_id = p_tenant_id AND cus.deleted_at IS NULL AND public.normalize_sv_phone(cus.phone) = v_wa;
  END IF;
  IF v_num = '' OR char_length(v_num) > 60 OR v_link IS NULL THEN
    RETURN jsonb_build_object('found', false);
  END IF;
  IF v_num ~ '^[0-9]+$' AND char_length(v_num) <= 12 THEN
    v_digits := nullif(ltrim(v_num, '0'), '');
  END IF;

  SELECT ord.id, ord.order_number, ord.customer_id INTO v_oid, v_onum, v_ocus
    FROM public.orders ord
    JOIN public.customers cus ON cus.id = ord.customer_id
   WHERE ord.tenant_id = p_tenant_id
     AND ord.channel = 'whatsapp' AND ord.origin = 'web' AND ord.status = 'Pending'
     AND cus.tenant_id = p_tenant_id AND cus.deleted_at IS NULL
     AND ord.customer_id = v_link
     AND (upper(ord.order_number) = v_num
          OR (v_digits IS NOT NULL AND ltrim(regexp_replace(ord.order_number, '^.*-', ''), '0') = v_digits))
   ORDER BY ord.created_at DESC, ord.id
   LIMIT 1;
  IF v_oid IS NULL THEN
    RETURN jsonb_build_object('found', false);
  END IF;

  UPDATE public.whatsapp_conversations conv
     SET customer_id = v_ocus, updated_at = now()
   WHERE conv.id = p_conversation_id AND conv.customer_id IS NULL;

  RETURN jsonb_build_object('found', true, 'order_id', v_oid, 'order_number', v_onum, 'customer_id', v_ocus);
END;
$$;

REVOKE ALL ON FUNCTION public.whatsapp_bot_find_store_order(uuid, uuid, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.whatsapp_bot_find_store_order(uuid, uuid, text) TO service_role;

-- >>> AUTOVERIFICACION

-- -----------------------------------------------------------------------------
-- AUTOVERIFICACION A: catalogo
-- -----------------------------------------------------------------------------
DO $verify_catalog_2b$
DECLARE
  c_units CONSTANT text[] := ARRAY['caja', 'bolsa', 'unidad', 'libra', 'saco', 'docena'];
  rec     record;
  v_rel   regclass;
  v_oid   oid;
  v_cnt   int;
  v_def   text;
  v_src   text;
  v_cfg   text;
  v_path  text;
  v_trgm  text;
  v_unit  text;
  v_role  text;
BEGIN
  -- ---------------------------------------------------------------- columnas nuevas
  FOR rec IN SELECT * FROM (VALUES
      ('orders',   'delivery_address',  'text', false),
      ('products', 'sale_unit',         'text', false),
      ('tenants',  'default_sale_unit', 'text', true)
    ) AS tcase(tbl, col, typ, req)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns icol
                    WHERE icol.table_schema = 'public' AND icol.table_name = rec.tbl AND icol.column_name = rec.col
                      AND icol.data_type = rec.typ AND (icol.is_nullable = 'NO') = rec.req) THEN
      RAISE EXCEPTION 'WA2B VERIFY FAIL: columna %.% (% / not null %) ausente o distinta', rec.tbl, rec.col, rec.typ, rec.req;
    END IF;
  END LOOP;
  IF (SELECT pg_get_expr(adef.adbin, adef.adrelid) FROM pg_attrdef adef
        JOIN pg_attribute att ON att.attrelid = adef.adrelid AND att.attnum = adef.adnum
       WHERE adef.adrelid = 'public.tenants'::regclass AND att.attname = 'default_sale_unit') IS DISTINCT FROM '''unidad''::text' THEN
    RAISE EXCEPTION 'WA2B VERIFY FAIL: tenants.default_sale_unit debe tener DEFAULT ''unidad''';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_attrdef adef JOIN pg_attribute att ON att.attrelid = adef.adrelid AND att.attnum = adef.adnum
              WHERE (adef.adrelid = 'public.orders'::regclass AND att.attname = 'delivery_address')
                 OR (adef.adrelid = 'public.products'::regclass AND att.attname = 'sale_unit')) THEN
    RAISE EXCEPTION 'WA2B VERIFY FAIL: orders.delivery_address / products.sale_unit no deben tener DEFAULT (NULL = heredado)';
  END IF;

  -- ---------------------------------------------------------------- CHECKs con nombre explicito
  FOR rec IN SELECT * FROM (VALUES
      ('orders',            'orders_delivery_address_chk',           '300'),
      ('products',          'products_sale_unit_chk',                'docena'),
      ('tenants',           'tenants_default_sale_unit_chk',         'docena'),
      ('whatsapp_consents', 'whatsapp_consents_minimal_utility_chk', 'utility')
    ) AS tcase(tbl, con, frag)
  LOOP
    SELECT pg_get_constraintdef(cns.oid) INTO v_def FROM pg_constraint cns
     WHERE cns.conrelid = ('public.' || rec.tbl)::regclass AND cns.conname = rec.con AND cns.contype = 'c';
    IF v_def IS NULL OR strpos(v_def, rec.frag) = 0 THEN
      RAISE EXCEPTION 'WA2B VERIFY FAIL: falta la CHECK % en % (o no menciona %): %', rec.con, rec.tbl, rec.frag, coalesce(v_def, 'NULL');
    END IF;
    IF rec.con IN ('products_sale_unit_chk', 'tenants_default_sale_unit_chk') THEN
      FOREACH v_unit IN ARRAY c_units LOOP
        IF strpos(v_def, '''' || v_unit || '''') = 0 THEN
          RAISE EXCEPTION 'WA2B VERIFY FAIL: % no incluye la unidad %: %', rec.con, v_unit, v_def;
        END IF;
      END LOOP;
      IF v_def ~* 'kilo' THEN
        RAISE EXCEPTION 'WA2B VERIFY FAIL: % no debe admitir unidades fuera de la lista: %', rec.con, v_def;
      END IF;
    END IF;
  END LOOP;
  SELECT pg_get_constraintdef(cns.oid) INTO v_def FROM pg_constraint cns
   WHERE cns.conrelid = 'public.orders'::regclass AND cns.conname = 'orders_delivery_address_chk';
  IF v_def !~* 'delivery_address IS NULL' OR v_def !~* 'char_length' OR v_def !~* 'btrim' THEN
    RAISE EXCEPTION 'WA2B VERIFY FAIL: orders_delivery_address_chk debe ser NULL o char_length(btrim(...)) 1..300: %', v_def;
  END IF;

  -- status de consents: buscado POR DEFINICION (la de 2a era auto-nombrada); exactamente una y con minimal
  SELECT count(*), string_agg(pg_get_constraintdef(cns.oid), ' | ') INTO v_cnt, v_def
    FROM pg_constraint cns
   WHERE cns.conrelid = 'public.whatsapp_consents'::regclass AND cns.contype = 'c'
     AND pg_get_constraintdef(cns.oid) ~ '\mstatus\M' AND pg_get_constraintdef(cns.oid) ~ 'opted_out';
  IF v_cnt <> 1 OR v_def !~ '''minimal''' OR v_def !~ '''opted_in''' THEN
    RAISE EXCEPTION 'WA2B VERIFY FAIL: whatsapp_consents debe tener exactamente 1 CHECK de status con opted_in / opted_out / minimal; hay %: %',
      v_cnt, coalesce(v_def, 'NULL');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint cns
                  WHERE cns.conrelid = 'public.whatsapp_consents'::regclass AND cns.conname = 'whatsapp_consents_status_chk'
                    AND cns.contype = 'c') THEN
    RAISE EXCEPTION 'WA2B VERIFY FAIL: la CHECK de status recreada debe llamarse whatsapp_consents_status_chk';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint cns WHERE cns.conrelid = 'public.whatsapp_consents'::regclass AND cns.contype = 'c'
                AND pg_get_constraintdef(cns.oid) ~* 'customer_id IS NOT NULL') THEN
    RAISE EXCEPTION 'WA2B VERIFY FAIL: whatsapp_consents no debe tener CHECKs sobre customer_id (el SET NULL de la FK los violaria)';
  END IF;
  SELECT pg_get_constraintdef(cns.oid) INTO v_def FROM pg_constraint cns
   WHERE cns.conrelid = 'public.whatsapp_consents'::regclass AND cns.conname = 'whatsapp_consents_minimal_utility_chk';
  IF v_def !~ '''minimal''' OR v_def !~ '''utility''' THEN
    RAISE EXCEPTION 'WA2B VERIFY FAIL: whatsapp_consents_minimal_utility_chk debe atar minimal a utility: %', coalesce(v_def, 'NULL');
  END IF;
  SELECT prc.prosrc INTO v_src FROM pg_proc prc WHERE prc.oid = 'public.fn_whatsapp_consents_guard()'::regprocedure;
  IF strpos(v_src, '''minimal''') = 0 OR strpos(v_src, '''opted_in''') = 0 OR strpos(v_src, 'customer_id IS NULL') = 0 THEN
    RAISE EXCEPTION 'WA2B VERIFY FAIL: fn_whatsapp_consents_guard debe exigir cliente para opted_in y minimal';
  END IF;

  -- ---------------------------------------------------------------- whatsapp_bot_orders (idempotencia)
  v_rel := to_regclass('public.whatsapp_bot_orders');
  IF v_rel IS NULL THEN
    RAISE EXCEPTION 'WA2B VERIFY FAIL: falta la tabla public.whatsapp_bot_orders';
  END IF;
  IF NOT (SELECT clmr.relrowsecurity FROM pg_class clmr WHERE clmr.oid = v_rel) THEN
    RAISE EXCEPTION 'WA2B VERIFY FAIL: whatsapp_bot_orders sin RLS';
  END IF;
  IF (SELECT pg_get_constraintdef(cns.oid) FROM pg_constraint cns WHERE cns.conrelid = v_rel AND cns.contype = 'p')
     IS DISTINCT FROM 'PRIMARY KEY (conversation_id, flow_id)' THEN
    RAISE EXCEPTION 'WA2B VERIFY FAIL: whatsapp_bot_orders debe tener PK (conversation_id, flow_id)';
  END IF;
  FOR rec IN SELECT * FROM (VALUES ('public.tenants'), ('public.whatsapp_conversations'), ('public.orders')) AS tcase(ref) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint cns WHERE cns.conrelid = v_rel AND cns.contype = 'f'
                      AND cns.confrelid = rec.ref::regclass AND cns.confdeltype = 'c') THEN
      RAISE EXCEPTION 'WA2B VERIFY FAIL: whatsapp_bot_orders sin FK ON DELETE CASCADE a %', rec.ref;
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_policies ppr WHERE ppr.schemaname = 'public' AND ppr.tablename = 'whatsapp_bot_orders') THEN
    RAISE EXCEPTION 'WA2B VERIFY FAIL: whatsapp_bot_orders no debe tener policies (solo la RPC DEFINER)';
  END IF;
  SELECT count(*) INTO v_cnt
    FROM pg_class clmr, LATERAL aclexplode(coalesce(clmr.relacl, acldefault('r', clmr.relowner))) acl
   WHERE clmr.oid = v_rel AND acl.grantee = 0;
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'WA2B VERIFY FAIL: whatsapp_bot_orders tiene privilegios para PUBLIC';
  END IF;
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles rlr WHERE rlr.rolname = v_role)
       AND (has_table_privilege(v_role, 'public.whatsapp_bot_orders', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
            OR has_any_column_privilege(v_role, 'public.whatsapp_bot_orders', 'SELECT,INSERT,UPDATE,REFERENCES')) THEN
      RAISE EXCEPTION 'WA2B VERIFY FAIL: % no debe tener privilegios sobre whatsapp_bot_orders', v_role;
    END IF;
  END LOOP;
  SELECT count(*) INTO v_cnt FROM public.whatsapp_bot_orders;
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'WA2B VERIFY FAIL: whatsapp_bot_orders debe nacer vacia';
  END IF;

  -- ---------------------------------------------------------------- pg_trgm (Regla 5)
  SELECT nsp.nspname INTO v_trgm
    FROM pg_extension exn JOIN pg_namespace nsp ON nsp.oid = exn.extnamespace
   WHERE exn.extname = 'pg_trgm';
  IF v_trgm IS NULL THEN
    RAISE EXCEPTION 'WA2B VERIFY FAIL: falta la extension pg_trgm (20260320182000)';
  END IF;

  -- ---------------------------------------------------------------- funciones: firma, DEFINER, volatilidad, search_path, EXECUTE
  FOR rec IN SELECT * FROM (VALUES
      ('public.whatsapp_utility_notice_allowed(text,text,jsonb)',                               false, 'service_role',  'i', false),
      ('public.whatsapp_norm_text(text)',                                                       false, 'service_role',  'i', false),
      ('public.whatsapp_bot_catalog(uuid)',                                                     false, 'service_role',  's', true),
      ('public.whatsapp_bot_search_products(uuid,text,integer)',                                false, 'service_role',  's', true),
      ('public.whatsapp_bot_alternatives(uuid,text,integer)',                                   false, 'service_role',  's', true),
      ('public.whatsapp_bot_context(uuid,uuid)',                                                false, 'service_role',  's', false),
      ('public.whatsapp_bot_save_flow(uuid,integer,jsonb)',                                     false, 'service_role',  'v', false),
      ('public.whatsapp_bot_get_state(uuid)',                                                   false, 'service_role',  's', false),
      ('public.whatsapp_bot_place_order(uuid,uuid,uuid,jsonb,text,text)',                       true,  'service_role',  'v', false),
      ('public.whatsapp_bot_find_store_order(uuid,uuid,text)',                                  false, 'service_role',  'v', false),
      ('public.get_tenant_sale_unit()',                                                         true,  'authenticated', 's', false),
      ('public.set_tenant_sale_unit(text)',                                                     true,  'authenticated', 'v', false),
      ('public.whatsapp_enqueue_outbound(uuid,text,text,text,text,jsonb,uuid,text,uuid,text)',  false, 'service_role',  'v', false),
      ('public.whatsapp_outbox_claim(integer,integer)',                                         false, 'service_role',  'v', false),
      ('public.set_customer_whatsapp_consent(uuid,text,text,text)',                             true,  'authenticated', 'v', false),
      ('public.fn_whatsapp_order_status()',                                                     true,  '',              'v', false),
      ('public.fn_whatsapp_consents_guard()',                                                   false, '',              'v', false)
    ) AS tcase(sig, definer, exec_role, vol, trgm)
  LOOP
    v_oid := to_regprocedure(rec.sig);
    IF v_oid IS NULL THEN
      RAISE EXCEPTION 'WA2B VERIFY FAIL: falta la funcion %', rec.sig;
    END IF;
    IF (SELECT prc.prosecdef FROM pg_proc prc WHERE prc.oid = v_oid) IS DISTINCT FROM rec.definer THEN
      RAISE EXCEPTION 'WA2B VERIFY FAIL: % debe ser SECURITY %', rec.sig, CASE WHEN rec.definer THEN 'DEFINER' ELSE 'INVOKER' END;
    END IF;
    IF (SELECT prc.provolatile FROM pg_proc prc WHERE prc.oid = v_oid)::text IS DISTINCT FROM rec.vol THEN
      RAISE EXCEPTION 'WA2B VERIFY FAIL: % debe tener volatilidad %', rec.sig, rec.vol;
    END IF;
    SELECT array_to_string(prc.proconfig, ';') INTO v_cfg FROM pg_proc prc WHERE prc.oid = v_oid;
    v_path := substring(coalesce(v_cfg, '') FROM 'search_path=([^;]*)');
    IF v_path IS NULL OR v_path !~ '^public, ' OR v_path !~ 'pg_temp$' THEN
      RAISE EXCEPTION 'WA2B VERIFY FAIL: % sin search_path fijo (public, ..., pg_temp): %', rec.sig, coalesce(v_cfg, 'NULL');
    END IF;
    IF rec.trgm AND NOT (v_trgm = ANY (string_to_array(replace(v_path, ' ', ''), ','))) THEN
      RAISE EXCEPTION 'WA2B VERIFY FAIL: el search_path de % (%) no incluye el esquema de pg_trgm (%)', rec.sig, v_path, v_trgm;
    END IF;
    SELECT count(*) INTO v_cnt
      FROM pg_proc prc, LATERAL aclexplode(coalesce(prc.proacl, acldefault('f', prc.proowner))) acl
     WHERE prc.oid = v_oid AND acl.grantee = 0;
    IF v_cnt <> 0 THEN
      RAISE EXCEPTION 'WA2B VERIFY FAIL: % ejecutable por PUBLIC', rec.sig;
    END IF;
    FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles rlr WHERE rlr.rolname = v_role)
         AND has_function_privilege(v_role, v_oid, 'EXECUTE') IS DISTINCT FROM (v_role = rec.exec_role) THEN
        RAISE EXCEPTION 'WA2B VERIFY FAIL: EXECUTE de % sobre % debe ser %', v_role, rec.sig, (v_role = rec.exec_role);
      END IF;
    END LOOP;
  END LOOP;

  -- una sola firma por nombre (sin sobrecargas ambiguas)
  FOREACH v_def IN ARRAY ARRAY['whatsapp_enqueue_outbound', 'whatsapp_outbox_claim', 'whatsapp_utility_notice_allowed',
                               'whatsapp_norm_text', 'whatsapp_bot_catalog', 'whatsapp_bot_search_products',
                               'whatsapp_bot_alternatives', 'whatsapp_bot_context', 'whatsapp_bot_save_flow',
                               'whatsapp_bot_get_state', 'whatsapp_bot_place_order', 'whatsapp_bot_find_store_order',
                               'get_tenant_sale_unit', 'set_tenant_sale_unit', 'set_customer_whatsapp_consent'] LOOP
    SELECT count(*) INTO v_cnt FROM pg_proc prc JOIN pg_namespace nsp ON nsp.oid = prc.pronamespace
     WHERE nsp.nspname = 'public' AND prc.proname = v_def;
    IF v_cnt <> 1 THEN
      RAISE EXCEPTION 'WA2B VERIFY FAIL: debe existir exactamente 1 firma de %; hay %', v_def, v_cnt;
    END IF;
  END LOOP;

  -- columnas devueltas por la busqueda / alternativas / catalogo (contrato con el TS)
  FOREACH v_def IN ARRAY ARRAY['public.whatsapp_bot_catalog(uuid)', 'public.whatsapp_bot_search_products(uuid,text,integer)',
                               'public.whatsapp_bot_alternatives(uuid,text,integer)'] LOOP
    IF pg_get_function_result(to_regprocedure(v_def))
       IS DISTINCT FROM 'TABLE(product_key text, name text, caliber text, quality text, sale_unit text, price numeric, available bigint)' THEN
      RAISE EXCEPTION 'WA2B VERIFY FAIL: % devuelve %', v_def, pg_get_function_result(to_regprocedure(v_def));
    END IF;
  END LOOP;
  IF pg_get_function_arguments('public.whatsapp_bot_search_products(uuid,text,integer)'::regprocedure) !~ 'p_limit integer DEFAULT 5$'
     OR pg_get_function_arguments('public.whatsapp_bot_alternatives(uuid,text,integer)'::regprocedure) !~ 'p_limit integer DEFAULT 4$' THEN
    RAISE EXCEPTION 'WA2B VERIFY FAIL: p_limit debe tener DEFAULT 5 (busqueda) y 4 (alternativas)';
  END IF;

  -- place_order: mismo duenio que la interna (sin grants), locks, idempotencia, marca WA005 fijada y limpiada
  IF (SELECT prc.proowner FROM pg_proc prc WHERE prc.oid = 'public.whatsapp_bot_place_order(uuid,uuid,uuid,jsonb,text,text)'::regprocedure)
     IS DISTINCT FROM (SELECT prc.proowner FROM pg_proc prc WHERE prc.oid = 'public.store_place_order_internal(uuid,uuid,jsonb,text,text)'::regprocedure) THEN
    RAISE EXCEPTION 'WA2B VERIFY FAIL: whatsapp_bot_place_order debe tener el mismo duenio que store_place_order_internal';
  END IF;
  SELECT prc.prosrc INTO v_src FROM pg_proc prc WHERE prc.oid = 'public.whatsapp_bot_place_order(uuid,uuid,uuid,jsonb,text,text)'::regprocedure;
  IF strpos(v_src, 'pg_advisory_xact_lock') = 0 OR strpos(v_src, 'public.whatsapp_bot_orders') = 0
     OR strpos(v_src, 'public.store_place_order_internal(') = 0 OR strpos(v_src, '''whatsapp''') = 0
     OR strpos(v_src, '''SG004''') = 0 OR strpos(v_src, '''SG005''') = 0
     OR (length(v_src) - length(replace(v_src, 'teknergy.web_order_op', ''))) / length('teknergy.web_order_op') < 2 THEN
    RAISE EXCEPTION 'WA2B VERIFY FAIL: whatsapp_bot_place_order sin lock / idempotencia / interna whatsapp / topes / marca WA005 fijada y limpiada';
  END IF;
  SELECT prc.prosrc INTO v_src FROM pg_proc prc WHERE prc.oid = 'public.set_tenant_sale_unit(text)'::regprocedure;
  IF strpos(v_src, 'public.assert_internal_user()') = 0
     OR strpos(v_src, 'coalesce(''admin'' = ANY (public.get_auth_roles()), false)') = 0 OR strpos(v_src, '''22023''') = 0 THEN
    RAISE EXCEPTION 'WA2B VERIFY FAIL: set_tenant_sale_unit sin assert_internal_user + chequeo de admin + 22023';
  END IF;
  SELECT prc.prosrc INTO v_src FROM pg_proc prc WHERE prc.oid = 'public.get_tenant_sale_unit()'::regprocedure;
  IF strpos(v_src, 'public.assert_internal_user()') = 0 THEN
    RAISE EXCEPTION 'WA2B VERIFY FAIL: get_tenant_sale_unit sin assert_internal_user';
  END IF;
  SELECT prc.prosrc INTO v_src FROM pg_proc prc WHERE prc.oid = 'public.whatsapp_bot_save_flow(uuid,integer,jsonb)'::regprocedure;
  IF strpos(v_src, '16000') = 0 OR strpos(v_src, 'bot_rev') = 0 THEN
    RAISE EXCEPTION 'WA2B VERIFY FAIL: whatsapp_bot_save_flow sin tope de 16000 o sin CAS sobre bot_rev';
  END IF;

  -- matriz: una sola fuente, usada al encolar y al reclamar; el trigger agrega order_status al payload
  FOREACH v_def IN ARRAY ARRAY['public.whatsapp_enqueue_outbound(uuid,text,text,text,text,jsonb,uuid,text,uuid,text)',
                               'public.whatsapp_outbox_claim(integer,integer)'] LOOP
    SELECT prc.prosrc INTO v_src FROM pg_proc prc WHERE prc.oid = to_regprocedure(v_def);
    IF strpos(v_src, 'public.whatsapp_utility_notice_allowed(') = 0 OR v_src ~ 'DISTINCT FROM ''opted_out''' THEN
      RAISE EXCEPTION 'WA2B VERIFY FAIL: % debe decidir utility con whatsapp_utility_notice_allowed (no con opted_out a mano)', v_def;
    END IF;
  END LOOP;
  SELECT prc.prosrc INTO v_src FROM pg_proc prc WHERE prc.oid = 'public.fn_whatsapp_order_status()'::regprocedure;
  IF strpos(v_src, '''order_status'', NEW.status') = 0 OR v_src !~ 'EXCEPTION WHEN OTHERS THEN\s+RAISE WARNING'
     OR strpos(v_src, 'whatsapp_enqueue_outbound') = 0 OR v_src ~* 'rejection_reason' THEN
    RAISE EXCEPTION 'WA2B VERIFY FAIL: fn_whatsapp_order_status debe agregar payload.order_status = NEW.status y conservar el WHEN OTHERS';
  END IF;
  IF (SELECT array_to_string(prc.proconfig, ';') FROM pg_proc prc WHERE prc.oid = 'public.fn_whatsapp_order_status()'::regprocedure)
     !~ 'lock_timeout=2s' THEN
    RAISE EXCEPTION 'WA2B VERIFY FAIL: fn_whatsapp_order_status debe conservar lock_timeout = 2s';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger trgr WHERE trgr.tgrelid = 'public.orders'::regclass AND trgr.tgname = 'trg_whatsapp_order_status'
                    AND NOT trgr.tgisinternal AND trgr.tgenabled = 'O') THEN
    RAISE EXCEPTION 'WA2B VERIFY FAIL: trg_whatsapp_order_status debe seguir instalado y habilitado';
  END IF;
  SELECT prc.prosrc INTO v_src FROM pg_proc prc WHERE prc.oid = 'public.set_customer_whatsapp_consent(uuid,text,text,text)'::regprocedure;
  IF strpos(v_src, '''minimal''') = 0 OR strpos(v_src, 'public.assert_internal_user()') = 0
     OR strpos(v_src, 'has_permission(''clientes'', ''edit'')') = 0 OR strpos(v_src, 'auth.uid()') = 0 THEN
    RAISE EXCEPTION 'WA2B VERIFY FAIL: set_customer_whatsapp_consent debe aceptar minimal y conservar sus chequeos';
  END IF;

  -- contrato con el sender: la ultima columna del claim es consent_level text (2a termina en consent_ok)
  IF pg_get_function_result('public.whatsapp_outbox_claim(integer,integer)'::regprocedure)
     !~ 'consent_ok boolean, consent_level text\)$' THEN
    RAISE EXCEPTION 'WA2B VERIFY FAIL: whatsapp_outbox_claim debe devolver consent_level text al final (es "%")',
      pg_get_function_result('public.whatsapp_outbox_claim(integer,integer)'::regprocedure);
  END IF;
  -- contrato con el bot: SW001 con la product_key en DETAIL; telefono ambiguo => ambiguous / nunca otro cliente
  SELECT prc.prosrc INTO v_src FROM pg_proc prc WHERE prc.oid = 'public.whatsapp_bot_place_order(uuid,uuid,uuid,jsonb,text,text)'::regprocedure;
  IF strpos(v_src, 'SQLSTATE ''SW001''') = 0 OR strpos(v_src, 'DETAIL = coalesce(v_short_key') = 0 OR strpos(v_src, 'ambiguous_customer') = 0 THEN
    RAISE EXCEPTION 'WA2B VERIFY FAIL: whatsapp_bot_place_order debe re-lanzar SW001 con DETAIL = product_key y rechazar telefonos ambiguos';
  END IF;
  -- W4: mismo lock por cliente que store_create_order ('store_order:' || cliente) ANTES de contar los 3 Pending
  IF strpos(v_src, 'pg_advisory_xact_lock(hashtext(''store_order:'' || v_cust_id::text))') = 0
     OR strpos(v_src, 'pg_advisory_xact_lock(hashtext(''store_order:''') > strpos(v_src, 'too_many_pending') THEN
    RAISE EXCEPTION 'WA2B VERIFY FAIL: whatsapp_bot_place_order debe tomar el lock store_order:<cliente> antes del tope SG004';
  END IF;
  -- S1: el claim deriva payload.order_status de la dedupe de 2a ('order_status:<id>:<estado>')
  SELECT prc.prosrc INTO v_src FROM pg_proc prc WHERE prc.oid = 'public.whatsapp_outbox_claim(integer,integer)'::regprocedure;
  IF strpos(v_src, '^order_status:[^:]+:') = 0 THEN
    RAISE EXCEPTION 'WA2B VERIFY FAIL: whatsapp_outbox_claim debe derivar order_status de la dedupe_key en filas viejas';
  END IF;
  SELECT prc.prosrc INTO v_src FROM pg_proc prc WHERE prc.oid = 'public.whatsapp_bot_context(uuid,uuid)'::regprocedure;
  IF strpos(v_src, '''ambiguous''') = 0 THEN
    RAISE EXCEPTION 'WA2B VERIFY FAIL: whatsapp_bot_context debe informar ambiguous';
  END IF;
END
$verify_catalog_2b$;

-- -----------------------------------------------------------------------------
-- AUTOVERIFICACION B: comportamiento (JWT simulados + SET LOCAL ROLE; todo se deshace con ZZ001)
--   Bloques: service_role (v_svc), RLS anon / authenticated (v_rls), usuarios reales en auth.users (v_users:
--   se omite SOLO si falta privilegio para crearlos). Normalizacion, matriz pura y CHECKs corren siempre.
-- -----------------------------------------------------------------------------
DO $verify_behavior_2b$
DECLARE
  c_anon   CONSTANT text := '{"role": "anon"}';
  c_svc    CONSTANT text := '{"role": "service_role"}';
  c_enq    CONSTANT text := 'SELECT public.whatsapp_enqueue_outbound(%L::uuid, %L, %L, %L, %L, %L::jsonb, %L::uuid, %L, %L::uuid, %L)::text';
  c_clm    CONSTANT text := 'SELECT coalesce(jsonb_agg(to_jsonb(clmr) ORDER BY clmr.id), ''[]''::jsonb)::text FROM public.whatsapp_outbox_claim(%L::int, %L::int) clmr';
  c_rec    CONSTANT text := 'SELECT public.whatsapp_record_consent(%L::uuid, %L::uuid, %L, %L, %L, %L)::text';
  c_cur    CONSTANT text := 'SELECT coalesce(public.whatsapp_consent_current(%L::uuid, %L::uuid, %L, %L), ''none'')';
  c_srch   CONSTANT text := 'SELECT coalesce(jsonb_agg(to_jsonb(srr) ORDER BY srr.ordinality), ''[]''::jsonb)::text FROM public.whatsapp_bot_search_products(%L::uuid, %L, %L::int) WITH ORDINALITY srr';
  c_alt    CONSTANT text := 'SELECT coalesce(jsonb_agg(to_jsonb(srr) ORDER BY srr.ordinality), ''[]''::jsonb)::text FROM public.whatsapp_bot_alternatives(%L::uuid, %L, %L::int) WITH ORDINALITY srr';
  c_ctx    CONSTANT text := 'SELECT public.whatsapp_bot_context(%L::uuid, %L::uuid)::text';
  c_save   CONSTANT text := 'SELECT public.whatsapp_bot_save_flow(%L::uuid, %L::int, %L::jsonb)::text';
  c_get    CONSTANT text := 'SELECT public.whatsapp_bot_get_state(%L::uuid)::text';
  c_ord    CONSTANT text := 'SELECT public.whatsapp_bot_place_order(%L::uuid, %L::uuid, %L::uuid, %L::jsonb, %L, %L)::text';
  c_find   CONSTANT text := 'SELECT public.whatsapp_bot_find_store_order(%L::uuid, %L::uuid, %L)::text';
  c_gsu    CONSTANT text := 'SELECT public.get_tenant_sale_unit()';
  c_ssu    CONSTANT text := 'SELECT public.set_tenant_sale_unit(%L)';
  c_scc    CONSTANT text := 'SELECT public.set_customer_whatsapp_consent(%L::uuid, %L, %L, %L)::text';
  c_status CONSTANT text[] := ARRAY['Approved', 'In Preparation', 'Delivered', 'Cancelled'];
  c_wae    CONSTANT text := '50378880001';   -- Ana (cliente conocido, E2)
  c_wad    CONSTANT text := '50378880002';   -- telefono compartido por cu_d1 y cu_d2 (ambiguo)
  c_wan    CONSTANT text := '50378880009';   -- numero nuevo (E1)
  c_wan2   CONSTANT text := '50378880010';   -- numero nuevo para validaciones
  c_wag    CONSTANT text := '50378880004';   -- invitado de la tienda
  c_wag4   CONSTANT text := '50378880005';   -- cliente con 3 Pending
  c_wami   CONSTANT text := '50378880011';   -- utility opted_in
  c_wamm   CONSTANT text := '50378880012';   -- utility opted_in y luego minimal
  c_wamo   CONSTANT text := '50378880013';   -- utility opted_out
  c_wamn   CONSTANT text := '50378880014';   -- sin fila de utility
  c_wamd   CONSTANT text := '50378880015';   -- opted_in al encolar, minimal al reclamar
  v_stamp  text := 'zzwa2b-' || substr(gen_random_uuid()::text, 1, 8);
  v_fail   text := '';
  v_svc    boolean := false;
  v_rls    boolean := false;
  v_users  boolean := false;
  v_ta     uuid := gen_random_uuid();
  v_tb     uuid := gen_random_uuid();
  v_aa     uuid;
  v_ab     uuid;
  v_pn     text := '7' || lpad(floor(random() * 1e12)::bigint::text, 12, '0');
  u_adm    uuid := gen_random_uuid();
  u_ven    uuid := gen_random_uuid();
  j_adm    text;
  j_ven    text;
  j_cus    text;
  cu_e     uuid; cu_d1 uuid; cu_d2 uuid; cu_f uuid; cu_gst uuid; cu_g4 uuid;
  cu_mi    uuid; cu_mm uuid; cu_mo uuid; cu_mn uuid; cu_md uuid; cu_new uuid; cu_sa uuid;
  cv_e     uuid; cv_d uuid; cv_n uuid; cv_n2 uuid; cv_gst uuid; cv_g4 uuid; cv_mm uuid; cv_b uuid; cv_sa uuid;
  od_e     uuid; od_f uuid; od_gst uuid; od_e2 uuid; od_tm uuid; od_tn uuid; od_ti uuid; od_new uuid; od_p4 uuid; od_p5 uuid;
  k_a1     text; k_a2 text; k_a3 text; k_b1 text; k_b2 text; k_c1 text; k_c2 text; k_d1 text; k_e1 text; k_f1 text; k_lim text;
  fl_1     uuid := gen_random_uuid();
  fl_2     uuid := gen_random_uuid();
  fl_3     uuid := gen_random_uuid();
  fl_4     uuid := gen_random_uuid();
  fl_5     uuid := gen_random_uuid();
  fl_6     uuid := gen_random_uuid();
  fl_7     uuid := gen_random_uuid();
  fl_8     uuid := gen_random_uuid();
  v_res    text;
  v_res2   text;
  v_res3   text;
  v_txt    text;
  v_got    text;
  v_big    text;
  v_lvl    text;
  v_j      jsonb;
  v_elem   jsonb;
  v_cnt    bigint;
  v_li     int;
  v_si     int;
  v_cust   uuid;
  v_wa     text;
  v_qid    uuid;
  v_ok     boolean;
BEGIN
  BEGIN  -- sub-bloque revertible (centinela ZZ001)
    -- ---------------------------------------------------------------- helpers temporales (mismos que 2a)
    CREATE TEMP TABLE zz_fail2b (msg text) ON COMMIT DROP;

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

    -- como zz_try pero devuelve sqlstate|detail (para el contrato SW001 => DETAIL = product_key)
    CREATE FUNCTION pg_temp.zz_det(p_claims text, p_role text, p_stmt text) RETURNS text LANGUAGE plpgsql AS $zz$
    DECLARE v_state text; v_det text;
    BEGIN
      PERFORM set_config('request.jwt.claims', p_claims, true);
      EXECUTE format('SET LOCAL ROLE %I', p_role);
      BEGIN
        EXECUTE p_stmt;
        v_state := 'OK';
      EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_det = PG_EXCEPTION_DETAIL;
        v_state := v_state || '|' || coalesce(v_det, '');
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
      IF p_ok IS NOT TRUE THEN INSERT INTO zz_fail2b VALUES (p_label); END IF;
    END $zz$;

    CREATE FUNCTION pg_temp.zz_ex(p_label text, p_got text, p_state text) RETURNS void LANGUAGE plpgsql AS $zz$
    BEGIN
      IF split_part(p_got, '|', 1) IS DISTINCT FROM p_state THEN
        INSERT INTO zz_fail2b VALUES (format('%s: resultado "%s" (esperado %s)', p_label, left(p_got, 300), p_state));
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

    CREATE FUNCTION pg_temp.zz_el(p_res text, p_key text, p_val text) RETURNS jsonb LANGUAGE sql AS $zz$
      SELECT CASE WHEN jsonb_typeof(pg_temp.zz_json(p_res)) = 'array' THEN
               (SELECT elem FROM jsonb_array_elements(pg_temp.zz_json(p_res)) elem WHERE elem ->> p_key = p_val LIMIT 1)
             END
    $zz$;

    BEGIN
      SET LOCAL ROLE service_role;
      RESET ROLE;
      v_svc := true;
    EXCEPTION WHEN OTHERS THEN
      v_svc := false;
      RAISE NOTICE 'WA2B VERIFY: no se puede asumir service_role (%): se omite el bloque service_role', SQLERRM;
    END;
    BEGIN
      SET LOCAL ROLE anon;
      RESET ROLE;
      SET LOCAL ROLE authenticated;
      RESET ROLE;
      v_rls := true;
    EXCEPTION WHEN OTHERS THEN
      v_rls := false;
      RAISE NOTICE 'WA2B VERIFY: no se puede asumir anon / authenticated (%): se omite el bloque RLS', SQLERRM;
    END;

    -- ---------------------------------------------------------------- fixtures (como duenio; un fallo aqui hace fallar el deploy)
    UPDATE public.tenants SET store_enabled = false WHERE store_enabled;   -- handle_new_user no crea customers
    INSERT INTO public.tenants (id, name) VALUES (v_ta, v_stamp || ' A'), (v_tb, v_stamp || ' B');
    UPDATE public.tenants SET default_sale_unit = 'bolsa' WHERE id = v_ta;
    INSERT INTO public.whatsapp_accounts (tenant_id, phone_number_id, enabled) VALUES (v_ta, v_pn, true) RETURNING id INTO v_aa;
    INSERT INTO public.whatsapp_accounts (tenant_id, phone_number_id) VALUES (v_tb, v_pn || '1') RETURNING id INTO v_ab;

    -- usuarios internos reales: los pedidos no Pending exigen seller_id (orders_seller_required_chk) y las RPCs de
    -- staff exigen perfil activo. SOLO la falta de privilegio sobre auth.users se tolera (marca 'skipped').
    BEGIN
      INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, email_confirmed_at)
      SELECT usr.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v_stamp || '-' || usr.tag || '@test.invalid',
             '', '{}'::jsonb, '{}'::jsonb, now(), now(), now()
        FROM (VALUES (u_adm, 'adm'), (u_ven, 'ven')) AS usr(id, tag);
      v_users := true;
    EXCEPTION WHEN insufficient_privilege THEN
      RAISE NOTICE 'WA2B VERIFY: sin privilegio para crear usuarios de prueba en auth.users (%): se omiten los bloques T y U', SQLERRM;
    END;
    IF v_users THEN
      INSERT INTO public.user_profiles (id, tenant_id, role, full_name, email, is_active)
      VALUES (u_adm, v_ta, ARRAY['admin'],    'ZZ2B Admin', v_stamp || '-adm@test.invalid', true),
             (u_ven, v_ta, ARRAY['vendedor'], 'ZZ2B Vend',  v_stamp || '-ven@test.invalid', true);
      INSERT INTO public.permission_matrix (tenant_id, role_name, resource, can_view, can_create, can_edit, can_delete, can_export, can_approve, view_scope, edit_scope, delete_scope)
      VALUES (v_ta, 'admin', 'clientes', true, true, true, true, true, true, 'all', 'all', 'all')
      ON CONFLICT (tenant_id, role_name, resource) DO UPDATE SET
        can_view = EXCLUDED.can_view, can_create = EXCLUDED.can_create, can_edit = EXCLUDED.can_edit,
        can_delete = EXCLUDED.can_delete, can_export = EXCLUDED.can_export, can_approve = EXCLUDED.can_approve,
        view_scope = EXCLUDED.view_scope, edit_scope = EXCLUDED.edit_scope, delete_scope = EXCLUDED.delete_scope;
    END IF;

    -- catalogo del tenant A (default 'bolsa'); B tiene un lote con la MISMA clave (no debe filtrarse)
    INSERT INTO public.products (tenant_id, name, brand, caliber, quality, shipment_number, available_quantity, price, status, entry_date, created_at, sale_unit)
    VALUES
      (v_ta, 'Aguacate Hass',      'ZZ', 'A1', 'Primera', 'ZZ2B-01',  5.00, 10.00, 'active',   DATE '2026-01-01', now() - interval '9 days', NULL),
      (v_ta, 'Aguacate Hass',      'ZZ', 'A1', 'Primera', 'ZZ2B-02',  3.00, 12.00, 'active',   DATE '2026-02-01', now() - interval '8 days', 'saco'),
      (v_ta, 'Aguacate Hass',      'ZZ', 'A2', 'Primera', 'ZZ2B-03',  4.00, 11.00, 'active',   DATE '2026-01-05', now() - interval '8 days', 'caja'),
      (v_ta, 'Aguacate Hass',      'ZZ', 'A3', 'Primera', 'ZZ2B-04',  2.00,  9.00, 'active',   DATE '2026-01-06', now() - interval '8 days', NULL),
      (v_ta, 'Aguacate Criollo',   'ZZ', 'B1', 'Segunda', 'ZZ2B-05',  6.00,  5.00, 'active',   DATE '2026-01-07', now() - interval '8 days', NULL),
      (v_ta, 'Aguacate Criollo',   'ZZ', 'B2', 'Segunda', 'ZZ2B-06',  7.00,  6.00, 'active',   DATE '2026-01-08', now() - interval '8 days', NULL),
      (v_ta, 'Aguacate Pinkerton', 'ZZ', 'C1', 'Primera', 'ZZ2B-07',  9.00,  7.00, 'active',   DATE '2026-01-08', now() - interval '8 days', NULL),
      (v_ta, 'Aguacate Pinkerton', 'ZZ', 'C2', 'Primera', 'ZZ2B-08',  0.00, 99.00, 'active',   DATE '2025-12-01', now() - interval '9 days', NULL),
      (v_ta, 'Aguacate Pinkerton', 'ZZ', 'C2', 'Primera', 'ZZ2B-09',  3.00,  8.00, 'active',   DATE '2026-01-09', now() - interval '8 days', NULL),
      (v_ta, 'Aguacate Choquette', 'ZZ', 'D1', 'Primera', 'ZZ2B-10',  0.50,  7.00, 'active',   DATE '2026-01-09', now() - interval '8 days', NULL),
      (v_ta, 'Aguacate Booth',     'ZZ', 'E1', 'Primera', 'ZZ2B-11', 10.00,  7.00, 'inactive', DATE '2026-01-09', now() - interval '8 days', NULL),
      (v_ta, 'Aguacate Gratis',    'ZZ', 'F1', 'Primera', 'ZZ2B-12', 10.00,  0.00, 'active',   DATE '2026-01-09', now() - interval '8 days', NULL),
      (v_ta, 'Limón Pérsico',      'ZZ', 'L1', 'Única',   'ZZ2B-13', 20.00,  2.00, 'active',   DATE '2026-01-09', now() - interval '8 days', NULL),
      (v_tb, 'Aguacate Hass',      'ZZ', 'A1', 'Primera', 'ZZ2B-14', 50.00, 10.00, 'active',   DATE '2026-01-01', now() - interval '9 days', NULL);
    SELECT max(md5(lower(prd.name) || '|' || coalesce(prd.caliber, '') || '|' || coalesce(prd.quality, ''))) FILTER (WHERE prd.shipment_number = 'ZZ2B-01'),
           max(md5(lower(prd.name) || '|' || coalesce(prd.caliber, '') || '|' || coalesce(prd.quality, ''))) FILTER (WHERE prd.shipment_number = 'ZZ2B-03'),
           max(md5(lower(prd.name) || '|' || coalesce(prd.caliber, '') || '|' || coalesce(prd.quality, ''))) FILTER (WHERE prd.shipment_number = 'ZZ2B-04'),
           max(md5(lower(prd.name) || '|' || coalesce(prd.caliber, '') || '|' || coalesce(prd.quality, ''))) FILTER (WHERE prd.shipment_number = 'ZZ2B-05'),
           max(md5(lower(prd.name) || '|' || coalesce(prd.caliber, '') || '|' || coalesce(prd.quality, ''))) FILTER (WHERE prd.shipment_number = 'ZZ2B-06'),
           max(md5(lower(prd.name) || '|' || coalesce(prd.caliber, '') || '|' || coalesce(prd.quality, ''))) FILTER (WHERE prd.shipment_number = 'ZZ2B-07'),
           max(md5(lower(prd.name) || '|' || coalesce(prd.caliber, '') || '|' || coalesce(prd.quality, ''))) FILTER (WHERE prd.shipment_number = 'ZZ2B-09'),
           max(md5(lower(prd.name) || '|' || coalesce(prd.caliber, '') || '|' || coalesce(prd.quality, ''))) FILTER (WHERE prd.shipment_number = 'ZZ2B-10'),
           max(md5(lower(prd.name) || '|' || coalesce(prd.caliber, '') || '|' || coalesce(prd.quality, ''))) FILTER (WHERE prd.shipment_number = 'ZZ2B-11'),
           max(md5(lower(prd.name) || '|' || coalesce(prd.caliber, '') || '|' || coalesce(prd.quality, ''))) FILTER (WHERE prd.shipment_number = 'ZZ2B-12'),
           max(md5(lower(prd.name) || '|' || coalesce(prd.caliber, '') || '|' || coalesce(prd.quality, ''))) FILTER (WHERE prd.shipment_number = 'ZZ2B-13')
      INTO k_a1, k_a2, k_a3, k_b1, k_b2, k_c1, k_c2, k_d1, k_e1, k_f1, k_lim
      FROM public.products prd
     WHERE prd.tenant_id = v_ta AND prd.shipment_number LIKE 'ZZ2B-%';

    -- clientes
    INSERT INTO public.customers (tenant_id, business_name, contact_name, status, phone, address)
    VALUES (v_ta, 'ZZ2B Ana SA', 'Ana', 'activo', '7888-0001', 'Col. Escalón A') RETURNING id INTO cu_e;
    INSERT INTO public.customers (tenant_id, business_name, status, phone) VALUES (v_ta, 'ZZ2B D1', 'activo', '7888 0002')      RETURNING id INTO cu_d1;
    INSERT INTO public.customers (tenant_id, business_name, status, phone) VALUES (v_ta, 'ZZ2B D2', 'activo', '+503 7888-0002') RETURNING id INTO cu_d2;
    INSERT INTO public.customers (tenant_id, business_name, status, phone, address) VALUES (v_ta, 'ZZ2B F', 'activo', '7888-0003', 'Dir F') RETURNING id INTO cu_f;
    INSERT INTO public.customers (tenant_id, business_name, contact_name, status, phone, address, source)
    VALUES (v_ta, 'ZZ2B Invitado', 'Invitado', 'activo', '78880004', 'Dir invitado', 'whatsapp') RETURNING id INTO cu_gst;
    INSERT INTO public.customers (tenant_id, business_name, status, phone) VALUES (v_ta, 'ZZ2B G4', 'activo', '7888-0005') RETURNING id INTO cu_g4;
    INSERT INTO public.customers (tenant_id, business_name, status, phone) VALUES (v_ta, 'ZZ2B Mi', 'activo', '7888-0011') RETURNING id INTO cu_mi;
    INSERT INTO public.customers (tenant_id, business_name, status, phone) VALUES (v_ta, 'ZZ2B Mm', 'activo', '7888-0012') RETURNING id INTO cu_mm;
    INSERT INTO public.customers (tenant_id, business_name, status, phone) VALUES (v_ta, 'ZZ2B Mo', 'activo', '7888-0013') RETURNING id INTO cu_mo;
    INSERT INTO public.customers (tenant_id, business_name, status, phone) VALUES (v_ta, 'ZZ2B Mn', 'activo', '7888-0014') RETURNING id INTO cu_mn;
    INSERT INTO public.customers (tenant_id, business_name, status, phone) VALUES (v_ta, 'ZZ2B Md', 'activo', '7888-0015') RETURNING id INTO cu_md;

    -- conversaciones
    INSERT INTO public.whatsapp_conversations (tenant_id, account_id, wa_id, customer_id) VALUES (v_ta, v_aa, c_wae,  cu_e)  RETURNING id INTO cv_e;
    INSERT INTO public.whatsapp_conversations (tenant_id, account_id, wa_id)              VALUES (v_ta, v_aa, c_wad)          RETURNING id INTO cv_d;
    INSERT INTO public.whatsapp_conversations (tenant_id, account_id, wa_id)              VALUES (v_ta, v_aa, c_wan)          RETURNING id INTO cv_n;
    INSERT INTO public.whatsapp_conversations (tenant_id, account_id, wa_id)              VALUES (v_ta, v_aa, c_wan2)         RETURNING id INTO cv_n2;
    INSERT INTO public.whatsapp_conversations (tenant_id, account_id, wa_id)              VALUES (v_ta, v_aa, c_wag)          RETURNING id INTO cv_gst;
    INSERT INTO public.whatsapp_conversations (tenant_id, account_id, wa_id, customer_id) VALUES (v_ta, v_aa, c_wag4, cu_g4) RETURNING id INTO cv_g4;
    INSERT INTO public.whatsapp_conversations (tenant_id, account_id, wa_id, customer_id) VALUES (v_ta, v_aa, c_wamm, cu_mm) RETURNING id INTO cv_mm;
    -- W3: cliente con direccion guardada fuera de 5..300 (dato viejo) y conversacion vinculada
    INSERT INTO public.customers (tenant_id, business_name, status, phone, address)
    VALUES (v_ta, 'ZZ2B Sa', 'activo', '7888-0016', ' C 1 ') RETURNING id INTO cu_sa;
    INSERT INTO public.whatsapp_conversations (tenant_id, account_id, wa_id, customer_id) VALUES (v_ta, v_aa, '50378880016', cu_sa) RETURNING id INTO cv_sa;
    INSERT INTO public.whatsapp_conversations (tenant_id, account_id, wa_id)              VALUES (v_tb, v_ab, c_wae)          RETURNING id INTO cv_b;
    UPDATE public.whatsapp_conversations SET state = jsonb_build_object('consent_prompt_at', now()) WHERE id = cv_d;

    -- pedidos web Pending (como duenio; sin vendedor: orders_seller_required_chk lo admite solo para web Pending)
    INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, origin, channel, subtotal, total_amount)
    VALUES (v_ta, v_stamp || '-0071', cu_e,   NULL, 'Pending', 'web', 'whatsapp', 10.00, 10.00) RETURNING id INTO od_e;
    INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, origin, channel, subtotal, total_amount)
    VALUES (v_ta, v_stamp || '-0072', cu_f,   NULL, 'Pending', 'web', 'whatsapp', 10.00, 10.00) RETURNING id INTO od_f;
    INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, origin, channel, subtotal, total_amount)
    VALUES (v_ta, v_stamp || '-0073', cu_gst, NULL, 'Pending', 'web', 'whatsapp', 10.00, 10.00) RETURNING id INTO od_gst;
    INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, origin, channel, subtotal, total_amount)
    SELECT v_ta, v_stamp || '-008' || gs, cu_g4, NULL, 'Pending', 'web', 'whatsapp', 10.00, 10.00 FROM generate_series(1, 3) gs;

    -- consentimientos base (como duenio). cu_mm: opted_in (t1) y minimal (t2 > t1) => vigente minimal
    INSERT INTO public.whatsapp_consents (tenant_id, customer_id, category, status, source, evidence_wamid, created_at)
    VALUES (v_ta, cu_mi, 'utility', 'opted_in',  'chat', 'wamid.' || v_stamp || '.mi',  now() - interval '2 days'),
           (v_ta, cu_mm, 'utility', 'opted_in',  'chat', 'wamid.' || v_stamp || '.mm1', now() - interval '2 days'),
           (v_ta, cu_mm, 'utility', 'minimal',   'chat', 'wamid.' || v_stamp || '.mm2', now() - interval '1 day'),
           (v_ta, cu_mo, 'utility', 'opted_out', 'chat', 'wamid.' || v_stamp || '.mo',  now() - interval '1 day'),
           (v_ta, cu_md, 'utility', 'opted_in',  'chat', 'wamid.' || v_stamp || '.md',  now() - interval '2 days');

    -- ================================================================ N. funciones puras (como duenio)
    v_txt := public.whatsapp_norm_text('Limónes  ÁCIDOS!');
    PERFORM pg_temp.zz_chk('N1 norm: acentos, mayusculas, puntuacion y plural => "limone acido": ' || coalesce(v_txt, 'NULL'),
      v_txt = 'limone acido');
    v_txt := public.whatsapp_norm_text('  Ñame   DULCES ');
    PERFORM pg_temp.zz_chk('N2 norm: enie y espacios => "name dulce": ' || coalesce(v_txt, 'NULL'), v_txt = 'name dulce');
    v_txt := public.whatsapp_norm_text(NULL);
    PERFORM pg_temp.zz_chk('N3 norm de NULL => cadena vacia', v_txt = '');

    v_got := '';
    FOREACH v_lvl IN ARRAY ARRAY['opted_in', 'minimal', 'opted_out', NULL, 'zz_desconocido']::text[] LOOP
      FOR v_si IN 1 .. 4 LOOP
        v_ok := public.whatsapp_utility_notice_allowed(v_lvl, 'order_status', jsonb_build_object('order_status', c_status[v_si]));
        v_got := v_got || CASE WHEN v_ok IS NULL THEN '?' WHEN v_ok THEN 'T' ELSE 'F' END;
      END LOOP;
      v_got := v_got || '|';
    END LOOP;
    PERFORM pg_temp.zz_chk('M0 matriz pura (opted_in | minimal | opted_out | NULL | desconocido) x 4 estados: ' || v_got,
      v_got = 'TTTT|FTFT|FFFF|FTFT|FTFT|');
    PERFORM pg_temp.zz_chk('M0b minimal / NULL: evento distinto de order_status o sin order_status => false; opted_in => true',
      public.whatsapp_utility_notice_allowed('minimal', 'repurchase_reminder', '{"order_status":"Cancelled"}') IS FALSE
      AND public.whatsapp_utility_notice_allowed(NULL, 'order_status', '{}') IS FALSE
      AND public.whatsapp_utility_notice_allowed(NULL, 'order_status', NULL) IS FALSE
      AND public.whatsapp_utility_notice_allowed('opted_in', 'order_status', '{}') IS TRUE);

    -- ================================================================ X. CHECKs y guard (como duenio) => 23514
    FOR v_txt, v_res IN SELECT * FROM (VALUES
        ('X1 minimal de marketing',
         format($q$INSERT INTO public.whatsapp_consents (tenant_id, customer_id, category, status, source, evidence_wamid) VALUES (%L, %L, 'marketing', 'minimal', 'chat', %L)$q$, v_ta, cu_e, 'wamid.' || v_stamp || '.x1')),
        ('X2 minimal sin cliente (solo wa_id)',
         format($q$INSERT INTO public.whatsapp_consents (tenant_id, wa_id, category, status, source, evidence_wamid) VALUES (%L, %L, 'utility', 'minimal', 'chat', %L)$q$, v_ta, c_wan, 'wamid.' || v_stamp || '.x2')),
        ('X3 status desconocido',
         format($q$INSERT INTO public.whatsapp_consents (tenant_id, customer_id, category, status, source, evidence_wamid) VALUES (%L, %L, 'utility', 'maybe', 'chat', %L)$q$, v_ta, cu_e, 'wamid.' || v_stamp || '.x3')),
        ('X4 unidad de producto fuera de la lista',
         format($q$UPDATE public.products SET sale_unit = 'kilo' WHERE tenant_id = %L AND shipment_number = 'ZZ2B-13'$q$, v_ta)),
        ('X5 unidad default del tenant fuera de la lista',
         format($q$UPDATE public.tenants SET default_sale_unit = 'kilo' WHERE id = %L$q$, v_ta)),
        ('X6 unidad default NULL',
         format($q$UPDATE public.tenants SET default_sale_unit = NULL WHERE id = %L$q$, v_ta)),
        ('X7 direccion de pedido en blanco',
         format($q$INSERT INTO public.orders (tenant_id, order_number, customer_id, status, origin, subtotal, total_amount, delivery_address) VALUES (%L, %L, %L, 'Cancelled', 'web', 1, 1, '   ')$q$, v_ta, v_stamp || '-X7', cu_e)),
        ('X8 direccion de pedido de 301 caracteres',
         format($q$INSERT INTO public.orders (tenant_id, order_number, customer_id, status, origin, subtotal, total_amount, delivery_address) VALUES (%L, %L, %L, 'Cancelled', 'web', 1, 1, %L)$q$, v_ta, v_stamp || '-X8', cu_e, repeat('x', 301)))
      ) AS tcase(lbl, stmt)
    LOOP
      PERFORM pg_temp.zz_ex(v_txt, pg_temp.zz_own(v_res), CASE WHEN v_txt LIKE 'X6%' THEN '23502' ELSE '23514' END);
    END LOOP;
    PERFORM pg_temp.zz_ex('X9 minimal de utility con cliente es valido',
      pg_temp.zz_own(format($q$INSERT INTO public.whatsapp_consents (tenant_id, customer_id, category, status, source, evidence_wamid) VALUES (%L, %L, 'utility', 'minimal', 'chat', %L)$q$, v_ta, cu_f, 'wamid.' || v_stamp || '.x9')),
      'OK');
    PERFORM pg_temp.zz_ex('X10 direccion de pedido de 300 caracteres es valida',
      pg_temp.zz_own(format($q$INSERT INTO public.orders (tenant_id, order_number, customer_id, status, origin, subtotal, total_amount, delivery_address) VALUES (%L, %L, %L, 'Cancelled', 'web', 1, 1, %L)$q$, v_ta, v_stamp || '-X10', cu_e, repeat('x', 300))),
      'OK');
    PERFORM pg_temp.zz_ex('X11 unidad docena es valida',
      pg_temp.zz_own(format($q$UPDATE public.products SET sale_unit = 'docena' WHERE tenant_id = %L AND shipment_number = 'ZZ2B-12'$q$, v_ta)), 'OK');
    PERFORM pg_temp.zz_chk('X12 productos y pedidos previos quedan con sale_unit / delivery_address NULL (legado)',
      (SELECT count(*) FROM public.orders WHERE tenant_id = v_ta AND order_number LIKE v_stamp || '-00%' AND delivery_address IS NOT NULL) = 0
      AND (SELECT sale_unit FROM public.products WHERE tenant_id = v_ta AND shipment_number = 'ZZ2B-13') IS NULL);

    -- ================================================================ S. service_role
    IF v_svc THEN
      -- S. busqueda
      v_res := pg_temp.zz_svc(format(c_srch, v_ta, 'AGUACATES', 5));
      PERFORM pg_temp.zz_chk('S1 "AGUACATES" (mayusculas + plural) => exactamente 5 opciones: ' || left(coalesce(v_res, 'NULL'), 300),
        jsonb_array_length(pg_temp.zz_json(v_res)) = 5);
      v_res := pg_temp.zz_svc(format(c_srch, v_ta, 'aguacate', NULL));
      PERFORM pg_temp.zz_chk('S1b p_limit NULL => 5 por defecto', jsonb_array_length(pg_temp.zz_json(v_res)) = 5);
      v_res := pg_temp.zz_svc(format(c_srch, v_ta, 'aguacate', 10));
      PERFORM pg_temp.zz_chk('S2 7 grupos en stock; sin stock (0.5), inactivo y sin precio fuera; nada de otro tenant: ' || left(coalesce(v_res, 'NULL'), 300),
        jsonb_array_length(pg_temp.zz_json(v_res)) = 7
        AND pg_temp.zz_el(v_res, 'product_key', k_d1) IS NULL
        AND pg_temp.zz_el(v_res, 'product_key', k_e1) IS NULL
        AND pg_temp.zz_el(v_res, 'product_key', k_f1) IS NULL);
      v_elem := pg_temp.zz_el(v_res, 'product_key', k_a1);
      PERFORM pg_temp.zz_chk('S3 grupo de 2 lotes: precio FIFO 10, disponible 8, unidad del primer lote con unidad (saco): ' || coalesce(v_elem::text, 'NULL'),
        (v_elem ->> 'price')::numeric = 10 AND (v_elem ->> 'available')::bigint = 8 AND v_elem ->> 'sale_unit' = 'saco'
        AND v_elem ->> 'name' = 'Aguacate Hass' AND v_elem ->> 'caliber' = 'A1' AND v_elem ->> 'quality' = 'Primera');
      v_elem := pg_temp.zz_el(v_res, 'product_key', k_a2);
      PERFORM pg_temp.zz_chk('S4 unidad propia del producto gana (caja): ' || coalesce(v_elem::text, 'NULL'), v_elem ->> 'sale_unit' = 'caja');
      v_elem := pg_temp.zz_el(v_res, 'product_key', k_a3);
      PERFORM pg_temp.zz_chk('S5 sin unidad => default del tenant (bolsa): ' || coalesce(v_elem::text, 'NULL'), v_elem ->> 'sale_unit' = 'bolsa');
      v_elem := pg_temp.zz_el(v_res, 'product_key', k_c2);
      PERFORM pg_temp.zz_chk('S6 lote mas viejo sin stock: precio del siguiente con stock (8), disponible 3: ' || coalesce(v_elem::text, 'NULL'),
        (v_elem ->> 'price')::numeric = 8 AND (v_elem ->> 'available')::bigint = 3);
      v_res := pg_temp.zz_svc(format(c_srch, v_ta, 'LIMON', 5));
      v_res2 := pg_temp.zz_svc(format(c_srch, v_ta, 'limones', 5));
      v_res3 := pg_temp.zz_svc(format(c_srch, v_ta, 'limón', 5));
      PERFORM pg_temp.zz_chk('S7 "LIMON" / "limones" / "limón" encuentran "Limón Pérsico": ' || left(coalesce(v_res, 'NULL'), 200),
        pg_temp.zz_el(v_res, 'product_key', k_lim) ->> 'name' = 'Limón Pérsico'
        AND pg_temp.zz_el(v_res2, 'product_key', k_lim) IS NOT NULL
        AND pg_temp.zz_el(v_res3, 'product_key', k_lim) IS NOT NULL
        AND jsonb_array_length(pg_temp.zz_json(v_res)) = 1);
      v_res := pg_temp.zz_svc(format(c_srch, v_ta, 'zzqxw', 5));
      v_res2 := pg_temp.zz_svc(format(c_srch, v_ta, ' !! ', 5));
      PERFORM pg_temp.zz_chk('S8 sin coincidencias / consulta vacia => []: ' || coalesce(v_res, 'NULL') || ' ' || coalesce(v_res2, 'NULL'),
        v_res = '[]' AND v_res2 = '[]');
      v_res := pg_temp.zz_svc(format(c_srch, v_tb, 'aguacate', 10));
      PERFORM pg_temp.zz_chk('S9 tenant B ve solo su lote (misma clave, disponible 50, unidad default unidad): ' || left(coalesce(v_res, 'NULL'), 300),
        jsonb_array_length(pg_temp.zz_json(v_res)) = 1
        AND (pg_temp.zz_el(v_res, 'product_key', k_a1) ->> 'available')::bigint = 50
        AND pg_temp.zz_el(v_res, 'product_key', k_a1) ->> 'sale_unit' = 'unidad');

      -- A. alternativas
      v_res := pg_temp.zz_svc(format(c_alt, v_ta, k_a1, NULL));
      PERFORM pg_temp.zz_chk('A1 alternativas de Aguacate Hass A1: 4 por defecto, otra clave, misma fruta: ' || left(coalesce(v_res, 'NULL'), 300),
        jsonb_array_length(pg_temp.zz_json(v_res)) = 4
        AND pg_temp.zz_el(v_res, 'product_key', k_a1) IS NULL
        AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(pg_temp.zz_json(v_res)) elem WHERE elem ->> 'name' NOT ILIKE 'aguacate%'));
      v_res := pg_temp.zz_svc(format(c_alt, v_ta, k_a1, 10));
      v_res2 := pg_temp.zz_svc(format(c_alt, v_ta, k_lim, 10));
      v_res3 := pg_temp.zz_svc(format(c_alt, v_ta, k_d1, 10));
      PERFORM pg_temp.zz_chk('A2 limite 10 => 6 en stock; limon sin alternativas; grupo agotado D1 => 7: '
                             || coalesce(jsonb_array_length(pg_temp.zz_json(v_res))::text, 'NULL') || '/' || coalesce(v_res2, 'NULL') || '/'
                             || coalesce(jsonb_array_length(pg_temp.zz_json(v_res3))::text, 'NULL'),
        jsonb_array_length(pg_temp.zz_json(v_res)) = 6 AND v_res2 = '[]' AND jsonb_array_length(pg_temp.zz_json(v_res3)) = 7);

      -- C. contexto
      v_res := pg_temp.zz_svc(format(c_ctx, v_ta, cv_e));
      v_j := pg_temp.zz_json(v_res);
      PERFORM pg_temp.zz_chk('C1 contexto E2: cliente (nombre de contacto, direccion), wa_id, sin consentimientos: ' || coalesce(v_res, 'NULL'),
        v_j -> 'customer' ->> 'id' = cu_e::text AND v_j -> 'customer' ->> 'name' = 'Ana'
        AND v_j -> 'customer' ->> 'address' = 'Col. Escalón A' AND v_j ->> 'wa_id' = c_wae
        AND jsonb_typeof(v_j -> 'utility') = 'null' AND jsonb_typeof(v_j -> 'marketing') = 'null'
        AND v_j -> 'ambiguous' = 'false'::jsonb);
      v_res := pg_temp.zz_svc(format(c_ctx, v_ta, cv_d));
      v_j := pg_temp.zz_json(v_res);
      PERFORM pg_temp.zz_chk('C2 telefono ambiguo (conversacion sin cliente, 2 clientes) => customer null y ambiguous true (bot callado): ' || coalesce(v_res, 'NULL'),
        v_j IS NOT NULL AND jsonb_typeof(v_j -> 'customer') = 'null' AND v_j ->> 'wa_id' = c_wad
        AND v_j -> 'ambiguous' = 'true'::jsonb);
      v_res := pg_temp.zz_svc(format(c_ctx, v_ta, cv_n2));
      PERFORM pg_temp.zz_chk('C2b numero nuevo (0 clientes) => customer null y ambiguous false (E1): ' || coalesce(v_res, 'NULL'),
        jsonb_typeof(pg_temp.zz_json(v_res) -> 'customer') = 'null' AND pg_temp.zz_json(v_res) -> 'ambiguous' = 'false'::jsonb);
      v_res := pg_temp.zz_svc(format(c_ctx, v_ta, cv_mm));
      PERFORM pg_temp.zz_chk('C3 contexto informa utility minimal vigente: ' || coalesce(v_res, 'NULL'),
        pg_temp.zz_json(v_res) ->> 'utility' = 'minimal');
      PERFORM pg_temp.zz_ex('C4 conversacion de otro tenant', pg_temp.zz_try(c_svc, 'service_role', format(c_ctx, v_tb, cv_e)), '22023');

      -- F. CAS del flujo (state.flow + state.bot_rev; conserva consent_prompt_at)
      v_res := pg_temp.zz_svc(format(c_save, cv_d, 0, '{"v": 1, "step": "search"}'));
      v_res2 := pg_temp.zz_svc(format(c_save, cv_d, 0, '{"v": 1, "step": "pick"}'));
      v_res3 := pg_temp.zz_svc(format(c_save, cv_d, 1, '{"v": 1, "step": "pick"}'));
      PERFORM pg_temp.zz_chk('F1 CAS: rev 0 => true, rev 0 repetido => false, rev 1 => true: ' || concat_ws(',', v_res, v_res2, v_res3),
        v_res = 'true' AND v_res2 = 'false' AND v_res3 = 'true');
      v_res := pg_temp.zz_svc(format(c_get, cv_d));
      v_j := pg_temp.zz_json(v_res);
      PERFORM pg_temp.zz_chk('F2 get_state: flow.step pick, bot_rev 2, consent_prompt_at intacto: ' || coalesce(v_res, 'NULL'),
        v_j -> 'flow' ->> 'step' = 'pick' AND (v_j ->> 'bot_rev')::int = 2 AND v_j ? 'consent_prompt_at');
      v_res := pg_temp.zz_svc(format(c_save, cv_d, 2, NULL));
      PERFORM pg_temp.zz_chk('F3 flow NULL limpia el flujo (bot_rev 3, consent_prompt_at intacto): ' || coalesce(v_res, 'NULL'),
        v_res = 'true'
        AND (SELECT NOT (conv.state ? 'flow') AND (conv.state ->> 'bot_rev')::int = 3 AND conv.state ? 'consent_prompt_at'
               FROM public.whatsapp_conversations conv WHERE conv.id = cv_d));
      -- F3b. el JSON null (lo que manda supabase-js para flow = null) tambien limpia
      v_res := pg_temp.zz_svc(format(c_save, cv_d, 3, 'null'));
      PERFORM pg_temp.zz_chk('F3b flow JSON null limpia igual que NULL (bot_rev 4): ' || coalesce(v_res, 'NULL'),
        v_res = 'true'
        AND (SELECT NOT (conv.state ? 'flow') AND (conv.state ->> 'bot_rev')::int = 4
               FROM public.whatsapp_conversations conv WHERE conv.id = cv_d));
      v_big := jsonb_build_object('v', 1, 'pad', repeat('x', 16001))::text;
      PERFORM pg_temp.zz_ex('F4 flow de mas de 16000 caracteres', pg_temp.zz_try(c_svc, 'service_role', format(c_save, cv_d, 3, v_big)), '22023');
      PERFORM pg_temp.zz_ex('F5 flow que no es objeto', pg_temp.zz_try(c_svc, 'service_role', format(c_save, cv_d, 3, '[1]')), '22023');
      v_res := pg_temp.zz_svc(format(c_get, gen_random_uuid()));
      PERFORM pg_temp.zz_chk('F6 get_state de conversacion inexistente => NULL', v_res IS NULL);

      -- E. pedido de la tienda (E3). Las busquedas por numero corto ('71', '72', '73', '9999') son seguras contra
      -- datos de produccion: find_store_order solo mira pedidos del cliente de la conversacion, y aca cu_e / cu_gst
      -- (fixtures nuevos) solo tienen los pedidos v_stamp-00NN (P4 / P5, numerados con la secuencia global, van
      -- DESPUES de este bloque). Despues de P4 / P5 solo se busca por numero completo (E5).
      v_res := pg_temp.zz_svc(format(c_find, v_ta, cv_e, '71'));
      v_res2 := pg_temp.zz_svc(format(c_find, v_ta, cv_e, v_stamp || '-0071'));
      PERFORM pg_temp.zz_chk('E1 3a: "71" y el numero completo encuentran el Pending propio: ' || coalesce(v_res, 'NULL'),
        (pg_temp.zz_json(v_res) ->> 'found')::boolean IS TRUE AND pg_temp.zz_json(v_res) ->> 'order_id' = od_e::text
        AND pg_temp.zz_json(v_res) ->> 'order_number' = v_stamp || '-0071'
        AND pg_temp.zz_json(v_res2) ->> 'order_id' = od_e::text);
      v_res := pg_temp.zz_svc(format(c_find, v_ta, cv_e, '72'));
      v_res2 := pg_temp.zz_svc(format(c_find, v_ta, cv_e, '9999'));
      v_res3 := pg_temp.zz_svc(format(c_find, v_ta, cv_e, ''));
      PERFORM pg_temp.zz_chk('E2 3b: pedido ajeno, inexistente o vacio => exactamente {"found": false}: ' || concat_ws(' / ', v_res, v_res2, v_res3),
        pg_temp.zz_json(v_res) = '{"found": false}'::jsonb AND pg_temp.zz_json(v_res2) = '{"found": false}'::jsonb
        AND pg_temp.zz_json(v_res3) = '{"found": false}'::jsonb);
      v_res := pg_temp.zz_svc(format(c_find, v_ta, cv_gst, 'Pedido 73'));
      v_res2 := pg_temp.zz_svc(format(c_find, v_ta, cv_gst, '73'));
      PERFORM pg_temp.zz_chk('E3 3a invitado: mismo telefono normalizado => found y la conversacion queda vinculada: ' || coalesce(v_res2, 'NULL'),
        pg_temp.zz_json(v_res) = '{"found": false}'::jsonb
        AND pg_temp.zz_json(v_res2) ->> 'order_id' = od_gst::text
        AND (SELECT conv.customer_id FROM public.whatsapp_conversations conv WHERE conv.id = cv_gst) = cu_gst);
      PERFORM pg_temp.zz_ex('E4 conversacion de otro tenant', pg_temp.zz_try(c_svc, 'service_role', format(c_find, v_tb, cv_e, '71')), '22023');
      v_res := pg_temp.zz_svc(format(c_find, v_ta, cv_d, '71'));
      PERFORM pg_temp.zz_chk('E6 telefono ambiguo sin vincular => exactamente {"found": false}: ' || coalesce(v_res, 'NULL'),
        pg_temp.zz_json(v_res) = '{"found": false}'::jsonb
        AND (SELECT conv.customer_id FROM public.whatsapp_conversations conv WHERE conv.id = cv_d) IS NULL);

      -- P. place_order
      v_res := pg_temp.zz_svc(format(c_ord, v_ta, cv_n, fl_1, format('[{"product_key":"%s","quantity":2}]', k_a2), '  Juan Pérez ', 'Col. Centro 123'));
      v_j := pg_temp.zz_json(v_res);
      od_new := (v_j ->> 'order_id')::uuid;
      cu_new := (v_j ->> 'customer_id')::uuid;
      PERFORM pg_temp.zz_chk('P1 E1 created: Pending web whatsapp sin vendedor, delivery_address, cliente nuevo (fuente whatsapp, telefono = wa_id) y conversacion vinculada: ' || coalesce(v_res, 'NULL'),
        v_j ->> 'result' = 'created' AND od_new IS NOT NULL AND cu_new IS NOT NULL AND (v_j ->> 'total')::numeric = 22
        AND EXISTS (SELECT 1 FROM public.orders ord
                     WHERE ord.id = od_new AND ord.tenant_id = v_ta AND ord.customer_id = cu_new AND ord.status = 'Pending'
                       AND ord.origin = 'web' AND ord.channel = 'whatsapp' AND ord.seller_id IS NULL
                       AND ord.delivery_address = 'Col. Centro 123' AND ord.order_number = v_j ->> 'order_number')
        AND EXISTS (SELECT 1 FROM public.customers cus
                     WHERE cus.id = cu_new AND cus.tenant_id = v_ta AND cus.source = 'whatsapp' AND cus.phone = c_wan
                       AND cus.address = 'Col. Centro 123' AND cus.business_name = 'Juan Pérez' AND cus.contact_name = 'Juan Pérez'
                       AND cus.auth_user_id IS NULL)
        AND (SELECT conv.customer_id FROM public.whatsapp_conversations conv WHERE conv.id = cv_n) = cu_new
        AND (SELECT count(*) FROM public.order_items oitm WHERE oitm.order_id = od_new) = 1
        AND EXISTS (SELECT 1 FROM public.whatsapp_bot_orders bord WHERE bord.conversation_id = cv_n AND bord.flow_id = fl_1 AND bord.order_id = od_new));
      v_res := pg_temp.zz_svc(format(c_ord, v_ta, cv_n, fl_1, format('[{"product_key":"%s","quantity":2}]', k_a2), 'Juan Pérez', 'Col. Centro 123'));
      v_j := pg_temp.zz_json(v_res);
      PERFORM pg_temp.zz_chk('P2 CONFIRMAR repetido (mismo flujo) => existing, mismo pedido, sigue habiendo 1: ' || coalesce(v_res, 'NULL'),
        v_j ->> 'result' = 'existing' AND v_j ->> 'order_id' = od_new::text AND v_j ->> 'customer_id' = cu_new::text
        AND (SELECT count(*) FROM public.orders ord WHERE ord.customer_id = cu_new) = 1);
      v_res := pg_temp.zz_det(c_svc, 'service_role',
        format(c_ord, v_ta, cv_n, fl_2, format('[{"product_key":"%s","quantity":1},{"product_key":"%s","quantity":3}]', k_a2, k_a3), NULL, 'Col. Centro 123'));
      PERFORM pg_temp.zz_chk('P3 stock insuficiente (A3: 3 de 2) => SW001 con DETAIL = product_key que no alcanza: ' || coalesce(v_res, 'NULL'),
        v_res = 'SW001|' || k_a3);
      PERFORM pg_temp.zz_chk('P3 sin pedido nuevo ni marca de idempotencia',
        (SELECT count(*) FROM public.orders ord WHERE ord.customer_id = cu_new) = 1
        AND NOT EXISTS (SELECT 1 FROM public.whatsapp_bot_orders bord WHERE bord.flow_id = fl_2));
      v_res := pg_temp.zz_svc(format(c_ord, v_ta, cv_e, fl_3, format('[{"product_key":"%s","quantity":1}]', k_b1), NULL, 'Calle B 456'));
      v_j := pg_temp.zz_json(v_res);
      od_p4 := (v_j ->> 'order_id')::uuid;
      PERFORM pg_temp.zz_chk('P4 E2 opcion 2: cliente reutilizado, delivery_address B y customers.address sigue A: ' || coalesce(v_res, 'NULL'),
        v_j ->> 'result' = 'created' AND v_j ->> 'customer_id' = cu_e::text
        AND (SELECT ord.delivery_address FROM public.orders ord WHERE ord.id = od_p4) = 'Calle B 456'
        AND (SELECT cus.address FROM public.customers cus WHERE cus.id = cu_e) = 'Col. Escalón A');
      v_res := pg_temp.zz_svc(format(c_ord, v_ta, cv_e, fl_4, format('[{"product_key":"%s","quantity":1}]', k_b2), NULL, NULL));
      v_j := pg_temp.zz_json(v_res);
      od_p5 := (v_j ->> 'order_id')::uuid;
      PERFORM pg_temp.zz_chk('P5 E2 opcion 1 sin direccion nueva => delivery_address NULL (cae a la del cliente): ' || coalesce(v_res, 'NULL'),
        v_j ->> 'result' = 'created' AND v_j ->> 'customer_id' = cu_e::text
        AND EXISTS (SELECT 1 FROM public.orders ord WHERE ord.id = od_p5 AND ord.delivery_address IS NULL AND ord.customer_id = cu_e));
      PERFORM pg_temp.zz_ex('P6 cliente con 3 Pending => SG004',
        pg_temp.zz_try(c_svc, 'service_role', format(c_ord, v_ta, cv_g4, fl_5, format('[{"product_key":"%s","quantity":1}]', k_c1), NULL, NULL)), 'SG004');
      PERFORM pg_temp.zz_ex('P7 E1 con nombre en blanco => SG001',
        pg_temp.zz_try(c_svc, 'service_role', format(c_ord, v_ta, cv_n2, fl_6, format('[{"product_key":"%s","quantity":1}]', k_c1), '  ', 'Col. Centro 456')), 'SG001');
      PERFORM pg_temp.zz_ex('P8 direccion de 3 caracteres => SG003',
        pg_temp.zz_try(c_svc, 'service_role', format(c_ord, v_ta, cv_n2, fl_7, format('[{"product_key":"%s","quantity":1}]', k_c1), 'Pedro', 'abc')), 'SG003');
      PERFORM pg_temp.zz_ex('P9 conversacion de otro tenant => 22023',
        pg_temp.zz_try(c_svc, 'service_role', format(c_ord, v_tb, cv_n, fl_8, format('[{"product_key":"%s","quantity":1}]', k_c1), 'Pedro', 'Col. Centro 456')), '22023');
      PERFORM pg_temp.zz_chk('P6-P9 sin pedidos ni clientes nuevos',
        (SELECT count(*) FROM public.orders ord WHERE ord.customer_id = cu_g4) = 3
        AND NOT EXISTS (SELECT 1 FROM public.customers cus WHERE cus.tenant_id = v_ta AND cus.phone = c_wan2)
        AND (SELECT conv.customer_id FROM public.whatsapp_conversations conv WHERE conv.id = cv_n2) IS NULL
        AND NOT EXISTS (SELECT 1 FROM public.whatsapp_bot_orders bord WHERE bord.flow_id IN (fl_5, fl_6, fl_7, fl_8)));
      -- P10. telefono ambiguo (decision del orquestador): el bot se queda callado; si igual llega a CONFIRMAR,
      -- SW008 y NUNCA se crea otro cliente para ese telefono
      v_res := pg_temp.zz_try(c_svc, 'service_role',
        format(c_ord, v_ta, cv_d, gen_random_uuid(), format('[{"product_key":"%s","quantity":1}]', k_c1), 'Otro Nombre', 'Col. Ambigua 1'));
      PERFORM pg_temp.zz_chk('P10 telefono ambiguo => SW008, sin cliente nuevo, sin pedido, conversacion sin vincular: ' || coalesce(v_res, 'NULL'),
        split_part(v_res, '|', 1) = 'SW008'
        AND (SELECT count(*) FROM public.customers cus WHERE cus.tenant_id = v_ta AND public.normalize_sv_phone(cus.phone) = c_wad) = 2
        AND (SELECT conv.customer_id FROM public.whatsapp_conversations conv WHERE conv.id = cv_d) IS NULL
        AND NOT EXISTS (SELECT 1 FROM public.whatsapp_bot_orders bord WHERE bord.conversation_id = cv_d));
      -- P11 / P12 (W3). E2 opcion 1 manda la direccion guardada: si es la del cliente pero esta fuera de 5..300
      -- (dato viejo), el pedido queda con delivery_address NULL (cae a la del cliente) en vez de SG003; una
      -- direccion NUEVA invalida sigue dando SG003.
      v_res := pg_temp.zz_svc(format(c_ord, v_ta, cv_sa, gen_random_uuid(), format('[{"product_key":"%s","quantity":1}]', k_c1), NULL, 'C 1'));
      v_j := pg_temp.zz_json(v_res);
      PERFORM pg_temp.zz_chk('P11 direccion guardada fuera de 5..300 => created con delivery_address NULL: ' || coalesce(v_res, 'NULL'),
        v_j ->> 'result' = 'created' AND v_j ->> 'customer_id' = cu_sa::text
        AND EXISTS (SELECT 1 FROM public.orders ord WHERE ord.id = (v_j ->> 'order_id')::uuid AND ord.delivery_address IS NULL));
      v_res := pg_temp.zz_try(c_svc, 'service_role',
        format(c_ord, v_ta, cv_sa, gen_random_uuid(), format('[{"product_key":"%s","quantity":1}]', k_c1), NULL, 'C 2'));
      PERFORM pg_temp.zz_chk('P12 direccion nueva fuera de 5..300 => SG003: ' || coalesce(v_res, 'NULL'), split_part(v_res, '|', 1) = 'SG003');

      -- M1. matriz al ENCOLAR (opted_in | minimal (opted_in y luego minimal) | opted_out | sin fila) x 4 estados
      v_got := '';
      FOR v_li IN 1 .. 4 LOOP
        v_cust := CASE v_li WHEN 1 THEN cu_mi WHEN 2 THEN cu_mm WHEN 3 THEN cu_mo ELSE cu_mn END;
        v_wa := CASE v_li WHEN 1 THEN c_wami WHEN 2 THEN c_wamm WHEN 3 THEN c_wamo ELSE c_wamn END;
        FOR v_si IN 1 .. 4 LOOP
          v_j := pg_temp.zz_json(pg_temp.zz_svc(format(c_enq, v_ta, 'order_status', format('zz2b-enq-%s-%s', v_li, v_si), v_wa, 'text',
                   jsonb_build_object('body', 'x', 'order_status', c_status[v_si])::text, NULL, NULL, v_cust, 'utility')));
          v_got := v_got || CASE WHEN v_j IS NULL THEN '?'
                                 WHEN (v_j ->> 'enqueued')::boolean THEN 'T'
                                 WHEN v_j ->> 'reason' = 'no_consent' THEN 'F'
                                 ELSE '?' END;
        END LOOP;
        v_got := v_got || '|';
      END LOOP;
      PERFORM pg_temp.zz_chk('M1 matriz al encolar (opted_in | minimal | opted_out | sin fila): ' || v_got,
        v_got = 'TTTT|FTFT|FFFF|FTFT|');
      PERFORM pg_temp.zz_chk('M1b filas encoladas = 8 (4 opted_in + 2 minimal + 2 sin fila)',
        (SELECT count(*) FROM public.whatsapp_outbox obx WHERE obx.tenant_id = v_ta AND obx.dedupe_key LIKE 'zz2b-enq-%') = 8);

      -- M2. matriz al RECLAMAR: filas insertadas como duenio (sin pasar por el enqueue), las mas viejas primero
      INSERT INTO public.whatsapp_outbox (tenant_id, account_id, customer_id, category, event_type, dedupe_key, to_wa_id, kind, payload, next_attempt_at)
      SELECT v_ta, v_aa, lvq.cust, 'utility', 'order_status', format('zz2b-clm-%s-%s', lvq.idx, stt.idx), lvq.waid, 'text',
             jsonb_build_object('body', 'x', 'order_status', stt.val), now() - interval '30 years' + (lvq.idx * 4 + stt.idx) * interval '1 minute'
        FROM (VALUES (1, cu_mi, c_wami), (2, cu_mm, c_wamm), (3, cu_mo, c_wamo), (4, cu_mn, c_wamn)) AS lvq(idx, cust, waid)
       CROSS JOIN unnest(c_status) WITH ORDINALITY AS stt(val, idx);
      INSERT INTO public.whatsapp_outbox (tenant_id, account_id, customer_id, category, event_type, dedupe_key, to_wa_id, kind, payload, next_attempt_at)
      VALUES (v_ta, v_aa, cu_mi, 'utility', 'order_status', 'zz2b-clm-legacy-in',   c_wami, 'text', '{"body": "x"}', now() - interval '29 years'),
             (v_ta, v_aa, cu_mn, 'utility', 'order_status', 'zz2b-clm-legacy-none', c_wamn, 'text', '{"body": "x"}', now() - interval '29 years');
      -- M5 (S1). avisos encolados por 2a (en vuelo al desplegar): sin payload.order_status, pero con la dedupe
      -- 'order_status:<id>:<estado>' del trigger de 2a => el claim deriva el estado de la dedupe
      INSERT INTO public.whatsapp_outbox (tenant_id, account_id, customer_id, category, event_type, dedupe_key, to_wa_id, kind, payload, next_attempt_at)
      VALUES (v_ta, v_aa, cu_mn, 'utility', 'order_status', 'order_status:' || v_stamp || '-l1:In Preparation', c_wamn, 'text', '{"body": "x"}', now() - interval '29 years'),
             (v_ta, v_aa, cu_mn, 'utility', 'order_status', 'order_status:' || v_stamp || '-l2:Approved',       c_wamn, 'text', '{"body": "x"}', now() - interval '29 years'),
             (v_ta, v_aa, cu_mm, 'utility', 'order_status', 'order_status:' || v_stamp || '-l3:Cancelled',      c_wamm, 'text', '{"body": "x"}', now() - interval '29 years');
      -- M3. bajado de nivel entre encolado y envio: opted_in al encolar, minimal al reclamar
      v_j := pg_temp.zz_json(pg_temp.zz_svc(format(c_enq, v_ta, 'order_status', 'zz2b-down', c_wamd, 'text',
               '{"body": "x", "order_status": "Delivered"}', NULL, NULL, cu_md, 'utility')));
      v_qid := (v_j ->> 'id')::uuid;
      PERFORM pg_temp.zz_chk('M3 Delivered encolado con opted_in: ' || coalesce(v_j::text, 'NULL'), (v_j ->> 'enqueued')::boolean IS TRUE);
      INSERT INTO public.whatsapp_consents (tenant_id, customer_id, category, status, source, evidence_wamid)
      VALUES (v_ta, cu_md, 'utility', 'minimal', 'chat', 'wamid.' || v_stamp || '.md2');
      UPDATE public.whatsapp_outbox SET next_attempt_at = now() - interval '28 years' WHERE id = v_qid;

      v_res := pg_temp.zz_svc(format(c_clm, 50, 120));
      v_got := '';
      FOR v_li IN 1 .. 4 LOOP
        FOR v_si IN 1 .. 4 LOOP
          SELECT obx.id INTO v_qid FROM public.whatsapp_outbox obx WHERE obx.tenant_id = v_ta AND obx.dedupe_key = format('zz2b-clm-%s-%s', v_li, v_si);
          v_elem := pg_temp.zz_el(v_res, 'id', v_qid::text);
          v_got := v_got || CASE WHEN v_elem IS NULL THEN '?' WHEN (v_elem ->> 'consent_ok')::boolean THEN 'T' ELSE 'F' END;
        END LOOP;
        v_got := v_got || '|';
      END LOOP;
      FOREACH v_txt IN ARRAY ARRAY['zz2b-clm-legacy-in', 'zz2b-clm-legacy-none', 'zz2b-down'] LOOP
        SELECT obx.id INTO v_qid FROM public.whatsapp_outbox obx WHERE obx.tenant_id = v_ta AND obx.dedupe_key = v_txt;
        v_elem := pg_temp.zz_el(v_res, 'id', v_qid::text);
        v_got := v_got || CASE WHEN v_elem IS NULL THEN '?' WHEN (v_elem ->> 'consent_ok')::boolean THEN 'T' ELSE 'F' END;
      END LOOP;
      PERFORM pg_temp.zz_chk('M2 matriz al reclamar (opted_in | minimal | opted_out | sin fila) + legado sin order_status (opted_in T, sin fila F) + bajado a minimal: ' || v_got,
        v_got = 'TTTT|FTFT|FFFF|FTFT|TFF');
      -- M4. consent_level expuesto al sender (utility: sin fila = minimal)
      v_got := '';
      FOREACH v_txt IN ARRAY ARRAY['zz2b-clm-1-1', 'zz2b-clm-2-1', 'zz2b-clm-3-1', 'zz2b-clm-4-1', 'zz2b-down'] LOOP
        SELECT obx.id INTO v_qid FROM public.whatsapp_outbox obx WHERE obx.tenant_id = v_ta AND obx.dedupe_key = v_txt;
        v_elem := pg_temp.zz_el(v_res, 'id', v_qid::text);
        v_got := v_got || coalesce(v_elem ->> 'consent_level', 'NULL') || ',';
      END LOOP;
      PERFORM pg_temp.zz_chk('M4 consent_level (opted_in, minimal, opted_out, sin fila = minimal, bajado = minimal): ' || v_got,
        v_got = 'opted_in,minimal,opted_out,minimal,minimal,');
      -- M5 (S1): legado de 2a => estado derivado de la dedupe, devuelto en payload.order_status (el sender re-chequea)
      v_got := '';
      FOREACH v_txt IN ARRAY ARRAY['-l1:In Preparation', '-l2:Approved', '-l3:Cancelled'] LOOP
        SELECT obx.id INTO v_qid FROM public.whatsapp_outbox obx WHERE obx.tenant_id = v_ta AND obx.dedupe_key = 'order_status:' || v_stamp || v_txt;
        v_elem := pg_temp.zz_el(v_res, 'id', v_qid::text);
        v_got := v_got || CASE WHEN v_elem IS NULL THEN '?' WHEN (v_elem ->> 'consent_ok')::boolean THEN 'T' ELSE 'F' END
                       || ':' || coalesce(v_elem -> 'payload' ->> 'order_status', 'NULL') || ',';
      END LOOP;
      PERFORM pg_temp.zz_chk('M5 legado 2a sin order_status: estado desde la dedupe (sin fila In Preparation T, Approved F; minimal Cancelled T): ' || v_got,
        v_got = 'T:In Preparation,F:Approved,T:Cancelled,');

      -- K. consentimientos minimal por el chat
      v_res := pg_temp.zz_svc(format(c_rec, v_ta, cu_e, c_wae, 'utility', 'minimal', 'wamid.' || v_stamp || '.k1'));
      PERFORM pg_temp.zz_chk('K1 record minimal (NO a la pregunta a) => true: ' || coalesce(v_res, 'NULL'), v_res = 'true');
      v_res := pg_temp.zz_svc(format(c_cur, v_ta, cu_e, c_wae, 'utility'));
      v_res2 := pg_temp.zz_svc(format(c_cur, v_ta, cu_mm, NULL, 'utility'));
      PERFORM pg_temp.zz_chk('K2 vigente minimal (y opted_in -> minimal: la ultima gana): ' || concat_ws(',', v_res, v_res2),
        v_res = 'minimal' AND v_res2 = 'minimal');
      PERFORM pg_temp.zz_ex('K3 record minimal sin cliente => 23514',
        pg_temp.zz_try(c_svc, 'service_role', format(c_rec, v_ta, NULL, c_wan2, 'utility', 'minimal', 'wamid.' || v_stamp || '.k3')), '23514');
      PERFORM pg_temp.zz_ex('K4 record minimal de marketing => 23514',
        pg_temp.zz_try(c_svc, 'service_role', format(c_rec, v_ta, cu_e, c_wae, 'marketing', 'minimal', 'wamid.' || v_stamp || '.k4')), '23514');
      v_res := pg_temp.zz_svc(format(c_rec, v_ta, cu_mm, c_wamm, 'utility', 'opted_out', 'wamid.' || v_stamp || '.k5'));
      PERFORM pg_temp.zz_chk('K5 BAJA despues de minimal => true', v_res = 'true');
      v_res := pg_temp.zz_svc(format(c_cur, v_ta, cu_mm, NULL, 'utility'));
      PERFORM pg_temp.zz_chk('K5 BAJA gana sobre minimal: ' || coalesce(v_res, 'NULL'), v_res = 'opted_out');
    END IF;

    -- ================================================================ T. trigger de avisos (como duenio; exige v_users)
    IF v_users THEN
      INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, origin, channel, subtotal, total_amount)
      VALUES (v_ta, v_stamp || '-TM', cu_mn, NULL, 'Pending', 'web', 'whatsapp', 10.00, 10.00) RETURNING id INTO od_tm;
      INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, origin, channel, subtotal, total_amount)
      VALUES (v_ta, v_stamp || '-TN', cu_mn, u_adm, 'Approved', 'web', 'whatsapp', 10.00, 10.00) RETURNING id INTO od_tn;
      INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, origin, channel, subtotal, total_amount)
      VALUES (v_ta, v_stamp || '-TI', cu_mi, NULL, 'Pending', 'web', 'whatsapp', 10.00, 10.00) RETURNING id INTO od_ti;
      INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, origin, channel, subtotal, total_amount)
      VALUES (v_ta, v_stamp || '-0074', cu_e, u_adm, 'Approved', 'web', 'whatsapp', 10.00, 10.00) RETURNING id INTO od_e2;

      -- T1 sin fila (minimal efectivo): Pending -> Approved (con la marca de approve_web_order) -> In Preparation -> Delivered
      PERFORM set_config('teknergy.web_order_op', od_tm::text, true);
      v_res := pg_temp.zz_own(format($q$UPDATE public.orders SET status = 'Approved', seller_id = %L WHERE id = %L$q$, u_adm, od_tm));
      PERFORM set_config('teknergy.web_order_op', '', true);
      v_res := v_res || pg_temp.zz_own(format($q$UPDATE public.orders SET status = 'In Preparation' WHERE id = %L$q$, od_tm));
      v_res := v_res || pg_temp.zz_own(format($q$UPDATE public.orders SET status = 'Delivered' WHERE id = %L$q$, od_tm));
      PERFORM pg_temp.zz_chk('T1 sin fila de consentimiento: solo el aviso de In Preparation, con payload.order_status: ' || coalesce(v_res, 'NULL'),
        v_res = 'OKOKOK'
        AND (SELECT count(*) FROM public.whatsapp_outbox obx WHERE obx.order_id = od_tm) = 1
        AND EXISTS (SELECT 1 FROM public.whatsapp_outbox obx
                     WHERE obx.order_id = od_tm AND obx.payload ->> 'order_status' = 'In Preparation'
                       AND obx.dedupe_key = format('order_status:%s:In Preparation', od_tm) AND obx.category = 'utility'));
      -- T2 sin fila: In Preparation, Delivered y Cancelled => 2 avisos (In Preparation y Cancelled)
      v_res := pg_temp.zz_own(format($q$UPDATE public.orders SET status = 'In Preparation' WHERE id = %L$q$, od_tn));
      v_res := v_res || pg_temp.zz_own(format($q$UPDATE public.orders SET status = 'Delivered' WHERE id = %L$q$, od_tn));
      v_res := v_res || pg_temp.zz_own(format($q$UPDATE public.orders SET status = 'Cancelled' WHERE id = %L$q$, od_tn));
      PERFORM pg_temp.zz_chk('T2 minimal efectivo tambien recibe Cancelled: ' || coalesce(v_res, 'NULL'),
        v_res = 'OKOKOK'
        AND (SELECT string_agg(obx.payload ->> 'order_status', ',' ORDER BY obx.payload ->> 'order_status')
               FROM public.whatsapp_outbox obx WHERE obx.order_id = od_tn) = 'Cancelled,In Preparation');
      -- T3 opted_in: aprobar => 1 aviso con order_status Approved
      PERFORM set_config('teknergy.web_order_op', od_ti::text, true);
      v_res := pg_temp.zz_own(format($q$UPDATE public.orders SET status = 'Approved', seller_id = %L WHERE id = %L$q$, u_adm, od_ti));
      PERFORM set_config('teknergy.web_order_op', '', true);
      PERFORM pg_temp.zz_chk('T3 opted_in: Approved encolado con payload.order_status = Approved: ' || coalesce(v_res, 'NULL'),
        v_res = 'OK'
        AND (SELECT count(*) FROM public.whatsapp_outbox obx WHERE obx.order_id = od_ti AND obx.payload ->> 'order_status' = 'Approved') = 1);
      -- E5 3a solo con Pending: un Approved propio no se encuentra. Numero COMPLETO del fixture (unico por
      -- v_stamp): aca cu_e ya tiene los pedidos de P4 / P5, numerados con order_number_seq GLOBAL, y un "74"
      -- a secas podria coincidir con su ultimo tramo en produccion.
      IF v_svc THEN
        v_res := pg_temp.zz_svc(format(c_find, v_ta, cv_e, v_stamp || '-0074'));
        PERFORM pg_temp.zz_chk('E5 pedido propio ya aprobado => found false: ' || coalesce(v_res, 'NULL'),
          pg_temp.zz_json(v_res) = '{"found": false}'::jsonb);
      END IF;
    ELSE
      RAISE NOTICE 'WA2B VERIFY: bloque T (trigger) OMITIDO: los pedidos no Pending exigen seller_id real';
    END IF;

    -- ================================================================ R. EXECUTE de anon / authenticated (bot solo service_role)
    IF v_rls THEN
      j_adm := jsonb_build_object('sub', u_adm, 'role', 'authenticated', 'app_metadata', jsonb_build_object('tenant_id', v_ta, 'roles', jsonb_build_array('admin')))::text;
      j_ven := jsonb_build_object('sub', u_ven, 'role', 'authenticated', 'app_metadata', jsonb_build_object('tenant_id', v_ta, 'roles', jsonb_build_array('vendedor')))::text;
      j_cus := jsonb_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text;   -- cliente de tienda: sin tenant
      FOREACH v_txt IN ARRAY ARRAY[
          format(c_srch, v_ta, 'aguacate', 5),
          format(c_alt, v_ta, k_a1, 4),
          format(c_ctx, v_ta, cv_e),
          format(c_save, cv_d, 9, '{}'),
          format(c_get, cv_d),
          format(c_ord, v_ta, cv_n2, gen_random_uuid(), format('[{"product_key":"%s","quantity":1}]', k_c1), 'Pedro', 'Col. Centro 456'),
          format(c_find, v_ta, cv_e, '71'),
          'SELECT public.whatsapp_norm_text(''x'')',
          'SELECT public.whatsapp_utility_notice_allowed(''opted_in'', ''order_status'', ''{}'')::text',
          format('SELECT count(*) FROM public.whatsapp_bot_catalog(%L::uuid)', v_ta),
          'SELECT count(*) FROM public.whatsapp_bot_orders']
      LOOP
        PERFORM pg_temp.zz_ex(format('R1 authenticated: %s', left(v_txt, 70)), pg_temp.zz_try(j_adm, 'authenticated', v_txt), '42501');
        PERFORM pg_temp.zz_ex(format('R1 anon: %s', left(v_txt, 70)), pg_temp.zz_try(c_anon, 'anon', v_txt), '42501');
      END LOOP;
      PERFORM pg_temp.zz_ex('R2 anon set_tenant_sale_unit', pg_temp.zz_try(c_anon, 'anon', format(c_ssu, 'caja')), '42501');
      PERFORM pg_temp.zz_ex('R2 anon get_tenant_sale_unit', pg_temp.zz_try(c_anon, 'anon', c_gsu), '42501');
      PERFORM pg_temp.zz_chk('R3 los intentos no crearon pedidos para cv_n2',
        NOT EXISTS (SELECT 1 FROM public.customers cus WHERE cus.tenant_id = v_ta AND cus.phone = c_wan2));

      -- ============================================================== U. RPCs de staff con usuarios reales
      IF v_users THEN
        v_res := pg_temp.zz_q(j_adm, 'authenticated', format(c_ssu, 'saco'));
        PERFORM pg_temp.zz_chk('U1 admin cambia la unidad default a saco: ' || coalesce(v_res, 'NULL'), v_res = 'saco');
        PERFORM pg_temp.zz_chk('U1 tenants.default_sale_unit = saco',
          (SELECT tnt.default_sale_unit FROM public.tenants tnt WHERE tnt.id = v_ta) = 'saco');
        PERFORM pg_temp.zz_ex('U2 vendedor (no admin) => 42501', pg_temp.zz_try(j_ven, 'authenticated', format(c_ssu, 'caja')), '42501');
        PERFORM pg_temp.zz_ex('U3 admin con unidad invalida => 22023', pg_temp.zz_try(j_adm, 'authenticated', format(c_ssu, 'kilo')), '22023');
        PERFORM pg_temp.zz_ex('U4 cliente de tienda (sin perfil interno) => 42501', pg_temp.zz_try(j_cus, 'authenticated', c_gsu), '42501');
        v_res := pg_temp.zz_q(j_ven, 'authenticated', c_gsu);
        PERFORM pg_temp.zz_chk('U5 vendedor lee la unidad default (saco) y nada cambio: ' || coalesce(v_res, 'NULL'),
          v_res = 'saco' AND (SELECT tnt.default_sale_unit FROM public.tenants tnt WHERE tnt.id = v_ta) = 'saco');
        IF v_svc THEN
          v_res := pg_temp.zz_svc(format(c_srch, v_ta, 'aguacate', 10));
          PERFORM pg_temp.zz_chk('U6 producto sin unidad sigue al nuevo default (saco); override caja intacto: ' || left(coalesce(v_res, 'NULL'), 200),
            pg_temp.zz_el(v_res, 'product_key', k_a3) ->> 'sale_unit' = 'saco'
            AND pg_temp.zz_el(v_res, 'product_key', k_a2) ->> 'sale_unit' = 'caja');
        END IF;

        v_res := pg_temp.zz_q(j_adm, 'authenticated', format(c_scc, cu_d1, 'utility', 'minimal', 'Pidió solo avisos mínimos'));
        PERFORM pg_temp.zz_chk('U7 staff registra utility minimal: ' || left(coalesce(v_res, 'NULL'), 200),
          pg_temp.zz_json(v_res) ->> 'status' = 'minimal' AND pg_temp.zz_json(v_res) ->> 'category' = 'utility');
        PERFORM pg_temp.zz_chk('U7 fila staff minimal guardada',
          EXISTS (SELECT 1 FROM public.whatsapp_consents wcs WHERE wcs.customer_id = cu_d1 AND wcs.status = 'minimal' AND wcs.source = 'staff' AND wcs.actor = u_adm));
        PERFORM pg_temp.zz_ex('U8 staff minimal de marketing => 22023',
          pg_temp.zz_try(j_adm, 'authenticated', format(c_scc, cu_d1, 'marketing', 'minimal', 'nota valida')), '22023');
      END IF;
    END IF;

    SELECT string_agg(msg, E'\n - ') INTO v_fail FROM zz_fail2b;
    RAISE EXCEPTION 'wa2b_sentinel' USING ERRCODE = 'ZZ001', DETAIL = coalesce(v_fail, '');
  EXCEPTION WHEN SQLSTATE 'ZZ001' THEN
    GET STACKED DIAGNOSTICS v_fail = PG_EXCEPTION_DETAIL;   -- fixtures, GUCs y rol deshechos
  END;

  PERFORM set_config('request.jwt.claims', '', true);

  IF NOT v_svc THEN
    RAISE NOTICE 'WA2B VERIFY: bloque service_role OMITIDO (busqueda / contexto / CAS / pedidos / matriz sin probar en ejecucion)';
  END IF;
  IF NOT v_rls THEN
    RAISE NOTICE 'WA2B VERIFY: bloque RLS OMITIDO (faltan los roles anon / authenticated)';
  END IF;
  IF NOT v_users THEN
    RAISE NOTICE 'WA2B VERIFY: bloques T (trigger) y U (staff) OMITIDOS (sin privilegio sobre auth.users)';
  END IF;
  PERFORM set_config('wa2b.behavior',
    CASE WHEN v_svc AND v_rls AND v_users THEN 'ran'
         ELSE format('skipped: service_role=%s rls=%s users=%s', v_svc, v_rls, v_users) END, true);
  RAISE NOTICE 'wa2b.behavior=%', current_setting('wa2b.behavior');

  IF coalesce(v_fail, '') <> '' THEN
    RAISE EXCEPTION E'WA2B VERIFY FAIL (comportamiento):\n - %', v_fail;
  END IF;
END
$verify_behavior_2b$;

COMMIT;
