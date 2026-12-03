-- =============================================================================
-- F4 / E1b - RPCs de pedidos por WhatsApp (change: tienda-web-clientes, Batch E)
--
-- DEPENDE DE: 20261217090000_pedidos_whatsapp_modelo.sql (E1a: orders.channel, customers.source,
--   normalize_sv_phone), C1 (20261208100000), D1 (20261215090000 / 20261215100000).
--
-- QUE HACE
--   * store_place_order_internal(p_tenant, p_customer, p_items, p_notes, p_channel)
--       RETURNS TABLE(order_id uuid, order_number text, total numeric)
--     SECURITY DEFINER, SIN EXECUTE para nadie (PUBLIC, anon, authenticated, service_role). Es el bloque de C1
--     movido TAL CUAL (validacion del payload SW005/SW004/SW003, reparto FIFO SW002/SW001, numero PED- solo
--     despues de validar, notas <= 500, INSERT orders + order_items) agregando channel = p_channel y SW009
--     (canal invalido) ANTES que cualquier otra validacion del payload. Precondicion que garantiza quien la
--     llama: tenant y cliente ya validados y advisory lock tomado.
--   * store_create_order(p_items jsonb, p_notes text DEFAULT NULL, p_channel text DEFAULT 'tienda')
--     DROP de la version de 2 argumentos + CREATE de 3 (misma transaccion: UNA sola funcion, sin sobrecarga).
--     Identidad, advisory lock y tope de 3 Pending IDENTICOS a C1; despues delega en la interna.
--     GRANT EXECUTE solo a authenticated. Toda llamada de 2 argumentos se comporta igual.
--   * store_create_guest_order(p_name, p_phone, p_address, p_items, p_notes DEFAULT NULL)
--       RETURNS TABLE(order_id uuid, order_number text, total numeric)
--     SECURITY DEFINER, EXECUTE SOLO service_role (la llama la Edge Function store-guest-order).
--     Tenant resuelto en el servidor (el unico con tienda), nombre/telefono/direccion validados
--     (SG001/SG002/SG003), advisory locks (tenant y luego telefono), techo por tenant (SG005: 20 pedidos de
--     invitados por hora y 60 Pending abiertos), invitado = cliente source='whatsapp' por (tenant, telefono
--     normalizado), REUTILIZADO SIN UPDATE (nombre/direccion distintos van como prefijo en orders.notes),
--     tope de 3 Pending por telefono (SG004), delega en la interna con channel 'whatsapp'.
--   * list_pending_web_orders(): mismo cuerpo de D1.2 + 'channel' y customer.'source' (misma firma/permisos).
--
-- GUARD D1.5: NO se toca. Los INSERT de pedidos ocurren dentro de funciones SECURITY DEFINER del mismo dueño
--   (current_user = dueño, no un rol de API), por eso pasan; un INSERT directo como service_role sigue dando
--   WA005 (se autoverifica). Por eso la interna y la RPC de invitado TIENEN que ser DEFINER y del mismo dueño.
--
-- CODIGOS NUEVOS: SG001 invalid_name, SG002 invalid_phone, SG003 invalid_address, SG004 too_many_pending
--   (por telefono), SG005 guest_rate_limited, SW009 invalid_channel. SW001-SW008 mantienen su significado de C1.
--
-- AUTOVERIFICACION (cualquier fallo => RAISE EXCEPTION => rollback total)
--   A. catalogo (una sola store_create_order con los argumentos exactos, DEFINER, GRANTs por aclexplode,
--      mismo dueño, locks presentes en el cuerpo del invitado, etc.)
--   B. REGRESION C1: la tabla de casos de C1 (I1-I10, V1-V24, F1, H1-H3, L1, N1-N2, A1-A7, D1-D5, Z1-Z2) replicada
--      sin tocar un caso, con llamadas de 2 argumentos y los MISMOS SQLSTATE, mensajes y montos
--   C. comportamiento nuevo: canal, invitado, equivalencia cuenta/invitado, guard D1.5, aprobar/rechazar,
--      bandeja, techos, locks adquiridos (pg_locks), sin invitados huerfanos ni secuencia consumida en rechazos
--
-- Rollback: supabase/rollback/20261217100000_pedidos_whatsapp_rpcs.down.sql (antes del down de E1a)
-- =============================================================================

BEGIN;

-- >>> IMPLEMENTACION

-- -----------------------------------------------------------------------------
-- 1. store_place_order_internal: bloque de C1 movido TAL CUAL (+ channel y SW009)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.store_place_order_internal(
  p_tenant   uuid,
  p_customer uuid,
  p_items    jsonb,
  p_notes    text,
  p_channel  text)
RETURNS TABLE(order_id uuid, order_number text, total numeric)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  c_max_items   CONSTANT int := 30;
  c_max_qty     CONSTANT int := 500;
  c_max_notes   CONSTANT int := 500;

  v_tenant    uuid := p_tenant;
  v_cust_id   uuid := p_customer;
  v_len       int;
  v_el        jsonb;
  v_key       text;
  v_qty_num   numeric;
  i           int;

  v_req_keys  text[] := ARRAY[]::text[];
  v_req_qtys  int[]  := ARRAY[]::int[];

  v_remaining bigint;
  v_lot       record;
  v_take      bigint;
  v_name      text;

  v_pids      uuid[]    := ARRAY[]::uuid[];
  v_qtys      int[]     := ARRAY[]::int[];
  v_prices    numeric[] := ARRAY[]::numeric[];
  v_subtotal  numeric   := 0;

  v_notes     text;
  v_order     uuid;
  v_number    text;
BEGIN
  -- 0. canal (antes que cualquier otra validacion del payload)
  IF p_channel IS NULL OR p_channel NOT IN ('tienda', 'whatsapp') THEN
    RAISE EXCEPTION 'invalid_channel' USING ERRCODE = 'SW009';
  END IF;

  -- 3. estructura del payload (solo se leen product_key y quantity; el resto se ignora)
  IF p_items IS NULL OR jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'invalid_items' USING ERRCODE = 'SW005';
  END IF;
  v_len := jsonb_array_length(p_items);
  IF v_len = 0 THEN
    RAISE EXCEPTION 'invalid_items' USING ERRCODE = 'SW005';
  END IF;
  IF v_len > c_max_items THEN
    RAISE EXCEPTION 'too_many_items' USING ERRCODE = 'SW004';
  END IF;

  FOR i IN 0 .. v_len - 1 LOOP
    v_el := p_items -> i;
    IF jsonb_typeof(v_el) IS DISTINCT FROM 'object'
       OR jsonb_typeof(v_el -> 'product_key') IS DISTINCT FROM 'string'
       OR btrim(v_el ->> 'product_key') = '' THEN
      RAISE EXCEPTION 'invalid_items' USING ERRCODE = 'SW005';
    END IF;
    v_key := lower(btrim(v_el ->> 'product_key'));
    IF v_key = ANY (v_req_keys) THEN
      RAISE EXCEPTION 'invalid_items' USING ERRCODE = 'SW005';
    END IF;

    IF jsonb_typeof(v_el -> 'quantity') IS DISTINCT FROM 'number' THEN
      RAISE EXCEPTION 'invalid_quantity' USING ERRCODE = 'SW003';
    END IF;
    v_qty_num := (v_el ->> 'quantity')::numeric;
    IF v_qty_num <> trunc(v_qty_num) OR v_qty_num < 1 OR v_qty_num > c_max_qty THEN
      RAISE EXCEPTION 'invalid_quantity' USING ERRCODE = 'SW003';
    END IF;

    v_req_keys := v_req_keys || v_key;
    v_req_qtys := v_req_qtys || v_qty_num::int;
  END LOOP;

  -- 4. reparto FIFO por lotes y precio del servidor
  FOR i IN 1 .. cardinality(v_req_keys) LOOP
    v_remaining := v_req_qtys[i];

    FOR v_lot IN
      SELECT p.id, p.price, floor(p.available_quantity)::bigint AS avail
        FROM public.products p
       WHERE p.tenant_id = v_tenant
         AND p.status = 'active'
         AND p.price > 0
         AND p.available_quantity >= 1
         AND md5(lower(p.name) || '|' || coalesce(p.caliber, '') || '|' || coalesce(p.quality, '')) = v_req_keys[i]
       ORDER BY p.entry_date NULLS LAST, p.created_at, p.id
    LOOP
      v_take := least(v_remaining, v_lot.avail);
      v_pids   := v_pids   || v_lot.id;
      v_qtys   := v_qtys   || v_take::int;
      v_prices := v_prices || v_lot.price;
      v_subtotal := v_subtotal + v_take * v_lot.price;
      v_remaining := v_remaining - v_take;
      EXIT WHEN v_remaining = 0;
    END LOOP;

    IF v_remaining > 0 THEN
      SELECT p.name INTO v_name
        FROM public.products p
       WHERE p.tenant_id = v_tenant
         AND p.status = 'active'
         AND md5(lower(p.name) || '|' || coalesce(p.caliber, '') || '|' || coalesce(p.quality, '')) = v_req_keys[i]
       ORDER BY p.entry_date NULLS LAST, p.created_at, p.id
       LIMIT 1;

      IF v_name IS NULL THEN
        -- no existe (o esta inactivo / es de otro tenant) para este cliente
        RAISE EXCEPTION 'product_unavailable' USING ERRCODE = 'SW002';
      END IF;

      -- stock total del grupo menor al pedido: rechaza TODO el pedido sin revelar cantidades
      RAISE EXCEPTION 'No hay suficiente disponibilidad de %, probá con una cantidad menor', v_name
        USING ERRCODE = 'SW001', DETAIL = v_name;
    END IF;
  END LOOP;

  -- 5. todo validado: recien ahora se consume un numero de pedido (los rechazos no tocan la secuencia)
  v_number := 'PED-' || to_char(now() AT TIME ZONE 'UTC', 'YYYYMMDD') || '-'
              || lpad(nextval('public.order_number_seq')::text, 4, '0');
  v_notes := nullif(left(btrim(coalesce(p_notes, '')), c_max_notes), '');

  INSERT INTO public.orders
    (tenant_id, customer_id, seller_id, status, origin, channel, order_number, subtotal, discount_amount, total_amount, notes)
  VALUES
    (v_tenant, v_cust_id, NULL, 'Pending', 'web', p_channel, v_number, v_subtotal, 0, v_subtotal, v_notes)
  RETURNING id INTO v_order;

  -- un order_items por lote; el trigger de stock NO descuenta (el pedido no esta Approved)
  INSERT INTO public.order_items (order_id, product_id, quantity, unit_price, total_price)
  SELECT v_order, x.pid, x.q, x.pr, x.q * x.pr
    FROM unnest(v_pids, v_qtys, v_prices) AS x(pid, q, pr);

  RETURN QUERY SELECT v_order, v_number, v_subtotal;
END;
$$;

-- sin GRANT a nadie: solo la llaman funciones DEFINER del mismo dueño
REVOKE ALL ON FUNCTION public.store_place_order_internal(uuid, uuid, jsonb, text, text) FROM PUBLIC, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 2. store_create_order: DROP de la version de 2 argumentos + CREATE de 3 (una sola funcion, sin sobrecarga)
-- -----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.store_create_order(jsonb, text);
DROP FUNCTION IF EXISTS public.store_create_order(jsonb, text, text);

CREATE FUNCTION public.store_create_order(p_items jsonb, p_notes text DEFAULT NULL, p_channel text DEFAULT 'tienda')
RETURNS TABLE(order_id uuid, order_number text, total numeric)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  c_max_pending CONSTANT int := 3;

  v_uid       uuid := auth.uid();
  v_cust_id   uuid;
  v_tenant    uuid;
  v_confirmed boolean;
  v_pending   int;
BEGIN
  -- 1. identidad: solo auth.uid(); el tenant y el cliente salen de la fila de customers
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'auth_required' USING ERRCODE = '42501';
  END IF;

  -- el personal interno no compra por la tienda
  IF EXISTS (SELECT 1 FROM public.user_profiles up WHERE up.id = v_uid) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  SELECT c.id, c.tenant_id INTO v_cust_id, v_tenant
    FROM public.customers c
    JOIN public.tenants t ON t.id = c.tenant_id
   WHERE c.auth_user_id = v_uid
     AND c.deleted_at IS NULL
     AND coalesce(c.status, 'activo') = 'activo'
     AND t.store_enabled
     AND coalesce(t.is_active, true);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'store_unavailable' USING ERRCODE = 'SW008';
  END IF;

  SELECT (u.email_confirmed_at IS NOT NULL) INTO v_confirmed FROM auth.users u WHERE u.id = v_uid;
  IF NOT coalesce(v_confirmed, false) THEN
    RAISE EXCEPTION 'email_unconfirmed' USING ERRCODE = 'SW007';
  END IF;

  -- 2. limite de pedidos Pending por cliente (serializado: dos envios simultaneos no lo saltan).
  --    Cuenta TODOS los web Pending del cliente sin importar el canal (un logueado no duplica su cupo).
  PERFORM pg_advisory_xact_lock(hashtext('store_order:' || v_cust_id::text));
  SELECT count(*) INTO v_pending
    FROM public.orders o
   WHERE o.customer_id = v_cust_id AND o.origin = 'web' AND o.status = 'Pending';
  IF v_pending >= c_max_pending THEN
    RAISE EXCEPTION 'too_many_pending' USING ERRCODE = 'SW006';
  END IF;

  -- 3. validacion de items, reparto FIFO, precio, numero e INSERT: una sola fuente de verdad
  RETURN QUERY
  SELECT i.order_id, i.order_number, i.total
    FROM public.store_place_order_internal(v_tenant, v_cust_id, p_items, p_notes, coalesce(p_channel, 'tienda')) i;
END;
$$;

REVOKE ALL ON FUNCTION public.store_create_order(jsonb, text, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.store_create_order(jsonb, text, text) TO authenticated;

-- -----------------------------------------------------------------------------
-- 3. store_create_guest_order (solo service_role; la llama la Edge Function store-guest-order)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.store_create_guest_order(
  p_name    text,
  p_phone   text,
  p_address text,
  p_items   jsonb,
  p_notes   text DEFAULT NULL)
RETURNS TABLE(order_id uuid, order_number text, total numeric)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  c_guest_hourly_cap CONSTANT int := 20;   -- pedidos de invitados por tenant en los ultimos 60 min
  c_guest_open_cap   CONSTANT int := 60;   -- Pending abiertos de invitados por tenant
  c_max_pending      CONSTANT int := 3;    -- Pending por telefono

  v_tenant   uuid;
  v_name     text;
  v_phone    text;
  v_addr     text;
  v_cust_id  uuid;
  v_cust     record;
  v_existing boolean := false;
  v_n        int;
  v_notes    text := p_notes;
BEGIN
  -- 1. tenant: lo resuelve el servidor (el unico con tienda habilitada y activa); nunca viene del payload
  SELECT t.id INTO v_tenant
    FROM public.tenants t
   WHERE t.store_enabled AND coalesce(t.is_active, true)
   ORDER BY t.id
   LIMIT 1;
  IF v_tenant IS NULL THEN
    RAISE EXCEPTION 'store_unavailable' USING ERRCODE = 'SW008';
  END IF;

  -- 2. nombre: sin caracteres de control, recortado, 2..120
  v_name := btrim(regexp_replace(coalesce(p_name, ''), '[[:cntrl:]]', '', 'g'), ' ');
  IF char_length(v_name) < 2 OR char_length(v_name) > 120 THEN
    RAISE EXCEPTION 'invalid_name' USING ERRCODE = 'SG001';
  END IF;

  -- 3. telefono: formato canonico 503XXXXXXXX
  v_phone := public.normalize_sv_phone(p_phone);
  IF v_phone IS NULL THEN
    RAISE EXCEPTION 'invalid_phone' USING ERRCODE = 'SG002';
  END IF;

  -- 4. direccion: igual que el nombre, 5..300
  v_addr := btrim(regexp_replace(coalesce(p_address, ''), '[[:cntrl:]]', '', 'g'), ' ');
  IF char_length(v_addr) < 5 OR char_length(v_addr) > 300 THEN
    RAISE EXCEPTION 'invalid_address' USING ERRCODE = 'SG003';
  END IF;

  -- 5. locks: SIEMPRE tenant y despues telefono (mismo orden en todas las sesiones: sin deadlocks)
  PERFORM pg_advisory_xact_lock(hashtext('store_guest_tenant:' || v_tenant::text));
  PERFORM pg_advisory_xact_lock(hashtext('store_guest_phone:' || v_tenant::text || ':' || v_phone));

  -- 6. techo por tenant (frena el spam antes de buscar o crear filas)
  SELECT count(*) INTO v_n
    FROM public.orders o
    JOIN public.customers c ON c.id = o.customer_id
   WHERE o.tenant_id = v_tenant AND o.channel = 'whatsapp' AND c.source = 'whatsapp'
     AND o.created_at > now() - interval '60 minutes';
  IF v_n >= c_guest_hourly_cap THEN
    RAISE EXCEPTION 'guest_rate_limited' USING ERRCODE = 'SG005';
  END IF;
  SELECT count(*) INTO v_n
    FROM public.orders o
    JOIN public.customers c ON c.id = o.customer_id
   WHERE o.tenant_id = v_tenant AND o.channel = 'whatsapp' AND o.origin = 'web' AND o.status = 'Pending'
     AND c.source = 'whatsapp';
  IF v_n >= c_guest_open_cap THEN
    RAISE EXCEPTION 'guest_rate_limited' USING ERRCODE = 'SG005';
  END IF;

  -- 7. invitado: crear o reutilizar SIN modificar (un clon del telefono de una cuenta es OTRO cliente)
  SELECT c.id, c.status, c.contact_name, c.address INTO v_cust
    FROM public.customers c
   WHERE c.tenant_id = v_tenant AND c.source = 'whatsapp' AND c.auth_user_id IS NULL
     AND c.deleted_at IS NULL AND public.normalize_sv_phone(c.phone) = v_phone;
  IF FOUND THEN
    v_existing := true;
    v_cust_id := v_cust.id;
    IF coalesce(v_cust.status, 'activo') <> 'activo' THEN
      RAISE EXCEPTION 'store_unavailable' USING ERRCODE = 'SW008';   -- el staff lo bloqueo
    END IF;
  ELSE
    INSERT INTO public.customers (tenant_id, business_name, contact_name, phone, address, status, source)
    VALUES (v_tenant, v_name, v_name, v_phone, v_addr, 'activo', 'whatsapp')
    RETURNING id INTO v_cust_id;
  END IF;

  -- 8. tope de Pending por telefono
  SELECT count(*) INTO v_n
    FROM public.orders o
   WHERE o.customer_id = v_cust_id AND o.origin = 'web' AND o.status = 'Pending';
  IF v_n >= c_max_pending THEN
    RAISE EXCEPTION 'too_many_pending' USING ERRCODE = 'SG004';
  END IF;

  -- 9. notas: si vuelve con otro nombre o direccion, quedan en las notas de ESTE pedido (la fila no se toca)
  IF v_existing
     AND (lower(btrim(coalesce(v_cust.contact_name, ''))) <> lower(v_name)
          OR lower(btrim(coalesce(v_cust.address, ''))) <> lower(v_addr)) THEN
    v_notes := '[Datos de este pedido] Nombre: ' || v_name || ' Dirección: ' || v_addr
               || coalesce(' ' || nullif(btrim(coalesce(p_notes, '')), ''), '');
  END IF;

  -- 10. validacion de items, FIFO, precio, numero e INSERT
  RETURN QUERY
  SELECT i.order_id, i.order_number, i.total
    FROM public.store_place_order_internal(v_tenant, v_cust_id, p_items, v_notes, 'whatsapp') i;
END;
$$;

REVOKE ALL ON FUNCTION public.store_create_guest_order(text, text, text, jsonb, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.store_create_guest_order(text, text, text, jsonb, text) TO service_role;

-- -----------------------------------------------------------------------------
-- 4. list_pending_web_orders: cuerpo de D1.2 + 'channel' y customer.'source' (misma firma y permisos)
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
             'channel',      w.channel,
             'customer', jsonb_build_object(
                'id',            c.id,
                'name',          coalesce(c.contact_name, c.business_name),
                'business_name', c.business_name,
                'phone',         c.phone,
                'email',         c.email,
                'address',       c.address,
                'department',    c.department,
                'municipality',  c.municipality,
                'source',        c.source),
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
      FROM (SELECT o.id, o.order_number, o.created_at, o.notes, o.subtotal, o.total_amount, o.customer_id, o.channel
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

-- >>> AUTOVERIFICACION

-- -----------------------------------------------------------------------------
-- AUTOVERIFICACION A: catalogo
-- -----------------------------------------------------------------------------
DO $verify_catalog$
DECLARE
  r      record;
  v_n    int;
  v_oid  oid;
  v_owner oid;
BEGIN
  -- ---- store_create_order: UNA sola vez (sin sobrecarga), argumentos exactos, DEFINER + search_path
  SELECT count(*) INTO v_n
    FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
   WHERE ns.nspname = 'public' AND p.proname = 'store_create_order';
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'E1.3 VERIFY FAIL: store_create_order debe existir exactamente una vez, sin sobrecarga (hay %)', v_n;
  END IF;
  SELECT p.oid, p.proowner INTO v_oid, v_owner
    FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
   WHERE ns.nspname = 'public' AND p.proname = 'store_create_order';
  IF pg_get_function_arguments(v_oid) IS DISTINCT FROM 'p_items jsonb, p_notes text DEFAULT NULL::text, p_channel text DEFAULT ''tienda''::text' THEN
    RAISE EXCEPTION 'E1.3 VERIFY FAIL: store_create_order argumentos "%"', pg_get_function_arguments(v_oid);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p
     WHERE p.oid = v_oid
       AND pg_get_function_result(p.oid) = 'TABLE(order_id uuid, order_number text, total numeric)'
       AND p.prosecdef AND p.proconfig IS NOT NULL
       AND EXISTS (SELECT 1 FROM unnest(p.proconfig) c WHERE c ILIKE 'search_path=%public%pg_temp%')
  ) THEN
    RAISE EXCEPTION 'E1.3 VERIFY FAIL: store_create_order no es SECURITY DEFINER con search_path fijo y el RETURNS esperado';
  END IF;
  -- identidad solo por auth.uid(); nunca metadata editable; nada de tenant/customer/seller/price como argumento
  IF EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = v_oid
               AND (p.prosrc ILIKE '%user_metadata%' OR p.prosrc ILIKE '%app_metadata%')) THEN
    RAISE EXCEPTION 'E1.3 VERIFY FAIL: store_create_order lee metadata del JWT; la identidad debe salir de auth.uid()';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = v_oid AND p.prosrc ILIKE '%auth.uid()%') THEN
    RAISE EXCEPTION 'E1.3 VERIFY FAIL: store_create_order no usa auth.uid()';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = v_oid
               AND (p.prosrc ~* 'update\s+(public\.)?products' OR pg_get_function_arguments(p.oid) ~* 'tenant|customer|seller|price')) THEN
    RAISE EXCEPTION 'E1.3 VERIFY FAIL: store_create_order no debe actualizar products ni recibir tenant/cliente/vendedor/precio';
  END IF;
  -- privilegios: authenticated si; anon, service_role y PUBLIC no
  IF NOT has_function_privilege('authenticated', v_oid, 'EXECUTE')
     OR has_function_privilege('anon', v_oid, 'EXECUTE')
     OR has_function_privilege('service_role', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'E1.3 VERIFY FAIL: store_create_order debe ser ejecutable SOLO por authenticated';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_proc p, LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
     WHERE p.oid = v_oid AND a.grantee = 0 AND a.privilege_type = 'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'E1.3 VERIFY FAIL: PUBLIC tiene EXECUTE sobre store_create_order';
  END IF;

  -- ---- store_place_order_internal: DEFINER, SIN EXECUTE para nadie, sin update products, mismo dueño
  SELECT count(*) INTO v_n
    FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
   WHERE ns.nspname = 'public' AND p.proname = 'store_place_order_internal';
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'E1.3 VERIFY FAIL: store_place_order_internal debe existir exactamente una vez (hay %)', v_n;
  END IF;
  SELECT p.oid INTO v_oid
    FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
   WHERE ns.nspname = 'public' AND p.proname = 'store_place_order_internal';
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p
     WHERE p.oid = v_oid
       AND pg_get_function_arguments(p.oid) = 'p_tenant uuid, p_customer uuid, p_items jsonb, p_notes text, p_channel text'
       AND pg_get_function_result(p.oid) = 'TABLE(order_id uuid, order_number text, total numeric)'
       AND p.prosecdef AND p.proconfig IS NOT NULL
       AND EXISTS (SELECT 1 FROM unnest(p.proconfig) c WHERE c ILIKE 'search_path=%public%pg_temp%')
  ) THEN
    RAISE EXCEPTION 'E1.3 VERIFY FAIL: store_place_order_internal debe ser SECURITY DEFINER con search_path fijo y la firma esperada (INVOKER la rompe: el guard D1.5 daria WA005)';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = v_oid AND p.prosrc ~* 'update\s+(public\.)?products') THEN
    RAISE EXCEPTION 'E1.3 VERIFY FAIL: store_place_order_internal no debe actualizar products';
  END IF;
  IF (SELECT p.proowner FROM pg_proc p WHERE p.oid = v_oid) IS DISTINCT FROM v_owner THEN
    RAISE EXCEPTION 'E1.3 VERIFY FAIL: store_place_order_internal y store_create_order deben tener el mismo dueño (el guard D1.5 mira current_user)';
  END IF;
  FOR r IN SELECT unnest(ARRAY['anon', 'authenticated', 'service_role']) AS rolname
  LOOP
    IF has_function_privilege(r.rolname, v_oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'E1.3 VERIFY FAIL: % tiene EXECUTE sobre store_place_order_internal (no debe tenerlo nadie)', r.rolname;
    END IF;
  END LOOP;
  IF EXISTS (
    SELECT 1 FROM pg_proc p, LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
     WHERE p.oid = v_oid AND a.privilege_type = 'EXECUTE' AND a.grantee = 0
  ) THEN
    RAISE EXCEPTION 'E1.3 VERIFY FAIL: PUBLIC tiene EXECUTE sobre store_place_order_internal';
  END IF;

  -- ---- store_create_guest_order: DEFINER, mismo dueño, EXECUTE SOLO service_role, locks en el cuerpo
  SELECT count(*) INTO v_n
    FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
   WHERE ns.nspname = 'public' AND p.proname = 'store_create_guest_order';
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'E1.5 VERIFY FAIL: store_create_guest_order debe existir exactamente una vez (hay %)', v_n;
  END IF;
  SELECT p.oid INTO v_oid
    FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
   WHERE ns.nspname = 'public' AND p.proname = 'store_create_guest_order';
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p
     WHERE p.oid = v_oid
       AND pg_get_function_arguments(p.oid) = 'p_name text, p_phone text, p_address text, p_items jsonb, p_notes text DEFAULT NULL::text'
       AND pg_get_function_result(p.oid) = 'TABLE(order_id uuid, order_number text, total numeric)'
       AND p.prosecdef AND p.proconfig IS NOT NULL
       AND EXISTS (SELECT 1 FROM unnest(p.proconfig) c WHERE c ILIKE 'search_path=%public%pg_temp%')
  ) THEN
    RAISE EXCEPTION 'E1.5 VERIFY FAIL: store_create_guest_order debe ser SECURITY DEFINER con search_path fijo y la firma esperada';
  END IF;
  IF (SELECT p.proowner FROM pg_proc p WHERE p.oid = v_oid) IS DISTINCT FROM v_owner THEN
    RAISE EXCEPTION 'E1.5 VERIFY FAIL: store_create_guest_order debe tener el mismo dueño que store_create_order';
  END IF;
  IF NOT has_function_privilege('service_role', v_oid, 'EXECUTE')
     OR has_function_privilege('anon', v_oid, 'EXECUTE')
     OR has_function_privilege('authenticated', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'E1.5 VERIFY FAIL: store_create_guest_order debe ser ejecutable SOLO por service_role';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_proc p, LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
     WHERE p.oid = v_oid AND a.privilege_type = 'EXECUTE' AND a.grantee = 0
  ) THEN
    RAISE EXCEPTION 'E1.5 VERIFY FAIL: PUBLIC tiene EXECUTE sobre store_create_guest_order';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = v_oid AND p.prosrc ~* 'update\s+(public\.)?products') THEN
    RAISE EXCEPTION 'E1.5 VERIFY FAIL: store_create_guest_order no debe actualizar products';
  END IF;
  -- el invitado serializa por tenant y por telefono (el orden tenant -> telefono evita deadlocks)
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p
     WHERE p.oid = v_oid
       AND p.prosrc ILIKE '%pg_advisory_xact_lock(hashtext(''store_guest_tenant:''%'
       AND p.prosrc ILIKE '%pg_advisory_xact_lock(hashtext(''store_guest_phone:''%'
       AND position('store_guest_tenant:' in p.prosrc) < position('store_guest_phone:' in p.prosrc)
  ) THEN
    RAISE EXCEPTION 'E1.5 VERIFY FAIL: store_create_guest_order debe tomar pg_advisory_xact_lock por tenant y luego por telefono';
  END IF;

  -- ---- list_pending_web_orders sigue igual en firma, DEFINER y privilegios
  SELECT count(*) INTO v_n
    FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
   WHERE ns.nspname = 'public' AND p.proname = 'list_pending_web_orders';
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'E1.7 VERIFY FAIL: list_pending_web_orders debe existir exactamente una vez (hay %)', v_n;
  END IF;
  SELECT p.oid INTO v_oid
    FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
   WHERE ns.nspname = 'public' AND p.proname = 'list_pending_web_orders';
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p
     WHERE p.oid = v_oid AND pg_get_function_arguments(p.oid) = '' AND pg_get_function_result(p.oid) = 'jsonb'
       AND p.prosecdef AND p.provolatile = 's'
       AND EXISTS (SELECT 1 FROM unnest(p.proconfig) c WHERE c ILIKE 'search_path=%public%pg_temp%')
  ) OR NOT has_function_privilege('authenticated', v_oid, 'EXECUTE')
    OR has_function_privilege('anon', v_oid, 'EXECUTE') OR has_function_privilege('service_role', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'E1.7 VERIFY FAIL: list_pending_web_orders cambio de firma/DEFINER/STABLE/privilegios';
  END IF;

  -- ---- ninguna funcion de pedidos nueva ejecutable por anon
  SELECT count(*) INTO v_n
    FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
   WHERE ns.nspname = 'public'
     AND p.proname IN ('store_create_order', 'store_place_order_internal', 'store_create_guest_order', 'list_pending_web_orders')
     AND has_function_privilege('anon', p.oid, 'EXECUTE');
  IF v_n <> 0 THEN
    RAISE EXCEPTION 'E1.3 VERIFY FAIL: % funciones de pedidos ejecutables por anon', v_n;
  END IF;

  -- ---- el guard D1.5 sigue instalado y SIN cambios de dueño/estructura: INVOKER (no DEFINER)
  IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
                  WHERE ns.nspname = 'public' AND p.proname = 'fn_guard_pedido_web_pending' AND NOT p.prosecdef) THEN
    RAISE EXCEPTION 'E1.8 VERIFY FAIL: fn_guard_pedido_web_pending debe seguir instalado e INVOKER (el guard no se toca)';
  END IF;
END
$verify_catalog$;

-- -----------------------------------------------------------------------------
-- AUTOVERIFICACION B: REGRESION C1 (la tabla de casos de C1 sin tocar un solo caso; llamadas de 2 argumentos)
-- -----------------------------------------------------------------------------
DO $verify_regression$
DECLARE
  c_call  CONSTANT text := 'SELECT order_id FROM public.store_create_order(%L::jsonb, %L)';
  c_msg1  CONSTANT text := 'No hay suficiente disponibilidad de ZZ Manzana, probá con una cantidad menor';
  v_fail  text := '';
  v_ready boolean := false;
  v_stamp text := 'zze13-' || substr(gen_random_uuid()::text, 1, 8);
  tA uuid := gen_random_uuid();
  tB uuid := gen_random_uuid();
  uA uuid := gen_random_uuid();   -- cliente feliz (JWT con claims hostiles)
  uV uuid := gen_random_uuid();   -- cliente de validaciones
  uU uuid := gen_random_uuid();   -- email sin confirmar
  uB uuid := gen_random_uuid();   -- cliente del otro tenant
  uN uuid := gen_random_uuid();   -- autenticado sin fila customers
  uI uuid := gen_random_uuid();   -- cliente inactivo
  uD uuid := gen_random_uuid();   -- cliente borrado (soft delete)
  uS uuid;                        -- personal interno (user_profiles)
  cA uuid; cV uuid; cU uuid; cB uuid;
  kG1 text := md5(lower('ZZ Manzana') || '|C1|Q1');
  kG2 text := md5(lower('ZZ Pera') || '|C2|Q1');
  kG3 text := md5(lower('ZZ Agotado') || '|C3|Q1');
  kG4 text := md5(lower('ZZ Retirado') || '|C4|Q1');
  kG5 text := md5(lower('ZZ Gratis') || '|C5|Q1');
  kGB text := md5(lower('ZZ Otro') || '|C9|Q1');
  jA text; jV text; jU text; jB text; jN text; jI text; jD text; jS text;
  c_anon CONSTANT text := '{"role": "anon"}';
  c_nosub CONSTANT text := '{"role": "authenticated"}';
  v_case  record;
  v_oid   uuid;
  v_state text; v_msg text; v_det text; v_hint text;
  v_ok    boolean;
  v_stock numeric;
  v_seq_last bigint; v_seq_called boolean;
  v_seq_now  bigint; v_seq_now_called boolean;
  v_n     int;
  v_big   text;
BEGIN
  BEGIN  -- sub-bloque revertible
    -- ---------------------------------------------------------------- fixtures
    INSERT INTO public.tenants (id, name) VALUES (tA, v_stamp || ' A'), (tB, v_stamp || ' B');
    UPDATE public.tenants SET store_enabled = false WHERE store_enabled;
    UPDATE public.tenants SET store_enabled = true WHERE id = tA;

    -- G1: 5 lotes (vacio mas antiguo, 3 @10, 4 @12, 10 @8 sin entry_date, inactivo 100); total vendible 17
    INSERT INTO public.products (tenant_id, name, brand, caliber, quality, shipment_number, available_quantity, price, status, entry_date, created_at)
    VALUES
      (tA, 'ZZ Manzana',  'ZZ', 'C1', 'Q1', 'ZZ-S01',   0.00, 99.00, 'active',   DATE '2025-12-01', now() - interval '9 days'),
      (tA, 'ZZ Manzana',  'ZZ', 'C1', 'Q1', 'ZZ-S02',   3.00, 10.00, 'active',   DATE '2026-01-01', now() - interval '8 days'),
      (tA, 'ZZ MANZANA',  'ZZ', 'C1', 'Q1', 'ZZ-S03',   4.00, 12.00, 'active',   DATE '2026-02-01', now() - interval '7 days'),
      (tA, 'ZZ Manzana',  'ZZ', 'C1', 'Q1', 'ZZ-S04',  10.00,  8.00, 'active',   NULL,              now() - interval '6 days'),
      (tA, 'ZZ Manzana',  'ZZ', 'C1', 'Q1', 'ZZ-S05', 100.00,  1.00, 'inactive', DATE '2025-11-01', now() - interval '10 days'),
      (tA, 'ZZ Pera',     'ZZ', 'C2', 'Q1', 'ZZ-S06',   2.00,  5.00, 'active',   DATE '2026-01-01', now() - interval '5 days'),
      (tA, 'ZZ Agotado',  'ZZ', 'C3', 'Q1', 'ZZ-S07',   0.00,  4.00, 'active',   DATE '2026-01-01', now() - interval '5 days'),
      (tA, 'ZZ Retirado', 'ZZ', 'C4', 'Q1', 'ZZ-S08',   5.00,  6.00, 'inactive', DATE '2026-01-01', now() - interval '5 days'),
      (tA, 'ZZ Gratis',   'ZZ', 'C5', 'Q1', 'ZZ-S09',   5.00,  0.00, 'active',   DATE '2026-01-01', now() - interval '5 days'),
      (tB, 'ZZ Otro',     'ZZ', 'C9', 'Q1', 'ZZ-S10',  10.00,  7.00, 'active',   DATE '2026-01-01', now() - interval '5 days');

    -- usuarios (con la tienda deshabilitada: handle_new_user no crea customers; igual se limpian)
    UPDATE public.tenants SET store_enabled = false WHERE id = tA;
    BEGIN
      INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, email_confirmed_at)
      VALUES
        (uA, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v_stamp || '-a@test.invalid', '', '{}'::jsonb, '{}'::jsonb, now(), now(), now()),
        (uV, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v_stamp || '-v@test.invalid', '', '{}'::jsonb, '{}'::jsonb, now(), now(), now()),
        (uU, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v_stamp || '-u@test.invalid', '', '{}'::jsonb, '{}'::jsonb, now(), now(), NULL),
        (uB, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v_stamp || '-b@test.invalid', '', '{}'::jsonb, '{}'::jsonb, now(), now(), now()),
        (uN, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v_stamp || '-n@test.invalid', '', '{}'::jsonb, '{}'::jsonb, now(), now(), now()),
        (uI, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v_stamp || '-i@test.invalid', '', '{}'::jsonb, '{}'::jsonb, now(), now(), now()),
        (uD, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v_stamp || '-d@test.invalid', '', '{}'::jsonb, '{}'::jsonb, now(), now(), now());
      v_ready := true;
    EXCEPTION WHEN OTHERS THEN
      RAISE NOTICE 'E1.3 VERIFY: no se pudieron crear fixtures de auth.users (%): se omite el bloque de comportamiento', SQLERRM;
    END;

    IF v_ready THEN
      DELETE FROM public.customers WHERE auth_user_id IN (uA, uV, uU, uB, uN, uI, uD);
      INSERT INTO public.customers (tenant_id, auth_user_id, email, business_name, contact_name, phone, address, department, municipality, status, deleted_at)
      VALUES
        (tA, uA, v_stamp || '-a@test.invalid', 'Cliente A', 'Cliente A', '70000001', 'Calle A 1', 'San Salvador', 'Soyapango', 'activo', NULL),
        (tA, uV, v_stamp || '-v@test.invalid', 'Cliente V', 'Cliente V', '70000002', 'Calle V', 'La Libertad', 'Santa Tecla', 'activo', NULL),
        (tA, uU, v_stamp || '-u@test.invalid', 'Cliente U', 'Cliente U', NULL, NULL, NULL, NULL, 'activo', NULL),
        (tB, uB, v_stamp || '-b@test.invalid', 'Cliente B', 'Cliente B', '70000003', 'Calle B', 'Santa Ana', 'Metapan', 'activo', NULL),
        (tA, uI, v_stamp || '-i@test.invalid', 'Cliente I', 'Cliente I', NULL, NULL, NULL, NULL, 'inactivo', NULL),
        (tA, uD, v_stamp || '-d@test.invalid', 'Cliente D', 'Cliente D', NULL, NULL, NULL, NULL, 'activo', now());
      SELECT id INTO cA FROM public.customers WHERE auth_user_id = uA;
      SELECT id INTO cV FROM public.customers WHERE auth_user_id = uV;
      SELECT id INTO cU FROM public.customers WHERE auth_user_id = uU;
      SELECT id INTO cB FROM public.customers WHERE auth_user_id = uB;

      -- personal interno: un perfil real; si no hay ninguno, se intenta crear uno de fixture
      SELECT p.id INTO uS FROM public.user_profiles p WHERE coalesce(p.is_active, true) ORDER BY p.created_at NULLS LAST LIMIT 1;
      IF uS IS NULL THEN
        BEGIN
          uS := gen_random_uuid();
          INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, email_confirmed_at)
          VALUES (uS, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v_stamp || '-s@test.invalid', '', '{}'::jsonb, '{}'::jsonb, now(), now(), now());
          INSERT INTO public.user_profiles (id, tenant_id, role, full_name, email, is_active)
          VALUES (uS, tA, ARRAY['admin'], 'ZZ Staff', v_stamp || '-s@test.invalid', true);
        EXCEPTION WHEN OTHERS THEN
          uS := NULL;
          RAISE NOTICE 'E1.3 VERIFY: no hay perfiles internos y no se pudo crear uno de fixture (%): se omite el caso de personal', SQLERRM;
        END;
      END IF;

      UPDATE public.tenants SET store_enabled = true WHERE id = tA;

      -- JWT simulados. El cliente feliz lleva claims HOSTILES (tenant ajeno, rol admin, en app y user metadata)
      jA := jsonb_build_object('sub', uA, 'role', 'authenticated',
              'app_metadata',  jsonb_build_object('tenant_id', tB, 'roles', jsonb_build_array('admin')),
              'user_metadata', jsonb_build_object('tenant_id', tB, 'roles', jsonb_build_array('admin')))::text;
      jV := jsonb_build_object('sub', uV, 'role', 'authenticated')::text;
      jU := jsonb_build_object('sub', uU, 'role', 'authenticated')::text;
      jB := jsonb_build_object('sub', uB, 'role', 'authenticated')::text;
      jN := jsonb_build_object('sub', uN, 'role', 'authenticated')::text;
      jI := jsonb_build_object('sub', uI, 'role', 'authenticated')::text;
      jD := jsonb_build_object('sub', uD, 'role', 'authenticated')::text;
      jS := jsonb_build_object('sub', uS, 'role', 'authenticated',
              'app_metadata', jsonb_build_object('tenant_id', tA, 'roles', jsonb_build_array('admin')))::text;

      v_big := (SELECT jsonb_agg(jsonb_build_object('product_key', md5(i::text), 'quantity', 1))::text FROM generate_series(1, 31) i);

      CREATE TEMP TABLE zz_cases (
        ord serial, kind text, label text, claims text, role_ text, stmt text,
        expect text, like_ text, nodigits boolean DEFAULT false, detail_ text
      ) ON COMMIT DROP;

      -- kind: call (store_create_order, espera SQLSTATE o 'OK'), true (consulta bajo rol que debe dar true),
      --       exec (superusuario), assert (superusuario, debe dar true)
      INSERT INTO zz_cases (kind, label, claims, role_, stmt, expect, like_, nodigits, detail_) VALUES
        -- snapshot de secuencia y de stock antes de todo
        ('exec', 'snapshot secuencia', NULL, NULL,
         $q$SELECT set_config('e13.seq_last', last_value::text, true), set_config('e13.seq_called', is_called::text, true) FROM public.order_number_seq$q$, NULL, NULL, false, NULL),

        -- ================= identidad =================
        ('call', 'I1 anon', c_anon, 'anon',
         format(c_call, format('[{"product_key":"%s","quantity":1}]', kG2), NULL), '42501', NULL, false, NULL),
        ('call', 'I2 authenticated sin sub', c_nosub, 'authenticated',
         format(c_call, format('[{"product_key":"%s","quantity":1}]', kG2), NULL), '42501', 'auth_required', false, NULL),
        ('call', 'I4 autenticado sin fila customers', jN, 'authenticated',
         format(c_call, format('[{"product_key":"%s","quantity":1}]', kG2), NULL), 'SW008', 'store_unavailable', false, NULL),
        ('call', 'I5 cliente inactivo', jI, 'authenticated',
         format(c_call, format('[{"product_key":"%s","quantity":1}]', kG2), NULL), 'SW008', 'store_unavailable', false, NULL),
        ('call', 'I6 cliente borrado', jD, 'authenticated',
         format(c_call, format('[{"product_key":"%s","quantity":1}]', kG2), NULL), 'SW008', 'store_unavailable', false, NULL),
        ('call', 'I7 email sin confirmar', jU, 'authenticated',
         format(c_call, format('[{"product_key":"%s","quantity":1}]', kG2), NULL), 'SW007', 'email_unconfirmed', false, NULL),
        ('call', 'I8 cliente de tenant sin tienda (otro tenant)', jB, 'authenticated',
         format(c_call, format('[{"product_key":"%s","quantity":1}]', kG2), NULL), 'SW008', 'store_unavailable', false, NULL);

      IF uS IS NOT NULL THEN
        INSERT INTO zz_cases (kind, label, claims, role_, stmt, expect, like_, nodigits, detail_) VALUES
          ('call', 'I3 personal interno', jS, 'authenticated',
           format(c_call, format('[{"product_key":"%s","quantity":1}]', kG2), NULL), '42501', 'forbidden', false, NULL),
          ('call', 'I3b personal interno: mis pedidos', jS, 'authenticated',
           'SELECT count(*) FROM public.store_list_my_orders()', '42501', 'forbidden', false, NULL),
          ('call', 'I3c personal interno: mi cuenta', jS, 'authenticated',
           'SELECT count(*) FROM public.store_get_my_account()', '42501', 'forbidden', false, NULL);
      END IF;

      INSERT INTO zz_cases (kind, label, claims, role_, stmt, expect, like_, nodigits, detail_) VALUES
        ('call', 'I9 anon: mis pedidos', c_anon, 'anon', 'SELECT count(*) FROM public.store_list_my_orders()', '42501', NULL, false, NULL),
        ('call', 'I10 anon: mi cuenta', c_anon, 'anon', 'SELECT count(*) FROM public.store_get_my_account()', '42501', NULL, false, NULL),

        -- ================= validaciones (cliente de validaciones, no crean pedidos) =================
        ('call', 'V1 carrito vacio', jV, 'authenticated', format(c_call, '[]', NULL), 'SW005', 'invalid_items', false, NULL),
        ('call', 'V2 items no es arreglo', jV, 'authenticated', format(c_call, '{}', NULL), 'SW005', 'invalid_items', false, NULL),
        ('call', 'V3 items NULL', jV, 'authenticated', format(c_call, NULL, NULL), 'SW005', 'invalid_items', false, NULL),
        ('call', 'V4 demasiados items (31)', jV, 'authenticated', format(c_call, v_big, NULL), 'SW004', 'too_many_items', false, NULL),
        ('call', 'V5 cantidad 0', jV, 'authenticated', format(c_call, format('[{"product_key":"%s","quantity":0}]', kG2), NULL), 'SW003', 'invalid_quantity', false, NULL),
        ('call', 'V6 cantidad -1', jV, 'authenticated', format(c_call, format('[{"product_key":"%s","quantity":-1}]', kG2), NULL), 'SW003', 'invalid_quantity', false, NULL),
        ('call', 'V7 cantidad 1.5', jV, 'authenticated', format(c_call, format('[{"product_key":"%s","quantity":1.5}]', kG2), NULL), 'SW003', 'invalid_quantity', false, NULL),
        ('call', 'V8 cantidad como texto', jV, 'authenticated', format(c_call, format('[{"product_key":"%s","quantity":"1"}]', kG2), NULL), 'SW003', 'invalid_quantity', false, NULL),
        ('call', 'V9 cantidad null', jV, 'authenticated', format(c_call, format('[{"product_key":"%s","quantity":null}]', kG2), NULL), 'SW003', 'invalid_quantity', false, NULL),
        ('call', 'V10 sin cantidad', jV, 'authenticated', format(c_call, format('[{"product_key":"%s"}]', kG2), NULL), 'SW003', 'invalid_quantity', false, NULL),
        ('call', 'V11 cantidad sobre el maximo (501)', jV, 'authenticated', format(c_call, format('[{"product_key":"%s","quantity":501}]', kG1), NULL), 'SW003', 'invalid_quantity', false, NULL),
        ('call', 'V12 sin product_key', jV, 'authenticated', format(c_call, '[{"quantity":1}]', NULL), 'SW005', 'invalid_items', false, NULL),
        ('call', 'V13 product_key repetido', jV, 'authenticated', format(c_call, format('[{"product_key":"%1$s","quantity":1},{"product_key":"%1$s","quantity":1}]', kG2), NULL), 'SW005', 'invalid_items', false, NULL),
        ('call', 'V14 elemento que no es objeto', jV, 'authenticated', format(c_call, '[1]', NULL), 'SW005', 'invalid_items', false, NULL),
        ('call', 'V15 product_key inexistente', jV, 'authenticated', format(c_call, format('[{"product_key":"%s","quantity":1}]', md5('no existe')), NULL), 'SW002', 'product_unavailable', false, NULL),
        ('call', 'V16 product_key de otro tenant', jV, 'authenticated', format(c_call, format('[{"product_key":"%s","quantity":1}]', kGB), NULL), 'SW002', 'product_unavailable', false, NULL),
        ('call', 'V17 solo lotes inactivos', jV, 'authenticated', format(c_call, format('[{"product_key":"%s","quantity":1}]', kG4), NULL), 'SW002', 'product_unavailable', false, NULL),
        ('call', 'V18 agotado', jV, 'authenticated', format(c_call, format('[{"product_key":"%s","quantity":1}]', kG3), NULL), 'SW001', 'No hay suficiente disponibilidad de ZZ Agotado, probá con una cantidad menor', true, 'ZZ Agotado'),
        ('call', 'V19 solo lotes sin precio', jV, 'authenticated', format(c_call, format('[{"product_key":"%s","quantity":1}]', kG5), NULL), 'SW001', 'No hay suficiente disponibilidad de ZZ Gratis, probá con una cantidad menor', true, 'ZZ Gratis'),
        ('call', 'V20 stock insuficiente (18 de 17)', jV, 'authenticated', format(c_call, format('[{"product_key":"%s","quantity":18}]', kG1), NULL), 'SW001', c_msg1, true, 'ZZ Manzana'),
        ('call', 'V21 cantidad valida (500) pero sin stock', jV, 'authenticated', format(c_call, format('[{"product_key":"%s","quantity":500}]', kG1), NULL), 'SW001', c_msg1, true, 'ZZ Manzana'),
        ('call', 'V22 mezcla valido + insuficiente: rechaza TODO', jV, 'authenticated',
         format(c_call, format('[{"product_key":"%s","quantity":1},{"product_key":"%s","quantity":18}]', kG2, kG1), NULL), 'SW001', c_msg1, true, 'ZZ Manzana'),

        -- los rechazos no crearon pedidos ni consumieron numeros
        ('assert', 'V23 los rechazos no crearon pedidos', NULL, NULL,
         format($q$SELECT (SELECT count(*) FROM public.orders WHERE tenant_id = %L) = 0$q$, tA), NULL, NULL, false, NULL),
        ('assert', 'V24 los rechazos no consumieron la secuencia de pedidos', NULL, NULL,
         $q$SELECT (SELECT last_value FROM public.order_number_seq) = current_setting('e13.seq_last')::bigint
              AND (SELECT is_called FROM public.order_number_seq) = current_setting('e13.seq_called')::boolean$q$, NULL, NULL, false, NULL),

        -- ================= limite exacto de stock: 17 de 17 (cliente V) =================
        ('call', 'F1 pedido por todo el stock (17 de 17, 3 lotes)', jV, 'authenticated',
         format(c_call, format('[{"product_key":"%s","quantity":17}]', kG1), 'entrega manana'), 'OK', NULL, false, NULL),
        ('assert', 'F1a items 3@10 + 4@12 + 10@8 en 3 lotes distintos, total 158', NULL, NULL,
         format($q$SELECT (SELECT array_agg(oi.quantity::int || '@' || oi.unit_price ORDER BY p.entry_date NULLS LAST, p.created_at)
                             FROM public.order_items oi JOIN public.orders o ON o.id = oi.order_id
                             JOIN public.products p ON p.id = oi.product_id WHERE o.customer_id = %L)
                           = ARRAY['3@10.00','4@12.00','10@8.00']
                    AND (SELECT count(DISTINCT oi.product_id) FROM public.order_items oi JOIN public.orders o ON o.id = oi.order_id WHERE o.customer_id = %L) = 3
                    AND (SELECT o.total_amount FROM public.orders o WHERE o.customer_id = %L) = 158$q$, cV, cV, cV), NULL, NULL, false, NULL),

        -- ================= camino feliz (cliente A, JWT con claims hostiles) =================
        -- H1: 5 de G1 (reparte 3 + 2) + 2 de G2; payload con precio/tenant/cliente/vendedor/lote falsificados
        ('call', 'H1 pedido FIFO 3+2 (lote viejo 3, pedido 5) + otro producto; payload falsificado', jA, 'authenticated',
         format(c_call, format('[{"product_key":"%s","quantity":5,"price":0.01,"unit_price":0.01,"total_price":0.05,"tenant_id":"%s","customer_id":"%s","seller_id":"%s","lot_id":"%s","product_id":"%s"},{"product_key":"%s","quantity":2,"price":0}]',
                kG1, tB, cB, coalesce(uS, uB), uB, uB, kG2), 'pedido de prueba'), 'OK', NULL, false, NULL),
        ('assert', 'H1a pedido con tenant/cliente del servidor, Pending, web, sin vendedor, PED- consecutivo', NULL, NULL,
         format($q$SELECT (SELECT count(*) FROM public.orders WHERE customer_id = %L) = 1
                    AND (SELECT count(*) FROM public.orders WHERE customer_id = %L AND tenant_id = %L AND seller_id IS NULL
                           AND status = 'Pending' AND origin = 'web' AND notes = 'pedido de prueba'
                           AND order_number ~ ('^PED-' || to_char(now() AT TIME ZONE 'UTC', 'YYYYMMDD') || '-[0-9]{4,}$')) = 1
                    AND (SELECT count(*) FROM public.orders WHERE customer_id = %L) = 0$q$, cA, cA, tA, cB), NULL, NULL, false, NULL),
        ('assert', 'H1b FIFO: G1 reparte 3 en el lote mas antiguo y 2 en el siguiente; G2 2@5; precios del servidor', NULL, NULL,
         format($q$SELECT (SELECT array_agg(p.name || ':' || oi.quantity::int || '@' || oi.unit_price || '=' || oi.total_price ORDER BY lower(p.name), p.entry_date NULLS LAST, p.created_at)
                             FROM public.order_items oi JOIN public.orders o ON o.id = oi.order_id
                             JOIN public.products p ON p.id = oi.product_id WHERE o.customer_id = %L)
                           = ARRAY['ZZ Manzana:3@10.00=30.00', 'ZZ MANZANA:2@12.00=24.00', 'ZZ Pera:2@5.00=10.00']$q$, cA), NULL, NULL, false, NULL),
        ('assert', 'H1c total y subtotal calculados en el servidor (64.00), no 0.05', NULL, NULL,
         format($q$SELECT (SELECT total_amount FROM public.orders WHERE customer_id = %L) = 64.00
                    AND (SELECT subtotal FROM public.orders WHERE customer_id = %L) = 64.00
                    AND (SELECT sum(oi.total_price) FROM public.order_items oi JOIN public.orders o ON o.id = oi.order_id WHERE o.customer_id = %L) = 64.00$q$, cA, cA, cA), NULL, NULL, false, NULL),
        ('assert', 'H1d sin descuento de stock (Pending no mueve inventario)', NULL, NULL,
         format($q$SELECT (SELECT array_agg(p.available_quantity ORDER BY lower(p.name), p.entry_date NULLS LAST, p.created_at) FROM public.products p WHERE p.tenant_id = %L)
                           = ARRAY[0.00, 5.00, 100.00, 0.00, 3.00, 4.00, 10.00, 2.00, 5.00]::numeric[]
                    AND (SELECT available_quantity FROM public.products WHERE tenant_id = %L) = 10.00$q$, tA, tB), NULL, NULL, false, NULL),

        -- H2: 9 de G1 (3 + 4 + 2 del lote sin entry_date) con notas de 600 caracteres
        ('call', 'H2 pedido FIFO 3+4+2 en tres lotes, notas largas', jA, 'authenticated',
         format(c_call, format('[{"product_key":"%s","quantity":9}]', kG1), repeat('n', 600)), 'OK', NULL, false, NULL),
        ('assert', 'H2a items 3@10, 4@12, 2@8 y total 94.00; notas truncadas a 500', NULL, NULL,
         format($q$SELECT (SELECT array_agg(oi.quantity::int || '@' || oi.unit_price ORDER BY p.entry_date NULLS LAST, p.created_at)
                             FROM public.order_items oi JOIN public.orders o ON o.id = oi.order_id
                             JOIN public.products p ON p.id = oi.product_id
                            WHERE o.customer_id = %L AND o.total_amount = 94.00)
                           = ARRAY['3@10.00','4@12.00','2@8.00']
                    AND (SELECT length(notes) FROM public.orders WHERE customer_id = %L AND total_amount = 94.00) = 500$q$, cA, cA), NULL, NULL, false, NULL),

        -- H3: 1 de G1 (un solo lote), tercer pendiente
        ('call', 'H3 pedido de 1 unidad (un solo lote)', jA, 'authenticated',
         format(c_call, format('[{"product_key":"%s","quantity":1}]', kG1), NULL), 'OK', NULL, false, NULL),
        ('assert', 'H3a un solo item 1@10 y total 10.00', NULL, NULL,
         format($q$SELECT (SELECT count(*) FROM public.order_items oi JOIN public.orders o ON o.id = oi.order_id
                            WHERE o.customer_id = %L AND o.total_amount = 10.00) = 1$q$, cA), NULL, NULL, false, NULL),

        -- limite de pedidos Pending web por cliente (3)
        ('call', 'L1 cuarto pedido Pending rechazado', jA, 'authenticated',
         format(c_call, format('[{"product_key":"%s","quantity":1}]', kG2), NULL), 'SW006', 'too_many_pending', false, NULL),
        ('assert', 'L1a sigue habiendo 3 pedidos del cliente A', NULL, NULL,
         format($q$SELECT (SELECT count(*) FROM public.orders WHERE customer_id = %L) = 3$q$, cA), NULL, NULL, false, NULL),

        -- numeracion: 4 pedidos creados (V + 3 de A), consecutivos
        ('assert', 'N1 la secuencia avanzo exactamente 4 (un numero por pedido creado) y los numeros son consecutivos', NULL, NULL,
         format($q$SELECT ((SELECT last_value FROM public.order_number_seq) - current_setting('e13.seq_last')::bigint
                           + CASE WHEN current_setting('e13.seq_called')::boolean THEN 0 ELSE 1 END) = 4
                    AND (SELECT max(substr(order_number, 14)::bigint) - min(substr(order_number, 14)::bigint)
                           FROM public.orders WHERE tenant_id = %L) = 3
                    AND (SELECT count(DISTINCT order_number) FROM public.orders WHERE tenant_id = %L) = 4$q$, tA, tA), NULL, NULL, false, NULL),
        ('assert', 'N2 mismo formato que next_order_number (PED-YYYYMMDD-NNNN)', NULL, NULL,
         format($q$SELECT NOT EXISTS (SELECT 1 FROM public.orders WHERE tenant_id = %L
                                       AND order_number !~ ('^PED-' || to_char(now() AT TIME ZONE 'UTC', 'YYYYMMDD') || '-[0-9]{4,}$'))$q$, tA), NULL, NULL, false, NULL),

        -- ================= consultas de lo propio =================
        ('true', 'A1 cliente A: ve exactamente sus 3 pedidos', jA, 'authenticated',
         'SELECT count(*) = 3 FROM public.store_list_my_orders()', 'true', NULL, false, NULL),
        ('true', 'A2 items agrupados por producto (sin lotes) con llaves exactas', jA, 'authenticated',
         $q$SELECT (SELECT jsonb_array_length(items) FROM public.store_list_my_orders() WHERE total_amount = 64.00) = 2
              AND (SELECT array_agg(DISTINCT k ORDER BY k) FROM public.store_list_my_orders() o,
                          LATERAL jsonb_array_elements(o.items) e, LATERAL jsonb_object_keys(e) k)
                  = ARRAY['caliber','name','quality','quantity','total_price','unit_price']$q$, 'true', NULL, false, NULL),
        ('true', 'A3 el grupo G1 del pedido H1 suma 5 unidades y 54.00', jA, 'authenticated',
         $q$SELECT EXISTS (SELECT 1 FROM public.store_list_my_orders() o, LATERAL jsonb_array_elements(o.items) e
                            WHERE o.total_amount = 64.00 AND e ->> 'name' = 'ZZ Manzana'
                              AND (e ->> 'quantity')::int = 5 AND (e ->> 'total_price')::numeric = 54.00)$q$, 'true', NULL, false, NULL),
        ('true', 'A4 cliente V solo ve el suyo (158.00)', jV, 'authenticated',
         'SELECT count(*) = 1 AND bool_and(total_amount = 158.00) FROM public.store_list_my_orders()', 'true', NULL, false, NULL),
        ('true', 'A5 autenticado sin cliente: 0 pedidos y 0 cuentas', jN, 'authenticated',
         'SELECT (SELECT count(*) FROM public.store_list_my_orders()) = 0 AND (SELECT count(*) FROM public.store_get_my_account()) = 0', 'true', NULL, false, NULL),
        ('true', 'A6 mi cuenta: solo la propia', jA, 'authenticated',
         format($q$SELECT count(*) = 1 AND bool_and(contact_name = 'Cliente A' AND phone = '70000001' AND address = 'Calle A 1'
                                                AND department = 'San Salvador' AND municipality = 'Soyapango'
                                                AND email = %L) FROM public.store_get_my_account()$q$, v_stamp || '-a@test.invalid'), 'true', NULL, false, NULL),
        ('true', 'A7 mi cuenta: las columnas son solo las 6 del contrato', jV, 'authenticated',
         $q$SELECT (SELECT array_agg(k ORDER BY k) FROM public.store_get_my_account() a, LATERAL jsonb_object_keys(to_jsonb(a)) k)
                   = ARRAY['address','contact_name','department','email','municipality','phone']$q$, 'true', NULL, false, NULL),

        -- ================= tienda deshabilitada / otro tenant (la tienda pasa a B) =================
        ('exec', 'la tienda pasa del tenant A al B', NULL, NULL,
         format($q$UPDATE public.tenants SET store_enabled = false WHERE store_enabled; UPDATE public.tenants SET store_enabled = true WHERE id = %L$q$, tB), NULL, NULL, false, NULL),
        ('call', 'D1 tienda deshabilitada: el cliente de A es rechazado', jA, 'authenticated',
         format(c_call, format('[{"product_key":"%s","quantity":1}]', kG2), NULL), 'SW008', 'store_unavailable', false, NULL),
        ('call', 'D2 cliente de B con product_key de A: rechazado', jB, 'authenticated',
         format(c_call, format('[{"product_key":"%s","quantity":1}]', kG2), NULL), 'SW002', 'product_unavailable', false, NULL),
        ('call', 'D3 cliente de B con producto de B: OK', jB, 'authenticated',
         format(c_call, format('[{"product_key":"%s","quantity":2,"price":0.01}]', kGB), NULL), 'OK', NULL, false, NULL),
        ('assert', 'D3a pedido en el tenant B, cliente B, total 14.00', NULL, NULL,
         format($q$SELECT (SELECT count(*) FROM public.orders WHERE customer_id = %L AND tenant_id = %L AND total_amount = 14.00
                             AND status = 'Pending' AND origin = 'web' AND seller_id IS NULL) = 1$q$, cB, tB), NULL, NULL, false, NULL),
        ('true', 'D4 cliente B ve solo su pedido', jB, 'authenticated',
         'SELECT count(*) = 1 AND bool_and(total_amount = 14.00) FROM public.store_list_my_orders()', 'true', NULL, false, NULL),
        ('true', 'D5 cliente A conserva su cuenta y sus pedidos aunque la tienda este deshabilitada', jA, 'authenticated',
         'SELECT (SELECT count(*) FROM public.store_list_my_orders()) = 3 AND (SELECT count(*) FROM public.store_get_my_account()) = 1', 'true', NULL, false, NULL),

        -- ================= invariantes finales =================
        ('assert', 'Z1 ningun producto cambio de stock en todo el recorrido', NULL, NULL,
         format($q$SELECT (SELECT sum(available_quantity) FROM public.products WHERE tenant_id = %L) = 129.00
                    AND (SELECT sum(available_quantity) FROM public.products WHERE tenant_id = %L) = 10.00$q$, tA, tB), NULL, NULL, false, NULL),
        ('assert', 'Z2 todos los pedidos de la prueba son web, Pending y sin vendedor', NULL, NULL,
         format($q$SELECT NOT EXISTS (SELECT 1 FROM public.orders WHERE tenant_id IN (%L, %L)
                                       AND (origin <> 'web' OR status <> 'Pending' OR seller_id IS NOT NULL))$q$, tA, tB), NULL, NULL, false, NULL);

      -- ---------------------------------------------------------------- ejecucion
      FOR v_case IN SELECT * FROM zz_cases ORDER BY ord LOOP
        v_state := NULL; v_msg := NULL; v_det := NULL; v_hint := NULL; v_ok := NULL;

        IF v_case.kind = 'exec' THEN
          EXECUTE v_case.stmt;
          CONTINUE;
        END IF;

        IF v_case.kind = 'assert' THEN
          EXECUTE v_case.stmt INTO v_ok;
          IF v_ok IS DISTINCT FROM true THEN
            v_fail := v_fail || format(E'\n - %s', v_case.label);
          END IF;
          CONTINUE;
        END IF;

        PERFORM set_config('request.jwt.claims', v_case.claims, true);
        EXECUTE format('SET LOCAL ROLE %I', v_case.role_);
        BEGIN
          IF v_case.kind = 'true' THEN
            EXECUTE v_case.stmt INTO v_ok;
            v_state := CASE WHEN v_ok IS NOT DISTINCT FROM true THEN 'true' ELSE 'false' END;
          ELSE
            EXECUTE v_case.stmt INTO v_oid;
            v_state := 'OK';
          END IF;
        EXCEPTION WHEN OTHERS THEN
          GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT,
                                  v_det = PG_EXCEPTION_DETAIL, v_hint = PG_EXCEPTION_HINT;
        END;
        RESET ROLE;

        IF v_state IS DISTINCT FROM v_case.expect THEN
          v_fail := v_fail || format(E'\n - %s: resultado %s | %s (esperado %s)', v_case.label, v_state, coalesce(v_msg, ''), v_case.expect);
        ELSIF v_case.like_ IS NOT NULL AND v_msg IS DISTINCT FROM v_case.like_ THEN
          v_fail := v_fail || format(E'\n - %s: mensaje "%s" (esperado "%s")', v_case.label, v_msg, v_case.like_);
        END IF;
        IF v_case.nodigits AND (coalesce(v_msg, '') ~ '[0-9]' OR coalesce(v_det, '') ~ '[0-9]' OR coalesce(v_hint, '') <> '') THEN
          v_fail := v_fail || format(E'\n - %s: el rechazo revela cantidades (mensaje "%s", detalle "%s", hint "%s")', v_case.label, v_msg, v_det, v_hint);
        END IF;
        IF v_case.detail_ IS NOT NULL AND v_det IS DISTINCT FROM v_case.detail_ THEN
          v_fail := v_fail || format(E'\n - %s: detalle "%s" (esperado solo el nombre "%s")', v_case.label, v_det, v_case.detail_);
        END IF;
      END LOOP;

      -- la secuencia de pedidos se restaura SOLO si nadie mas la uso mientras corria la prueba
      -- (comparar-y-restaurar: sin condicion podria duplicar numeros de un pedido real concurrente)
      SELECT count(*) INTO v_n FROM public.orders WHERE tenant_id IN (tA, tB);
      SELECT last_value, is_called INTO v_seq_now, v_seq_now_called FROM public.order_number_seq;
      v_seq_last := current_setting('e13.seq_last')::bigint;
      v_seq_called := current_setting('e13.seq_called')::boolean;
      IF v_seq_now = v_seq_last + v_n - (CASE WHEN v_seq_called THEN 0 ELSE 1 END) AND v_seq_now_called THEN
        PERFORM setval('public.order_number_seq', v_seq_last, v_seq_called);
      ELSE
        RAISE NOTICE 'E1.3 VERIFY: la secuencia de pedidos avanzo por otra sesion durante la prueba (% -> %); no se restaura (queda un hueco de % numero/s)', v_seq_last, v_seq_now, v_n;
      END IF;
    END IF;

    RAISE EXCEPTION 'e13_sentinel' USING ERRCODE = 'ZZ001';
  EXCEPTION WHEN SQLSTATE 'ZZ001' THEN
    NULL;  -- esperado: fixtures, GUCs y rol deshechos
  END;

  PERFORM set_config('request.jwt.claims', '', true);

  IF v_fail <> '' THEN
    RAISE EXCEPTION E'E1.3 VERIFY FAIL (comportamiento):%', v_fail;
  END IF;
END
$verify_regression$;

-- -----------------------------------------------------------------------------
-- AUTOVERIFICACION C: comportamiento nuevo (canal, invitado, equivalencia, guard D1.5, aprobar/rechazar,
-- bandeja, techos, locks). JWT simulados + SET LOCAL ROLE; todo se deshace (centinela ZZ001).
-- -----------------------------------------------------------------------------
DO $verify_e1b$
DECLARE
  c_anon CONSTANT text := '{"role": "anon"}';
  c_svc  CONSTANT text := '{"role": "service_role"}';
  c_msg1 CONSTANT text := 'No hay suficiente disponibilidad de ZZ Manzana, probá con una cantidad menor';
  v_ready boolean := false;
  v_stamp text := 'zze1b-' || substr(gen_random_uuid()::text, 1, 8);
  tA uuid := gen_random_uuid();
  tB uuid := gen_random_uuid();
  uAdm uuid := gen_random_uuid();   -- admin tenant A (aprobador)
  uAcc uuid := gen_random_uuid();   -- cliente con cuenta (tienda)
  cAcc uuid; cCap uuid; cInt uuid; cG uuid;
  kG1 text := md5(lower('ZZ Manzana') || '|C1|Q1');
  kG2 text := md5(lower('ZZ Pera') || '|C2|Q1');
  kG3 text := md5(lower('ZZ Agotado') || '|C3|Q1');
  kGB text := md5(lower('ZZ Otro') || '|C9|Q1');
  jAdm text; jAcc text;
  o_acc1 uuid; o_acc2 uuid; o_acc3 uuid;
  o_g1 uuid; o_g2 uuid; o_g3 uuid; o_eq uuid;
  v_s text;
  v_seq text;
  v_md5 text;
  v_md5b text;
  v_n int;
  v_k int;
  v_recent int;
  v_open int;
  v_seq_last bigint; v_seq_called boolean;
  v_seq_now bigint; v_seq_now_called boolean;
  v_txt text;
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

    -- sentencia de la RPC de invitado
    CREATE FUNCTION pg_temp.gs(p_name text, p_phone text, p_addr text, p_items text, p_notes text DEFAULT NULL) RETURNS text LANGUAGE sql AS $zz$
      SELECT format('SELECT order_id FROM public.store_create_guest_order(%L, %L, %L, %L::jsonb, %L)', p_name, p_phone, p_addr, p_items, p_notes)
    $zz$;
    -- carrito de un solo producto
    CREATE FUNCTION pg_temp.it(p_key text, p_qty numeric) RETURNS text LANGUAGE sql AS $zz$
      SELECT format('[{"product_key":"%s","quantity":%s}]', p_key, p_qty)
    $zz$;
    -- estado de la secuencia de pedidos (los rechazos no deben tocarla)
    CREATE FUNCTION pg_temp.zz_seq() RETURNS text LANGUAGE sql AS $zz$
      SELECT last_value::text || ':' || is_called::text FROM public.order_number_seq
    $zz$;

    -- ---------------------------------------------------------------- fixtures
    UPDATE public.tenants SET store_enabled = false WHERE store_enabled;   -- handle_new_user no crea customers
    INSERT INTO public.tenants (id, name) VALUES (tA, v_stamp || ' A'), (tB, v_stamp || ' B');

    BEGIN
      INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, email_confirmed_at)
      SELECT x.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v_stamp || '-' || x.tag || '@test.invalid',
             '', '{}'::jsonb, '{}'::jsonb, now(), now(), now()
        FROM (VALUES (uAdm, 'adm'), (uAcc, 'acc')) AS x(id, tag);
      INSERT INTO public.user_profiles (id, tenant_id, role, full_name, email, is_active)
      VALUES (uAdm, tA, ARRAY['admin'], 'ZZ Admin', v_stamp || '-adm@test.invalid', true);
      v_ready := true;
    EXCEPTION WHEN OTHERS THEN
      RAISE NOTICE 'E1 VERIFY: no se pudieron crear fixtures de usuarios (%): se omite el bloque de comportamiento nuevo', SQLERRM;
    END;

    IF v_ready THEN
      INSERT INTO public.permission_matrix (tenant_id, role_name, resource, can_view, can_create, can_edit, can_delete, can_export, can_approve, view_scope, edit_scope, delete_scope)
      VALUES (tA, 'admin', 'pedidos', true, true, true, true, true, true, 'all', 'all', 'all')
      ON CONFLICT (tenant_id, role_name, resource) DO UPDATE SET
        can_view = EXCLUDED.can_view, can_create = EXCLUDED.can_create, can_edit = EXCLUDED.can_edit,
        can_delete = EXCLUDED.can_delete, can_export = EXCLUDED.can_export, can_approve = EXCLUDED.can_approve,
        view_scope = EXCLUDED.view_scope, edit_scope = EXCLUDED.edit_scope, delete_scope = EXCLUDED.delete_scope;

      -- lotes (los de C1): Manzana 3@10 + 4@12 + 10@8 (total vendible 17), Pera 2, Agotado 0, otro tenant
      INSERT INTO public.products (tenant_id, name, brand, caliber, quality, shipment_number, available_quantity, price, status, entry_date, created_at)
      VALUES
        (tA, 'ZZ Manzana',  'ZZ', 'C1', 'Q1', 'ZZ-S01',   0.00, 99.00, 'active',   DATE '2025-12-01', now() - interval '9 days'),
        (tA, 'ZZ Manzana',  'ZZ', 'C1', 'Q1', 'ZZ-S02',   3.00, 10.00, 'active',   DATE '2026-01-01', now() - interval '8 days'),
        (tA, 'ZZ MANZANA',  'ZZ', 'C1', 'Q1', 'ZZ-S03',   4.00, 12.00, 'active',   DATE '2026-02-01', now() - interval '7 days'),
        (tA, 'ZZ Manzana',  'ZZ', 'C1', 'Q1', 'ZZ-S04',  10.00,  8.00, 'active',   NULL,              now() - interval '6 days'),
        (tA, 'ZZ Manzana',  'ZZ', 'C1', 'Q1', 'ZZ-S05', 100.00,  1.00, 'inactive', DATE '2025-11-01', now() - interval '10 days'),
        (tA, 'ZZ Pera',     'ZZ', 'C2', 'Q1', 'ZZ-S06',   2.00,  5.00, 'active',   DATE '2026-01-01', now() - interval '5 days'),
        (tA, 'ZZ Agotado',  'ZZ', 'C3', 'Q1', 'ZZ-S07',   0.00,  4.00, 'active',   DATE '2026-01-01', now() - interval '5 days'),
        (tB, 'ZZ Otro',     'ZZ', 'C9', 'Q1', 'ZZ-S10',  10.00,  7.00, 'active',   DATE '2026-01-01', now() - interval '5 days');

      -- cliente con cuenta (telefono 7000-0001), cliente interno sin cuenta (6222-3333), cliente "cupo" del techo
      INSERT INTO public.customers (tenant_id, auth_user_id, email, business_name, contact_name, phone, address, department, municipality, status)
      VALUES (tA, uAcc, v_stamp || '-acc@test.invalid', 'Cliente Cuenta', 'Cliente Cuenta', '70000001', 'Calle Cuenta 1', 'San Salvador', 'Soyapango', 'activo');
      INSERT INTO public.customers (tenant_id, business_name, contact_name, phone, address, status)
      VALUES (tA, 'Cliente Interno', 'Cliente Interno', '6222-3333', 'Calle Interna 5', 'activo');
      SELECT id INTO cAcc FROM public.customers WHERE auth_user_id = uAcc;
      SELECT id INTO cInt FROM public.customers WHERE tenant_id = tA AND business_name = 'Cliente Interno';

      UPDATE public.tenants SET store_enabled = true WHERE id = tA;

      jAdm := jsonb_build_object('sub', uAdm, 'role', 'authenticated', 'app_metadata', jsonb_build_object('tenant_id', tA, 'roles', jsonb_build_array('admin')))::text;
      jAcc := jsonb_build_object('sub', uAcc, 'role', 'authenticated',
                'app_metadata',  jsonb_build_object('tenant_id', tB, 'roles', jsonb_build_array('admin')),
                'user_metadata', jsonb_build_object('tenant_id', tB, 'roles', jsonb_build_array('admin')))::text;

      SELECT last_value, is_called INTO v_seq_last, v_seq_called FROM public.order_number_seq;

      -- ================================================================ E1.3: canal de store_create_order (cuenta)
      v_s := pg_temp.zz_try(jAcc, 'authenticated', format('SELECT order_id FROM public.store_create_order(%L::jsonb)', pg_temp.it(kG1, 9)));
      PERFORM pg_temp.zz_ex('CH1 llamada de 1 argumento (items): OK', v_s, 'OK');
      SELECT o.id INTO o_acc1 FROM public.orders o WHERE o.customer_id = cAcc ORDER BY o.order_number DESC LIMIT 1;
      PERFORM pg_temp.zz_chk('CH1a channel por defecto = tienda, origin web, Pending, sin vendedor',
        (SELECT o.channel = 'tienda' AND o.origin = 'web' AND o.status = 'Pending' AND o.seller_id IS NULL AND o.total_amount = 94.00
           FROM public.orders o WHERE o.id = o_acc1));

      v_seq := pg_temp.zz_seq();
      PERFORM pg_temp.zz_ex('CH3 canal invalido "x" => SW009',
        pg_temp.zz_try(jAcc, 'authenticated', format('SELECT order_id FROM public.store_create_order(%L::jsonb, NULL, %L)', pg_temp.it(kG2, 1), 'x')), 'SW009', 'invalid_channel');
      PERFORM pg_temp.zz_ex('CH3b canal invalido vacio => SW009',
        pg_temp.zz_try(jAcc, 'authenticated', format('SELECT order_id FROM public.store_create_order(%L::jsonb, NULL, %L)', pg_temp.it(kG2, 1), '')), 'SW009');
      PERFORM pg_temp.zz_ex('CH3c canal invalido "WhatsApp" (mayuscula) => SW009',
        pg_temp.zz_try(jAcc, 'authenticated', format('SELECT order_id FROM public.store_create_order(%L::jsonb, NULL, %L)', pg_temp.it(kG2, 1), 'WhatsApp')), 'SW009');
      PERFORM pg_temp.zz_chk('CH3d SW009 sin pedido y sin consumir secuencia',
        (SELECT count(*) = 1 FROM public.orders WHERE customer_id = cAcc) AND pg_temp.zz_seq() = v_seq);

      v_s := pg_temp.zz_try(jAcc, 'authenticated', format('SELECT order_id FROM public.store_create_order(%L::jsonb, NULL, NULL)', pg_temp.it(kG2, 1)));
      PERFORM pg_temp.zz_ex('CH4 canal NULL se trata como tienda', v_s, 'OK');
      SELECT o.id INTO o_acc2 FROM public.orders o WHERE o.customer_id = cAcc ORDER BY o.order_number DESC LIMIT 1;
      PERFORM pg_temp.zz_chk('CH4a channel = tienda', (SELECT channel = 'tienda' FROM public.orders WHERE id = o_acc2));

      v_s := pg_temp.zz_try(jAcc, 'authenticated', format('SELECT order_id FROM public.store_create_order(p_items => %L::jsonb, p_channel => %L)', pg_temp.it(kG2, 1), 'whatsapp'));
      PERFORM pg_temp.zz_ex('CH2 p_channel => whatsapp (argumento con nombre)', v_s, 'OK');
      SELECT o.id INTO o_acc3 FROM public.orders o WHERE o.customer_id = cAcc ORDER BY o.order_number DESC LIMIT 1;
      PERFORM pg_temp.zz_chk('CH2a channel = whatsapp, origin web, Pending, sin vendedor',
        (SELECT channel = 'whatsapp' AND origin = 'web' AND status = 'Pending' AND seller_id IS NULL FROM public.orders WHERE id = o_acc3));

      PERFORM pg_temp.zz_ex('CH5 el tope de 3 Pending cuenta todos los canales: el 4.o (whatsapp) => SW006',
        pg_temp.zz_try(jAcc, 'authenticated', format('SELECT order_id FROM public.store_create_order(%L::jsonb, NULL, %L)', pg_temp.it(kG2, 1), 'whatsapp')), 'SW006', 'too_many_pending');

      -- ================================================================ E1.5/E1.6: invitado
      -- G1: alta
      v_s := pg_temp.zz_try(c_svc, 'service_role', pg_temp.gs('Ana Pérez', '7777-7777', 'Col. Escalon, calle 3', pg_temp.it(kG1, 2), 'sin cebolla'));
      PERFORM pg_temp.zz_ex('G1 alta de invitado (como service_role)', v_s, 'OK');
      SELECT c.id INTO cG FROM public.customers c WHERE c.tenant_id = tA AND c.phone = '50377777777';
      SELECT o.id INTO o_g1 FROM public.orders o WHERE o.customer_id = cG ORDER BY o.order_number DESC LIMIT 1;
      PERFORM pg_temp.zz_chk('G1a invitado: source whatsapp, sin cuenta, telefono canonico, datos del pedido, activo',
        (SELECT count(*) = 1 AND bool_and(source = 'whatsapp' AND auth_user_id IS NULL AND phone = '50377777777'
                  AND contact_name = 'Ana Pérez' AND business_name = 'Ana Pérez' AND address = 'Col. Escalon, calle 3'
                  AND status = 'activo' AND deleted_at IS NULL)
           FROM public.customers WHERE tenant_id = tA AND phone = '50377777777'));
      PERFORM pg_temp.zz_chk('G1b pedido: whatsapp, web, Pending, sin vendedor, notas, 2@10 = 20.00, numero PED-',
        (SELECT o.channel = 'whatsapp' AND o.origin = 'web' AND o.status = 'Pending' AND o.seller_id IS NULL
                AND o.notes = 'sin cebolla' AND o.total_amount = 20.00 AND o.subtotal = 20.00
                AND o.order_number ~ ('^PED-' || to_char(now() AT TIME ZONE 'UTC', 'YYYYMMDD') || '-[0-9]{4,}$')
                AND (SELECT count(*) = 1 AND bool_and(oi.quantity = 2 AND oi.unit_price = 10.00 AND oi.total_price = 20.00)
                       FROM public.order_items oi WHERE oi.order_id = o.id)
           FROM public.orders o WHERE o.id = o_g1));
      PERFORM pg_temp.zz_chk('G1c el pedido de invitado no descuenta stock (Pending)',
        (SELECT available_quantity FROM public.products WHERE tenant_id = tA AND shipment_number = 'ZZ-S02') = 3.00);

      -- G2: vuelve con otro formato de telefono, mismos datos: se reutiliza y no hay prefijo en notas
      v_s := pg_temp.zz_try(c_svc, 'service_role', pg_temp.gs('Ana Pérez', '+503 7777 7777', 'Col. Escalon, calle 3', pg_temp.it(kG2, 1), NULL));
      PERFORM pg_temp.zz_ex('G2 reuso por telefono en otro formato', v_s, 'OK');
      SELECT o.id INTO o_g2 FROM public.orders o WHERE o.customer_id = cG ORDER BY o.order_number DESC LIMIT 1;
      PERFORM pg_temp.zz_chk('G2a sigue habiendo UN invitado con ese telefono y 2 pedidos suyos',
        (SELECT count(*) = 1 FROM public.customers WHERE tenant_id = tA AND normalize_sv_phone(phone) = '50377777777' AND source = 'whatsapp')
        AND (SELECT count(*) = 2 FROM public.orders WHERE customer_id = cG));
      PERFORM pg_temp.zz_chk('G2b sin cambios de datos => notas sin prefijo (NULL)', (SELECT notes IS NULL FROM public.orders WHERE id = o_g2));

      -- G3: vuelve con OTRO nombre y direccion: la fila queda intacta; los datos van en las notas del pedido
      SELECT md5(c::text) INTO v_md5 FROM public.customers c WHERE c.id = cG;
      v_s := pg_temp.zz_try(c_svc, 'service_role', pg_temp.gs('Otra Persona', '(503) 77777777', 'Otra direccion 99', pg_temp.it(kG2, 1), 'tocar timbre'));
      PERFORM pg_temp.zz_ex('G3 reuso con nombre/direccion distintos', v_s, 'OK');
      SELECT o.id INTO o_g3 FROM public.orders o WHERE o.customer_id = cG ORDER BY o.order_number DESC LIMIT 1;
      SELECT md5(c::text) INTO v_md5b FROM public.customers c WHERE c.id = cG;
      PERFORM pg_temp.zz_chk('G3a la fila del invitado NO se modifico (md5 antes/despues)', v_md5 = v_md5b);
      PERFORM pg_temp.zz_chk('G3b notas con prefijo [Datos de este pedido] + nombre + direccion + notas del cliente',
        (SELECT notes = '[Datos de este pedido] Nombre: Otra Persona Dirección: Otra direccion 99 tocar timbre' FROM public.orders WHERE id = o_g3));

      -- G4: cuarto Pending del mismo telefono
      v_seq := pg_temp.zz_seq();
      v_s := pg_temp.zz_try(c_svc, 'service_role', pg_temp.gs('Ana Pérez', '7777 7777', 'Col. Escalon, calle 3', pg_temp.it(kG2, 1), NULL));
      PERFORM pg_temp.zz_ex('G4 4.o Pending del mismo telefono => SG004', v_s, 'SG004', 'too_many_pending');
      PERFORM pg_temp.zz_chk('G4a sin pedido nuevo (3), fila intacta y sin consumir secuencia',
        (SELECT count(*) = 3 FROM public.orders WHERE customer_id = cG)
        AND (SELECT md5(c::text) FROM public.customers c WHERE c.id = cG) = v_md5 AND pg_temp.zz_seq() = v_seq);

      -- G5: validaciones de nombre, telefono y direccion (sin pedido, sin invitado huerfano, sin secuencia)
      v_seq := pg_temp.zz_seq();
      SELECT count(*) INTO v_n FROM public.customers WHERE tenant_id = tA AND source = 'whatsapp';
      PERFORM pg_temp.zz_ex('V1 nombre de 1 caracter => SG001', pg_temp.zz_try(c_svc, 'service_role', pg_temp.gs('A', '6555-4444', 'Calle Valida 123', pg_temp.it(kG2, 1))), 'SG001', 'invalid_name');
      PERFORM pg_temp.zz_ex('V2 nombre en blanco => SG001', pg_temp.zz_try(c_svc, 'service_role', pg_temp.gs('    ', '6555-4444', 'Calle Valida 123', pg_temp.it(kG2, 1))), 'SG001');
      PERFORM pg_temp.zz_ex('V3 nombre NULL => SG001', pg_temp.zz_try(c_svc, 'service_role', pg_temp.gs(NULL, '6555-4444', 'Calle Valida 123', pg_temp.it(kG2, 1))), 'SG001');
      PERFORM pg_temp.zz_ex('V4 nombre solo de caracteres de control => SG001', pg_temp.zz_try(c_svc, 'service_role', pg_temp.gs(E'\x01\x02\x03\x07', '6555-4444', 'Calle Valida 123', pg_temp.it(kG2, 1))), 'SG001');
      PERFORM pg_temp.zz_ex('V5 nombre de 121 caracteres => SG001', pg_temp.zz_try(c_svc, 'service_role', pg_temp.gs(repeat('n', 121), '6555-4444', 'Calle Valida 123', pg_temp.it(kG2, 1))), 'SG001');
      PERFORM pg_temp.zz_ex('V6 telefono "123" => SG002', pg_temp.zz_try(c_svc, 'service_role', pg_temp.gs('Nombre Valido', '123', 'Calle Valida 123', pg_temp.it(kG2, 1))), 'SG002', 'invalid_phone');
      PERFORM pg_temp.zz_ex('V7 telefono que empieza con 5 => SG002', pg_temp.zz_try(c_svc, 'service_role', pg_temp.gs('Nombre Valido', '5777-7777', 'Calle Valida 123', pg_temp.it(kG2, 1))), 'SG002');
      PERFORM pg_temp.zz_ex('V8 telefono NULL => SG002', pg_temp.zz_try(c_svc, 'service_role', pg_temp.gs('Nombre Valido', NULL, 'Calle Valida 123', pg_temp.it(kG2, 1))), 'SG002');
      PERFORM pg_temp.zz_ex('V9 telefono con letras => SG002', pg_temp.zz_try(c_svc, 'service_role', pg_temp.gs('Nombre Valido', 'abc', 'Calle Valida 123', pg_temp.it(kG2, 1))), 'SG002');
      PERFORM pg_temp.zz_ex('V10 direccion corta => SG003', pg_temp.zz_try(c_svc, 'service_role', pg_temp.gs('Nombre Valido', '6555-4444', 'abc', pg_temp.it(kG2, 1))), 'SG003', 'invalid_address');
      PERFORM pg_temp.zz_ex('V11 direccion NULL => SG003', pg_temp.zz_try(c_svc, 'service_role', pg_temp.gs('Nombre Valido', '6555-4444', NULL, pg_temp.it(kG2, 1))), 'SG003');
      PERFORM pg_temp.zz_ex('V12 direccion en blanco => SG003', pg_temp.zz_try(c_svc, 'service_role', pg_temp.gs('Nombre Valido', '6555-4444', '     ', pg_temp.it(kG2, 1))), 'SG003');
      PERFORM pg_temp.zz_ex('V13 direccion de 301 caracteres => SG003', pg_temp.zz_try(c_svc, 'service_role', pg_temp.gs('Nombre Valido', '6555-4444', repeat('d', 301), pg_temp.it(kG2, 1))), 'SG003');
      PERFORM pg_temp.zz_ex('V14 precedencia: todo invalido => SG001', pg_temp.zz_try(c_svc, 'service_role', pg_temp.gs('A', '1', 'x', pg_temp.it(kG2, 1))), 'SG001');
      PERFORM pg_temp.zz_ex('V15 precedencia: nombre ok, telefono y direccion invalidos => SG002', pg_temp.zz_try(c_svc, 'service_role', pg_temp.gs('Nombre Valido', '1', 'x', pg_temp.it(kG2, 1))), 'SG002');
      -- items (con un telefono NUEVO: el rechazo no debe dejar un invitado huerfano)
      PERFORM pg_temp.zz_ex('V16 carrito vacio => SW005', pg_temp.zz_try(c_svc, 'service_role', pg_temp.gs('Nombre Valido', '6555-4444', 'Calle Valida 123', '[]')), 'SW005');
      PERFORM pg_temp.zz_ex('V17 items no es arreglo => SW005', pg_temp.zz_try(c_svc, 'service_role', pg_temp.gs('Nombre Valido', '6555-4444', 'Calle Valida 123', '{}')), 'SW005');
      PERFORM pg_temp.zz_ex('V18 cantidad 0 => SW003', pg_temp.zz_try(c_svc, 'service_role', pg_temp.gs('Nombre Valido', '6555-4444', 'Calle Valida 123', pg_temp.it(kG2, 0))), 'SW003');
      PERFORM pg_temp.zz_ex('V19 cantidad 501 => SW003', pg_temp.zz_try(c_svc, 'service_role', pg_temp.gs('Nombre Valido', '6555-4444', 'Calle Valida 123', pg_temp.it(kG1, 501))), 'SW003');
      PERFORM pg_temp.zz_ex('V20 producto inexistente => SW002', pg_temp.zz_try(c_svc, 'service_role', pg_temp.gs('Nombre Valido', '6555-4444', 'Calle Valida 123', pg_temp.it(md5('no existe'), 1))), 'SW002');
      PERFORM pg_temp.zz_ex('V21 producto de otro tenant => SW002', pg_temp.zz_try(c_svc, 'service_role', pg_temp.gs('Nombre Valido', '6555-4444', 'Calle Valida 123', pg_temp.it(kGB, 1))), 'SW002');
      v_s := pg_temp.zz_try(c_svc, 'service_role', pg_temp.gs('Nombre Valido', '6555-4444', 'Calle Valida 123', pg_temp.it(kG1, 18)));
      PERFORM pg_temp.zz_ex('V22 stock insuficiente (18 de 17): mensaje generico', v_s, 'SW001', c_msg1);
      PERFORM pg_temp.zz_chk('V22a SW001 sin digitos en el mensaje', split_part(v_s, '|', 2) !~ '[0-9]');
      v_s := pg_temp.zz_try(c_svc, 'service_role', pg_temp.gs('Nombre Valido', '6555-4444', 'Calle Valida 123', pg_temp.it(kG3, 1)));
      PERFORM pg_temp.zz_ex('V23 agotado: mensaje generico', v_s, 'SW001', 'No hay suficiente disponibilidad de ZZ Agotado, probá con una cantidad menor');
      PERFORM pg_temp.zz_chk('V24 los rechazos no dejaron invitados huerfanos, pedidos ni consumieron secuencia',
        (SELECT count(*) = v_n FROM public.customers WHERE tenant_id = tA AND source = 'whatsapp')
        AND NOT EXISTS (SELECT 1 FROM public.customers WHERE tenant_id = tA AND phone = '50365554444')
        AND pg_temp.zz_seq() = v_seq);

      -- G6: invitado bloqueado por el staff (inactivo) => SW008
      v_s := pg_temp.zz_try(c_svc, 'service_role', pg_temp.gs('Inactivo Uno', '6111-2222', 'Calle inactiva 1', pg_temp.it(kG2, 1)));
      PERFORM pg_temp.zz_ex('G6 alta del invitado a bloquear', v_s, 'OK');
      UPDATE public.customers SET status = 'inactivo' WHERE tenant_id = tA AND phone = '50361112222';
      v_seq := pg_temp.zz_seq();
      PERFORM pg_temp.zz_ex('G6a invitado inactivo => SW008', pg_temp.zz_try(c_svc, 'service_role', pg_temp.gs('Inactivo Uno', '6111 2222', 'Calle inactiva 1', pg_temp.it(kG2, 1))), 'SW008', 'store_unavailable');
      PERFORM pg_temp.zz_chk('G6b sin pedido nuevo ni secuencia consumida',
        (SELECT count(*) = 1 FROM public.orders o JOIN public.customers c ON c.id = o.customer_id WHERE c.phone = '50361112222') AND pg_temp.zz_seq() = v_seq);

      -- G7: el telefono es de un cliente CON CUENTA => invitado aparte, la cuenta intacta
      SELECT md5(c::text) INTO v_md5 FROM public.customers c WHERE c.id = cAcc;
      v_s := pg_temp.zz_try(c_svc, 'service_role', pg_temp.gs('Clon Cuenta', '7000 0001', 'Direccion clon 12', pg_temp.it(kG2, 1)));
      PERFORM pg_temp.zz_ex('G7 telefono de un cliente con cuenta', v_s, 'OK');
      SELECT md5(c::text) INTO v_md5b FROM public.customers c WHERE c.id = cAcc;
      PERFORM pg_temp.zz_chk('G7a la cuenta quedo INTACTA (md5 antes/despues)', v_md5 = v_md5b);
      PERFORM pg_temp.zz_chk('G7b invitado aparte: 2 clientes con ese telefono, el de la cuenta sin source ni pedidos nuevos',
        (SELECT count(*) = 2 FROM public.customers WHERE tenant_id = tA AND normalize_sv_phone(phone) = '50370000001')
        AND (SELECT source IS NULL AND auth_user_id = uAcc FROM public.customers WHERE id = cAcc)
        AND (SELECT count(*) = 3 FROM public.orders WHERE customer_id = cAcc)
        AND (SELECT count(*) = 1 FROM public.orders o JOIN public.customers c ON c.id = o.customer_id
              WHERE c.tenant_id = tA AND c.source = 'whatsapp' AND c.auth_user_id IS NULL AND c.phone = '50370000001'));

      -- G7c: el telefono es de un cliente INTERNO sin cuenta => invitado aparte, el interno intacto
      SELECT md5(c::text) INTO v_md5 FROM public.customers c WHERE c.id = cInt;
      v_s := pg_temp.zz_try(c_svc, 'service_role', pg_temp.gs('Clon Interno', '6222 3333', 'Direccion interna 12', pg_temp.it(kG2, 1)));
      PERFORM pg_temp.zz_ex('G7c telefono de un cliente interno', v_s, 'OK');
      SELECT md5(c::text) INTO v_md5b FROM public.customers c WHERE c.id = cInt;
      PERFORM pg_temp.zz_chk('G7d el cliente interno quedo INTACTO y no recibio pedidos',
        v_md5 = v_md5b AND (SELECT count(*) = 0 FROM public.orders WHERE customer_id = cInt)
        AND (SELECT count(*) = 1 FROM public.customers WHERE tenant_id = tA AND source = 'whatsapp' AND phone = '50362223333'));

      -- G8: tienda deshabilitada / tenant inactivo => SW008
      v_seq := pg_temp.zz_seq();
      UPDATE public.tenants SET store_enabled = false WHERE id = tA;
      PERFORM pg_temp.zz_ex('G8 tienda deshabilitada => SW008', pg_temp.zz_try(c_svc, 'service_role', pg_temp.gs('Nombre Valido', '6444-5555', 'Calle Valida 123', pg_temp.it(kG2, 1))), 'SW008', 'store_unavailable');
      UPDATE public.tenants SET store_enabled = true, is_active = false WHERE id = tA;
      PERFORM pg_temp.zz_ex('G8a tenant inactivo => SW008', pg_temp.zz_try(c_svc, 'service_role', pg_temp.gs('Nombre Valido', '6444-5555', 'Calle Valida 123', pg_temp.it(kG2, 1))), 'SW008');
      UPDATE public.tenants SET is_active = true WHERE id = tA;
      PERFORM pg_temp.zz_chk('G8b sin invitado ni secuencia consumida',
        NOT EXISTS (SELECT 1 FROM public.customers WHERE tenant_id = tA AND phone = '50364445555') AND pg_temp.zz_seq() = v_seq);

      -- G9: privilegios: anon y authenticated no ejecutan ni la RPC de invitado ni la interna
      PERFORM pg_temp.zz_ex('X1 anon no ejecuta la RPC de invitado', pg_temp.zz_try(c_anon, 'anon', pg_temp.gs('Nombre Valido', '6444-5555', 'Calle Valida 123', pg_temp.it(kG2, 1))), '42501');
      PERFORM pg_temp.zz_ex('X2 authenticated (cliente con cuenta) no ejecuta la RPC de invitado', pg_temp.zz_try(jAcc, 'authenticated', pg_temp.gs('Nombre Valido', '6444-5555', 'Calle Valida 123', pg_temp.it(kG2, 1))), '42501');
      PERFORM pg_temp.zz_ex('X3 authenticated (admin) no ejecuta la RPC de invitado', pg_temp.zz_try(jAdm, 'authenticated', pg_temp.gs('Nombre Valido', '6444-5555', 'Calle Valida 123', pg_temp.it(kG2, 1))), '42501');
      PERFORM pg_temp.zz_ex('X4 anon no ejecuta la funcion interna',
        pg_temp.zz_try(c_anon, 'anon', format('SELECT * FROM public.store_place_order_internal(%L, %L, %L::jsonb, NULL, %L)', tA, cAcc, pg_temp.it(kG2, 1), 'tienda')), '42501');
      PERFORM pg_temp.zz_ex('X5 authenticated no ejecuta la funcion interna',
        pg_temp.zz_try(jAcc, 'authenticated', format('SELECT * FROM public.store_place_order_internal(%L, %L, %L::jsonb, NULL, %L)', tA, cAcc, pg_temp.it(kG2, 1), 'tienda')), '42501');
      PERFORM pg_temp.zz_ex('X6 service_role no ejecuta la funcion interna',
        pg_temp.zz_try(c_svc, 'service_role', format('SELECT * FROM public.store_place_order_internal(%L, %L, %L::jsonb, NULL, %L)', tA, cAcc, pg_temp.it(kG2, 1), 'tienda')), '42501');
      PERFORM pg_temp.zz_ex('X7 service_role no ejecuta store_create_order (solo authenticated)',
        pg_temp.zz_try(c_svc, 'service_role', format('SELECT * FROM public.store_create_order(%L::jsonb)', pg_temp.it(kG2, 1))), '42501');
      PERFORM pg_temp.zz_ex('X8 el service_role tampoco ve la bandeja (list_pending_web_orders)',
        pg_temp.zz_try(c_svc, 'service_role', 'SELECT public.list_pending_web_orders()'), '42501');

      -- ================================================================ E1.8: equivalencia cuenta / invitado
      v_s := pg_temp.zz_try(c_svc, 'service_role', pg_temp.gs('Equivalencia Uno', '6000-1000', 'Calle equivalencia 7', pg_temp.it(kG1, 9)));
      PERFORM pg_temp.zz_ex('EQ0 el mismo carrito (9 Manzana) por invitado', v_s, 'OK');
      SELECT o.id INTO o_eq FROM public.orders o JOIN public.customers c ON c.id = o.customer_id WHERE c.phone = '50360001000' AND c.tenant_id = tA;
      PERFORM pg_temp.zz_chk('EQ1 mismas lineas (producto, cantidad, precio unitario) y mismo total (94.00) por cuenta y por invitado',
        (SELECT array_agg(oi.product_id::text || ':' || oi.quantity || '@' || oi.unit_price ORDER BY oi.product_id) FROM public.order_items oi WHERE oi.order_id = o_acc1)
          IS NOT DISTINCT FROM
        (SELECT array_agg(oi.product_id::text || ':' || oi.quantity || '@' || oi.unit_price ORDER BY oi.product_id) FROM public.order_items oi WHERE oi.order_id = o_eq)
        AND (SELECT array_length(array_agg(oi.product_id), 1) = 3 FROM public.order_items oi WHERE oi.order_id = o_eq)
        AND (SELECT total_amount = 94.00 AND subtotal = 94.00 FROM public.orders WHERE id = o_eq)
        AND (SELECT total_amount = 94.00 FROM public.orders WHERE id = o_acc1));

      -- ================================================================ E1.8: guard D1.5 con el pedido de invitado
      PERFORM pg_temp.zz_ex('GD1 UPDATE directo del pedido de invitado como service_role => WA005',
        pg_temp.zz_try(c_svc, 'service_role', format($q$UPDATE public.orders SET notes = 'hack' WHERE id = %L$q$, o_g1)), 'WA005');
      v_s := pg_temp.zz_try(jAcc, 'authenticated', format($q$UPDATE public.orders SET notes = 'hack' WHERE id = %L$q$, o_g1));
      PERFORM pg_temp.zz_chk('GD2 UPDATE directo como authenticated: bloqueado (WA005), 0 filas por RLS o sin privilegio (' || v_s || ')',
        split_part(v_s, '|', 1) IN ('OK', 'WA005', '42501'));
      PERFORM pg_temp.zz_ex('GD3 DELETE directo del pedido de invitado como service_role => WA005',
        pg_temp.zz_try(c_svc, 'service_role', format($q$DELETE FROM public.orders WHERE id = %L$q$, o_g1)), 'WA005');
      PERFORM pg_temp.zz_ex('GD4 INSERT directo de un web Pending como service_role sigue bloqueado => WA005',
        pg_temp.zz_try(c_svc, 'service_role', format($q$INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, origin, channel, subtotal, total_amount)
                                                      VALUES (%L, %L, %L, NULL, 'Pending', 'web', 'whatsapp', 1, 1)$q$, tA, v_stamp || '-direct', cG)), 'WA005');
      PERFORM pg_temp.zz_chk('GD5 el pedido de invitado quedo intacto tras los ataques',
        (SELECT notes = 'sin cebolla' AND status = 'Pending' FROM public.orders WHERE id = o_g1)
        AND NOT EXISTS (SELECT 1 FROM public.orders WHERE order_number = v_stamp || '-direct'));

      -- ================================================================ E1.7: bandeja
      v_s := pg_temp.zz_q(jAdm, 'authenticated', $q$
        WITH l AS (SELECT e FROM jsonb_array_elements(public.list_pending_web_orders()) e)
        SELECT ((SELECT count(*) FROM l WHERE e ->> 'channel' = 'whatsapp' AND e -> 'customer' ->> 'source' = 'whatsapp') >= 3
            AND (SELECT count(*) FROM l WHERE e ->> 'channel' = 'tienda' AND jsonb_typeof(e -> 'customer' -> 'source') = 'null') >= 1
            AND (SELECT array_agg(DISTINCT k ORDER BY k) FROM l, LATERAL jsonb_object_keys(e) k)
                = ARRAY['channel','created_at','customer','id','items','notes','order_number','subtotal','total_amount']
            AND (SELECT array_agg(DISTINCT k ORDER BY k) FROM l, LATERAL jsonb_object_keys(e -> 'customer') k)
                = ARRAY['address','business_name','department','email','id','municipality','name','phone','source']
            AND (SELECT array_agg(DISTINCT k ORDER BY k) FROM l, LATERAL jsonb_array_elements(e -> 'items') it, LATERAL jsonb_object_keys(it) k)
                = ARRAY['available_quantity','caliber','id','lot','name','product_id','quality','quantity','total_price','unit_price'])::text
      $q$);
      PERFORM pg_temp.zz_chk('BA1 list_pending_web_orders: invitado => channel/source whatsapp; cuenta => channel tienda y source nulo; llaves previas intactas (' || coalesce(v_s, 'NULL') || ')',
        v_s = 'true');
      PERFORM pg_temp.zz_chk('BA2 la bandeja muestra nombre, telefono y direccion del invitado',
        pg_temp.zz_q(jAdm, 'authenticated', format($q$SELECT (SELECT e FROM jsonb_array_elements(public.list_pending_web_orders()) e WHERE e ->> 'id' = %L) -> 'customer' ->> 'phone' || '|' ||
                      ((SELECT e FROM jsonb_array_elements(public.list_pending_web_orders()) e WHERE e ->> 'id' = %L) -> 'customer' ->> 'address')$q$, o_g1, o_g1))
        = '50377777777|Col. Escalon, calle 3');

      -- ================================================================ E1.8: aprobar y rechazar pedidos de invitado
      v_s := pg_temp.zz_try(jAdm, 'authenticated', format('SELECT public.approve_web_order(%L)', o_g1));
      PERFORM pg_temp.zz_ex('AP1 approve_web_order aprueba el pedido de invitado', v_s, 'OK');
      PERFORM pg_temp.zz_chk('AP1a Approved por el admin y el stock se descuento UNA vez (3 - 2 = 1)',
        (SELECT status = 'Approved' AND seller_id = uAdm FROM public.orders WHERE id = o_g1)
        AND (SELECT available_quantity = 1.00 FROM public.products WHERE tenant_id = tA AND shipment_number = 'ZZ-S02'));
      PERFORM pg_temp.zz_ex('AP2 aprobar dos veces => WA001',
        pg_temp.zz_try(jAdm, 'authenticated', format('SELECT public.approve_web_order(%L)', o_g1)), 'WA001');
      PERFORM pg_temp.zz_chk('AP2a el stock sigue en 1 (no se descuenta dos veces)',
        (SELECT available_quantity = 1.00 FROM public.products WHERE tenant_id = tA AND shipment_number = 'ZZ-S02'));
      v_s := pg_temp.zz_try(jAdm, 'authenticated', format('SELECT public.reject_web_order(%L, %L)', o_g3, 'sin stock'));
      PERFORM pg_temp.zz_ex('RJ1 reject_web_order rechaza el pedido de invitado', v_s, 'OK');
      PERFORM pg_temp.zz_chk('RJ1a Cancelled con motivo y el stock del lote de Pera no cambio',
        (SELECT status = 'Cancelled' AND rejection_reason = 'sin stock' FROM public.orders WHERE id = o_g3)
        AND (SELECT available_quantity = 2.00 FROM public.products WHERE tenant_id = tA AND shipment_number = 'ZZ-S06'));
      PERFORM pg_temp.zz_chk('AP3 aprobado y rechazado salen de la bandeja',
        pg_temp.zz_q(jAdm, 'authenticated', format($q$SELECT NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.list_pending_web_orders()) e WHERE e ->> 'id' IN (%L, %L))$q$, o_g1, o_g3)) = 'true');

      -- ================================================================ E1.5: locks adquiridos (pg_locks, misma transaccion)
      SELECT count(*) INTO v_n FROM pg_locks l
       WHERE l.locktype = 'advisory' AND l.pid = pg_backend_pid() AND l.granted
         AND ((l.classid::bigint << 32) | l.objid::bigint) = hashtext('store_guest_tenant:' || tA::text)::bigint;
      SELECT count(*) INTO v_k FROM pg_locks l
       WHERE l.locktype = 'advisory' AND l.pid = pg_backend_pid() AND l.granted
         AND ((l.classid::bigint << 32) | l.objid::bigint) = hashtext('store_guest_phone:' || tA::text || ':50377777777')::bigint;
      PERFORM pg_temp.zz_chk('LK1 el invitado tomo el advisory lock del TENANT', v_n = 1);
      PERFORM pg_temp.zz_chk('LK2 el invitado tomo el advisory lock del TELEFONO normalizado', v_k = 1);

      -- ================================================================ E1.5: techos por tenant (al final: ensucian el tenant)
      -- 6a. por hora: se rellena hasta 19 pedidos de invitados en los ultimos 60 min (justo bajo el techo de 20)
      INSERT INTO public.customers (tenant_id, business_name, contact_name, phone, address, status, source)
      VALUES (tA, 'Invitado cupo', 'Invitado cupo', '50360009999', 'Direccion cupo 1', 'activo', 'whatsapp');
      SELECT id INTO cCap FROM public.customers WHERE tenant_id = tA AND phone = '50360009999';
      SELECT count(*) INTO v_recent FROM public.orders o JOIN public.customers c ON c.id = o.customer_id
       WHERE o.tenant_id = tA AND o.channel = 'whatsapp' AND c.source = 'whatsapp' AND o.created_at > now() - interval '60 minutes';
      IF v_recent > 19 THEN
        INSERT INTO zz_fail VALUES ('techo: el fixture ya supera 19 pedidos recientes (' || v_recent || ')');
      ELSE
        INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, origin, channel, subtotal, total_amount, created_at)
        SELECT tA, v_stamp || '-h' || g, cCap, NULL, 'Cancelled', 'web', 'whatsapp', 1, 1, now()
          FROM generate_series(1, 19 - v_recent) g;
      END IF;
      v_s := pg_temp.zz_try(c_svc, 'service_role', pg_temp.gs('Techo Uno', '6333-0001', 'Calle techo 1', pg_temp.it(kG2, 1)));
      PERFORM pg_temp.zz_ex('TC1 con 19 pedidos en la ultima hora el 20.o entra', v_s, 'OK');
      v_seq := pg_temp.zz_seq();
      v_s := pg_temp.zz_try(c_svc, 'service_role', pg_temp.gs('Techo Dos', '6333-0002', 'Calle techo 2', pg_temp.it(kG2, 1)));
      PERFORM pg_temp.zz_ex('TC2 con 20 pedidos en la ultima hora el 21.o => SG005', v_s, 'SG005', 'guest_rate_limited');
      PERFORM pg_temp.zz_chk('TC2a SG005 sin invitado nuevo ni secuencia consumida',
        NOT EXISTS (SELECT 1 FROM public.customers WHERE tenant_id = tA AND phone = '50363330002') AND pg_temp.zz_seq() = v_seq);
      -- los 19 del fixture salen de la ventana de 60 min: ya no cuentan
      UPDATE public.orders SET created_at = now() - interval '3 hours' WHERE tenant_id = tA AND order_number LIKE v_stamp || '-h%';   -- solo los Cancelled del fixture (el guard D1.5 no deja tocar web Pending)
      v_s := pg_temp.zz_try(c_svc, 'service_role', pg_temp.gs('Techo Dos', '6333-0002', 'Calle techo 2', pg_temp.it(kG2, 1)));
      PERFORM pg_temp.zz_ex('TC3 fuera de la ventana de 60 min el pedido entra de nuevo', v_s, 'OK');

      -- 6b. Pending abiertos de invitados: se rellena hasta 59 (justo bajo el techo de 60), con fecha vieja
      SELECT count(*) INTO v_open FROM public.orders o JOIN public.customers c ON c.id = o.customer_id
       WHERE o.tenant_id = tA AND o.channel = 'whatsapp' AND o.origin = 'web' AND o.status = 'Pending' AND c.source = 'whatsapp';
      IF v_open > 59 THEN
        INSERT INTO zz_fail VALUES ('techo: el fixture ya supera 59 Pending abiertos (' || v_open || ')');
      ELSE
        INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, origin, channel, subtotal, total_amount, created_at)
        SELECT tA, v_stamp || '-o' || g, cCap, NULL, 'Pending', 'web', 'whatsapp', 1, 1, now() - interval '3 hours'
          FROM generate_series(1, 59 - v_open) g;
      END IF;
      v_s := pg_temp.zz_try(c_svc, 'service_role', pg_temp.gs('Abierto Uno', '6333-0003', 'Calle abierta 1', pg_temp.it(kG2, 1)));
      PERFORM pg_temp.zz_ex('TC4 con 59 Pending abiertos el 60.o entra', v_s, 'OK');
      v_seq := pg_temp.zz_seq();
      v_s := pg_temp.zz_try(c_svc, 'service_role', pg_temp.gs('Abierto Dos', '6333-0004', 'Calle abierta 2', pg_temp.it(kG2, 1)));
      PERFORM pg_temp.zz_ex('TC5 con 60 Pending abiertos el 61.o => SG005', v_s, 'SG005', 'guest_rate_limited');
      PERFORM pg_temp.zz_chk('TC5a SG005 sin invitado nuevo ni secuencia consumida',
        NOT EXISTS (SELECT 1 FROM public.customers WHERE tenant_id = tA AND phone = '50363330004') AND pg_temp.zz_seq() = v_seq);

      -- ================================================================ invariantes finales
      PERFORM pg_temp.zz_chk('Z1 todo pedido de invitado es web (nunca interno) y los Pending no tienen vendedor',
        NOT EXISTS (SELECT 1 FROM public.orders o JOIN public.customers c ON c.id = o.customer_id
                     WHERE c.source = 'whatsapp' AND (o.origin <> 'web' OR o.channel <> 'whatsapp' OR (o.status = 'Pending' AND o.seller_id IS NOT NULL))));
      PERFORM pg_temp.zz_chk('Z2 ningun pedido de invitado cuelga de un cliente con cuenta ni interno',
        NOT EXISTS (SELECT 1 FROM public.orders o JOIN public.customers c ON c.id = o.customer_id
                     WHERE o.channel = 'whatsapp' AND o.tenant_id = tA AND c.source IS DISTINCT FROM 'whatsapp' AND o.id <> o_acc3));
      PERFORM pg_temp.zz_chk('Z3 stock: solo el pedido aprobado descontó (Manzana S02 = 1, S03 = 4, S04 = 10; Pera = 2)',
        (SELECT array_agg(available_quantity ORDER BY shipment_number) FROM public.products WHERE tenant_id = tA AND shipment_number IN ('ZZ-S02', 'ZZ-S03', 'ZZ-S04', 'ZZ-S06'))
          = ARRAY[1.00, 4.00, 10.00, 2.00]::numeric[]);

      -- ================================================================ resultado y secuencia
      SELECT count(*) INTO v_n FROM public.orders WHERE tenant_id IN (tA, tB) AND order_number LIKE 'PED-%';
      SELECT last_value, is_called INTO v_seq_now, v_seq_now_called FROM public.order_number_seq;
      PERFORM pg_temp.zz_chk('N1 la secuencia avanzo exactamente un numero por pedido creado por las RPC (' || v_n || ')',
        v_seq_now - v_seq_last + CASE WHEN v_seq_called THEN 0 ELSE 1 END = v_n
        AND (SELECT count(DISTINCT order_number) = v_n FROM public.orders WHERE tenant_id IN (tA, tB) AND order_number LIKE 'PED-%'));

      -- la secuencia se restaura SOLO si nadie mas la uso mientras corria la prueba (comparar-y-restaurar, patron C1)
      IF v_seq_now = v_seq_last + v_n - (CASE WHEN v_seq_called THEN 0 ELSE 1 END) AND v_seq_now_called THEN
        PERFORM setval('public.order_number_seq', v_seq_last, v_seq_called);
      ELSE
        RAISE NOTICE 'E1 VERIFY: la secuencia de pedidos avanzo por otra sesion durante la prueba (% -> %); no se restaura', v_seq_last, v_seq_now;
      END IF;

      SELECT count(*), string_agg(msg, E'\n - ' ORDER BY msg) INTO v_n, v_txt FROM zz_fail;
      IF v_n > 0 THEN
        RAISE EXCEPTION 'E1 VERIFY FAIL (comportamiento nuevo): % caso(s)%', v_n, E'\n - ' || v_txt;
      END IF;
    END IF;

    RAISE EXCEPTION 'e1b_sentinel' USING ERRCODE = 'ZZ001';
  EXCEPTION WHEN SQLSTATE 'ZZ001' THEN
    NULL;  -- esperado: fixtures, GUCs y rol deshechos
  END;

  PERFORM set_config('request.jwt.claims', '', true);
END
$verify_e1b$;

COMMIT;
