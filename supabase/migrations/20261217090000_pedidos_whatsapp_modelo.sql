-- =============================================================================
-- F4 / E1a - Modelo de datos de pedidos por WhatsApp (change: tienda-web-clientes, Batch E)
--
-- QUE HACE
--   * normalize_sv_phone(text) -> text   formato canonico 503XXXXXXXX (8 digitos SV que empiezan con 2, 6 o 7;
--     prefijo 503 opcional; se ignoran separadores). NULL si no es un telefono valido. IMMUTABLE (la usa un indice).
--   * orders.channel text NOT NULL DEFAULT 'tienda'  ('tienda' | 'whatsapp'); origin sigue en 'web'.
--     orders_channel_check, orders_channel_web_chk (whatsapp solo con origin='web'), idx_orders_whatsapp_created.
--   * customers.source text NULL ('whatsapp' = invitado; NULL = cualquier otro cliente).
--     customers_source_check, customers_guest_no_account_chk (un invitado nunca tiene cuenta),
--     indice unico parcial uq_customers_guest_phone (tenant_id, normalize_sv_phone(phone)).
--   * tenants.store_whatsapp text NULL  + CHECK '^503[267][0-9]{7}$' (NULL pasa).
--   * store_get_public_config(p_tenant_id)  RETURNS TABLE(whatsapp_number)  anon + authenticated; solo el tenant
--     con tienda habilitada y activa; cualquier otro => 0 filas.
--   * get_store_whatsapp() / set_store_whatsapp(text): SOLO admin real del tenant del llamador
--     (assert_internal_user() + 'admin' = ANY(get_auth_roles())). Vacio o NULL borra; invalido => SC001.
--
-- NO TOCA: el guard D1.5 (fn_guard_pedido_web_pending), D1/D2, ni RLS. Las columnas son nullable o con default
--   constante: ADD COLUMN solo cambia metadata.
--
-- AUTOVERIFICACION (cualquier fallo => RAISE EXCEPTION => rollback total)
--   A. catalogo: columnas, defaults, constraints, indice unico parcial, funciones DEFINER + search_path, GRANTs exactos
--   B. comportamiento (JWT simulados + SET LOCAL ROLE dentro de un sub-bloque con centinela ZZ001, fixtures zz*):
--      fixtures del normalizador (literal compartido con vitest), unicidad de invitados, CHECKs, config publica,
--      set/get_store_whatsapp por rol, filtro source IS NULL
--
-- Rollback: supabase/rollback/20261217090000_pedidos_whatsapp_modelo.down.sql (despues del down de E1b)
-- =============================================================================

BEGIN;

-- >>> IMPLEMENTACION

-- -----------------------------------------------------------------------------
-- 1. normalize_sv_phone (pura, inmutable; PUBLIC conserva EXECUTE: la necesita el indice)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.normalize_sv_phone(p text)
RETURNS text
LANGUAGE sql
IMMUTABLE
STRICT
PARALLEL SAFE
SET search_path = pg_catalog
AS $$
  SELECT CASE WHEN d ~ '^[267][0-9]{7}$' THEN '503' || d END
    FROM (SELECT CASE WHEN length(x) = 11 AND left(x, 3) = '503' THEN substr(x, 4) ELSE x END AS d
            FROM (SELECT regexp_replace(p, '[^0-9]', '', 'g') AS x) s0) s1
$$;

-- -----------------------------------------------------------------------------
-- 2. orders.channel
-- -----------------------------------------------------------------------------
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS channel text NOT NULL DEFAULT 'tienda';

ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS orders_channel_check;
ALTER TABLE public.orders ADD CONSTRAINT orders_channel_check CHECK (channel IN ('tienda', 'whatsapp'));

ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS orders_channel_web_chk;
ALTER TABLE public.orders ADD CONSTRAINT orders_channel_web_chk CHECK (channel <> 'whatsapp' OR origin = 'web');

CREATE INDEX IF NOT EXISTS idx_orders_whatsapp_created
  ON public.orders (tenant_id, created_at) WHERE channel = 'whatsapp';

-- -----------------------------------------------------------------------------
-- 3. customers.source + indice unico de invitados
-- -----------------------------------------------------------------------------
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS source text NULL;

ALTER TABLE public.customers DROP CONSTRAINT IF EXISTS customers_source_check;
ALTER TABLE public.customers ADD CONSTRAINT customers_source_check CHECK (source IN ('whatsapp'));

ALTER TABLE public.customers DROP CONSTRAINT IF EXISTS customers_guest_no_account_chk;
ALTER TABLE public.customers ADD CONSTRAINT customers_guest_no_account_chk
  CHECK (source IS DISTINCT FROM 'whatsapp' OR auth_user_id IS NULL);

CREATE UNIQUE INDEX IF NOT EXISTS uq_customers_guest_phone
  ON public.customers (tenant_id, public.normalize_sv_phone(phone))
  WHERE source = 'whatsapp' AND deleted_at IS NULL;

-- -----------------------------------------------------------------------------
-- 4. tenants.store_whatsapp
-- -----------------------------------------------------------------------------
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS store_whatsapp text NULL;

ALTER TABLE public.tenants DROP CONSTRAINT IF EXISTS tenants_store_whatsapp_chk;
ALTER TABLE public.tenants ADD CONSTRAINT tenants_store_whatsapp_chk CHECK (store_whatsapp ~ '^503[267][0-9]{7}$');

-- -----------------------------------------------------------------------------
-- 5. store_get_public_config (anon): solo el tenant con tienda, solo el numero
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.store_get_public_config(p_tenant_id uuid)
RETURNS TABLE(whatsapp_number text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
#variable_conflict use_column
BEGIN
  RETURN QUERY
  SELECT t.store_whatsapp
    FROM public.tenants t
   WHERE t.id = p_tenant_id
     AND t.store_enabled
     AND coalesce(t.is_active, true);
END;
$$;

REVOKE ALL ON FUNCTION public.store_get_public_config(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.store_get_public_config(uuid) TO anon, authenticated;

-- -----------------------------------------------------------------------------
-- 6. get_store_whatsapp / set_store_whatsapp (solo admin real del tenant del llamador)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_store_whatsapp()
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  v_tenant uuid;
  v_number text;
BEGIN
  v_tenant := public.assert_internal_user();
  IF NOT ('admin' = ANY (public.get_auth_roles())) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  SELECT t.store_whatsapp INTO v_number FROM public.tenants t WHERE t.id = v_tenant;
  RETURN v_number;
END;
$$;

REVOKE ALL ON FUNCTION public.get_store_whatsapp() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_store_whatsapp() TO authenticated;

CREATE OR REPLACE FUNCTION public.set_store_whatsapp(p_number text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  v_tenant uuid;
  v_in     text;
  v_norm   text;
BEGIN
  v_tenant := public.assert_internal_user();
  IF NOT ('admin' = ANY (public.get_auth_roles())) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  v_in := btrim(coalesce(p_number, ''), E' \t\r\n');
  IF v_in = '' THEN
    UPDATE public.tenants SET store_whatsapp = NULL WHERE id = v_tenant;
    RETURN NULL;
  END IF;

  v_norm := public.normalize_sv_phone(v_in);
  IF v_norm IS NULL THEN
    RAISE EXCEPTION 'invalid_whatsapp' USING ERRCODE = 'SC001';
  END IF;

  UPDATE public.tenants SET store_whatsapp = v_norm WHERE id = v_tenant;
  RETURN v_norm;
END;
$$;

REVOKE ALL ON FUNCTION public.set_store_whatsapp(text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.set_store_whatsapp(text) TO authenticated;

-- >>> AUTOVERIFICACION

-- -----------------------------------------------------------------------------
-- AUTOVERIFICACION A: catalogo
-- -----------------------------------------------------------------------------
DO $verify_catalog$
DECLARE
  r   record;
  v_n int;
BEGIN
  -- columnas y defaults
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'channel'
                    AND data_type = 'text' AND is_nullable = 'NO' AND column_default = '''tienda''::text') THEN
    RAISE EXCEPTION 'E1.1 VERIFY FAIL: orders.channel text NOT NULL DEFAULT ''tienda'' no existe';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'customers' AND column_name = 'source'
                    AND data_type = 'text' AND is_nullable = 'YES' AND column_default IS NULL) THEN
    RAISE EXCEPTION 'E1.1 VERIFY FAIL: customers.source text NULL (sin default) no existe';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'tenants' AND column_name = 'store_whatsapp'
                    AND data_type = 'text' AND is_nullable = 'YES' AND column_default IS NULL) THEN
    RAISE EXCEPTION 'E1.1 VERIFY FAIL: tenants.store_whatsapp text NULL no existe';
  END IF;

  -- constraints (definicion exacta)
  FOR r IN SELECT * FROM (VALUES
      ('orders',    'orders_channel_check',          'CHECK ((channel = ANY (ARRAY[''tienda''::text, ''whatsapp''::text])))'),
      ('orders',    'orders_channel_web_chk',        'CHECK (((channel <> ''whatsapp''::text) OR (origin = ''web''::text)))'),
      ('customers', 'customers_source_check',        'CHECK ((source = ''whatsapp''::text))'),
      ('customers', 'customers_guest_no_account_chk','CHECK (((source IS DISTINCT FROM ''whatsapp''::text) OR (auth_user_id IS NULL)))'),
      ('tenants',   'tenants_store_whatsapp_chk',    'CHECK ((store_whatsapp ~ ''^503[267][0-9]{7}$''::text))')
    ) AS t(tbl, cname, cdef)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint c
                    WHERE c.conrelid = ('public.' || r.tbl)::regclass AND c.conname = r.cname
                      AND pg_get_constraintdef(c.oid) = r.cdef) THEN
      RAISE EXCEPTION 'E1.1 VERIFY FAIL: constraint % de % ausente o con otra definicion (%)', r.cname, r.tbl,
        (SELECT pg_get_constraintdef(c.oid) FROM pg_constraint c WHERE c.conrelid = ('public.' || r.tbl)::regclass AND c.conname = r.cname);
    END IF;
  END LOOP;

  -- indices: unico parcial por expresion con su predicado; parcial de pedidos whatsapp
  IF NOT EXISTS (
    SELECT 1 FROM pg_index i JOIN pg_class ic ON ic.oid = i.indexrelid
     WHERE ic.relname = 'uq_customers_guest_phone' AND i.indrelid = 'public.customers'::regclass
       AND i.indisunique AND i.indpred IS NOT NULL
       AND pg_get_indexdef(i.indexrelid) ILIKE '%(tenant_id, normalize_sv_phone(phone))%'
       AND pg_get_indexdef(i.indexrelid) ILIKE '%source = ''whatsapp''%'
       AND pg_get_indexdef(i.indexrelid) ILIKE '%deleted_at IS NULL%'
  ) THEN
    RAISE EXCEPTION 'E1.1 VERIFY FAIL: uq_customers_guest_phone ausente, no unico o sin su predicado parcial';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_index i JOIN pg_class ic ON ic.oid = i.indexrelid
     WHERE ic.relname = 'idx_orders_whatsapp_created' AND i.indrelid = 'public.orders'::regclass
       AND NOT i.indisunique AND i.indpred IS NOT NULL
       AND pg_get_indexdef(i.indexrelid) ILIKE '%(tenant_id, created_at)%'
       AND pg_get_indexdef(i.indexrelid) ILIKE '%channel = ''whatsapp''%'
  ) THEN
    RAISE EXCEPTION 'E1.1 VERIFY FAIL: idx_orders_whatsapp_created ausente o sin predicado parcial';
  END IF;

  -- normalize_sv_phone: pura (no DEFINER), IMMUTABLE, STRICT, PARALLEL SAFE; PUBLIC conserva EXECUTE
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
     WHERE ns.nspname = 'public' AND p.proname = 'normalize_sv_phone'
       AND pg_get_function_arguments(p.oid) = 'p text' AND pg_get_function_result(p.oid) = 'text'
       AND p.provolatile = 'i' AND p.proisstrict AND p.proparallel = 's' AND NOT p.prosecdef
  ) THEN
    RAISE EXCEPTION 'E1.1 VERIFY FAIL: normalize_sv_phone(text) debe ser IMMUTABLE STRICT PARALLEL SAFE e INVOKER';
  END IF;

  -- RPCs: una sola vez, DEFINER + search_path fijo, argumentos y retorno exactos
  FOR r IN SELECT * FROM (VALUES
      ('store_get_public_config', 'p_tenant_id uuid', 'TABLE(whatsapp_number text)'),
      ('get_store_whatsapp',      '',                 'text'),
      ('set_store_whatsapp',      'p_number text',    'text')
    ) AS t(fname, fargs, fret)
  LOOP
    SELECT count(*) INTO v_n
      FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
     WHERE ns.nspname = 'public' AND p.proname = r.fname;
    IF v_n <> 1 THEN
      RAISE EXCEPTION 'E1.1 VERIFY FAIL: % debe existir exactamente una vez (hay %)', r.fname, v_n;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
       WHERE ns.nspname = 'public' AND p.proname = r.fname
         AND pg_get_function_arguments(p.oid) = r.fargs AND pg_get_function_result(p.oid) = r.fret
         AND p.prosecdef
         AND EXISTS (SELECT 1 FROM unnest(p.proconfig) c WHERE c ILIKE 'search_path=%public%pg_temp%')
    ) THEN
      RAISE EXCEPTION 'E1.1 VERIFY FAIL: % no es SECURITY DEFINER con search_path fijo y la firma esperada', r.fname;
    END IF;
    -- PUBLIC nunca
    IF EXISTS (
      SELECT 1 FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace,
             LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
       WHERE ns.nspname = 'public' AND p.proname = r.fname AND a.grantee = 0 AND a.privilege_type = 'EXECUTE'
    ) THEN
      RAISE EXCEPTION 'E1.1 VERIFY FAIL: PUBLIC tiene EXECUTE sobre %', r.fname;
    END IF;
    -- service_role nunca (no hay motivo)
    IF has_function_privilege('service_role', (SELECT p.oid FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
                                                WHERE ns.nspname = 'public' AND p.proname = r.fname), 'EXECUTE') THEN
      RAISE EXCEPTION 'E1.1 VERIFY FAIL: service_role tiene EXECUTE sobre %', r.fname;
    END IF;
    IF NOT has_function_privilege('authenticated', (SELECT p.oid FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
                                                     WHERE ns.nspname = 'public' AND p.proname = r.fname), 'EXECUTE') THEN
      RAISE EXCEPTION 'E1.1 VERIFY FAIL: authenticated no tiene EXECUTE sobre %', r.fname;
    END IF;
  END LOOP;

  -- anon: SOLO store_get_public_config
  SELECT count(*) INTO v_n
    FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
   WHERE ns.nspname = 'public'
     AND p.proname IN ('store_get_public_config', 'get_store_whatsapp', 'set_store_whatsapp')
     AND has_function_privilege('anon', p.oid, 'EXECUTE');
  IF v_n <> 1 OR NOT has_function_privilege('anon', 'public.store_get_public_config(uuid)'::regprocedure, 'EXECUTE') THEN
    RAISE EXCEPTION 'E1.1 VERIFY FAIL: anon debe poder ejecutar SOLO store_get_public_config (ejecutables por anon: %)', v_n;
  END IF;

  -- el SET search_path de la funcion del indice no rompe la expresion: el indice la usa tal cual
  IF NOT EXISTS (
    SELECT 1 FROM pg_index i JOIN pg_class ic ON ic.oid = i.indexrelid
     WHERE ic.relname = 'uq_customers_guest_phone'
       AND pg_get_expr(i.indexprs, i.indrelid) ILIKE '%normalize_sv_phone(phone)%'
  ) THEN
    RAISE EXCEPTION 'E1.1 VERIFY FAIL: el indice no conserva la expresion normalize_sv_phone(phone)';
  END IF;
END
$verify_catalog$;

-- -----------------------------------------------------------------------------
-- AUTOVERIFICACION B: comportamiento (JWT simulados + SET LOCAL ROLE; todo se deshace)
-- -----------------------------------------------------------------------------
DO $verify_behavior$
DECLARE
  v_ready boolean := false;
  v_stamp text := 'zze1a-' || substr(gen_random_uuid()::text, 1, 8);
  tA uuid := gen_random_uuid();
  tB uuid := gen_random_uuid();
  uAdm uuid := gen_random_uuid();   -- admin tenant A
  uVen uuid := gen_random_uuid();   -- vendedor tenant A
  uCus uuid := gen_random_uuid();   -- cliente de tienda (sin perfil)
  uAdB uuid := gen_random_uuid();   -- admin tenant B
  jAdm text; jVen text; jCus text; jAdB text;
  c_anon CONSTANT text := '{"role": "anon"}';
  v_n int;
  v_state text;
  v_txt text;
  r record;
BEGIN
  BEGIN  -- sub-bloque revertible (centinela ZZ001)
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

    -- espera SQLSTATE concreto (y, opcional, un fragmento del mensaje)
    CREATE FUNCTION pg_temp.zz_ex(p_label text, p_got text, p_state text, p_like text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $zz$
    BEGIN
      IF split_part(p_got, '|', 1) IS DISTINCT FROM p_state
         OR (p_like IS NOT NULL AND p_got NOT ILIKE '%' || p_like || '%') THEN
        INSERT INTO zz_fail VALUES (format('%s: resultado "%s" (esperado %s%s)', p_label, p_got, p_state,
                                           CASE WHEN p_like IS NULL THEN '' ELSE ' / ' || p_like END));
      END IF;
    END $zz$;

    -- ---------------------------------------------------------------- fixtures
    UPDATE public.tenants SET store_enabled = false WHERE store_enabled;   -- handle_new_user no crea customers
    INSERT INTO public.tenants (id, name) VALUES (tA, v_stamp || ' A'), (tB, v_stamp || ' B');

    BEGIN
      INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, email_confirmed_at)
      SELECT x.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v_stamp || '-' || x.tag || '@test.invalid',
             '', '{}'::jsonb, '{}'::jsonb, now(), now(), now()
        FROM (VALUES (uAdm, 'adm'), (uVen, 'ven'), (uCus, 'cus'), (uAdB, 'adb')) AS x(id, tag);

      INSERT INTO public.user_profiles (id, tenant_id, role, full_name, email, is_active)
      VALUES (uAdm, tA, ARRAY['admin'],    'ZZ Admin',  v_stamp || '-adm@test.invalid', true),
             (uVen, tA, ARRAY['vendedor'], 'ZZ Vend',   v_stamp || '-ven@test.invalid', true),
             (uAdB, tB, ARRAY['admin'],    'ZZ AdminB', v_stamp || '-adb@test.invalid', true);
      v_ready := true;
    EXCEPTION WHEN OTHERS THEN
      RAISE NOTICE 'E1.1 VERIFY: no se pudieron crear fixtures de usuarios (%): se omite el bloque de comportamiento', SQLERRM;
    END;

    IF v_ready THEN
      jAdm := jsonb_build_object('sub', uAdm, 'role', 'authenticated', 'app_metadata', jsonb_build_object('tenant_id', tA, 'roles', jsonb_build_array('admin')))::text;
      jVen := jsonb_build_object('sub', uVen, 'role', 'authenticated', 'app_metadata', jsonb_build_object('tenant_id', tA, 'roles', jsonb_build_array('vendedor')))::text;
      jAdB := jsonb_build_object('sub', uAdB, 'role', 'authenticated', 'app_metadata', jsonb_build_object('tenant_id', tB, 'roles', jsonb_build_array('admin')))::text;
      -- cliente de tienda con claims HOSTILES (tenant A + rol admin en app y user metadata)
      jCus := jsonb_build_object('sub', uCus, 'role', 'authenticated',
                'app_metadata',  jsonb_build_object('tenant_id', tA, 'roles', jsonb_build_array('admin')),
                'user_metadata', jsonb_build_object('tenant_id', tA, 'roles', jsonb_build_array('admin')))::text;

      -- ================================================================ normalizador (fixtures LITERALES de design E.3, compartidos con vitest)
      FOR r IN SELECT * FROM (VALUES
          ('7777-7777',        '50377777777'),
          ('77777777',         '50377777777'),
          ('+503 7777 7777',   '50377777777'),
          ('503-7777-7777',    '50377777777'),
          ('(503) 77777777',   '50377777777'),
          ('2222 3333',        '50322223333'),
          ('6123-4567',        '50361234567'),
          ('5777-7777',        NULL),            -- empieza con 5
          ('1234567',          NULL),            -- 7 digitos
          ('777777777',        NULL),            -- 9 digitos
          ('50477777777',      NULL),            -- prefijo 504
          ('5031234567',       NULL),            -- 503 + 7 digitos
          ('',                 NULL),
          ('abc',              NULL)
        ) AS t(input, expected)
      LOOP
        PERFORM pg_temp.zz_chk(format('NP normalize_sv_phone(%L) = %L', r.input, r.expected),
                               public.normalize_sv_phone(r.input) IS NOT DISTINCT FROM r.expected);
      END LOOP;
      PERFORM pg_temp.zz_chk('NP2 STRICT: NULL => NULL', public.normalize_sv_phone(NULL) IS NULL);

      -- ================================================================ invitados: unicidad por (tenant, telefono normalizado)
      INSERT INTO public.customers (tenant_id, business_name, contact_name, phone, status, source)
      VALUES (tA, 'Invitado 1', 'Invitado 1', '50377777777', 'activo', 'whatsapp');
      v_state := NULL;
      BEGIN
        INSERT INTO public.customers (tenant_id, business_name, contact_name, phone, status, source)
        VALUES (tA, 'Invitado 1b', 'Invitado 1b', '+503 7777-7777', 'activo', 'whatsapp');
        v_state := 'OK';
      EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
      END;
      PERFORM pg_temp.zz_ex('U1b invitado duplicado por telefono en otro formato', v_state, '23505');

      v_state := NULL;
      BEGIN
        INSERT INTO public.customers (tenant_id, business_name, contact_name, phone, status, source)
        VALUES (tB, 'Invitado B', 'Invitado B', '7777 7777', 'activo', 'whatsapp');
        v_state := 'OK';
      EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
      END;
      PERFORM pg_temp.zz_ex('U2 el mismo telefono en OTRO tenant es otro invitado', v_state, 'OK');

      v_state := NULL;
      BEGIN
        INSERT INTO public.customers (tenant_id, business_name, contact_name, phone, status)
        VALUES (tA, 'Cliente normal', 'Cliente normal', '7777-7777', 'activo');
        v_state := 'OK';
      EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
      END;
      PERFORM pg_temp.zz_ex('U3 un cliente NO invitado con el mismo telefono no choca (E-D5)', v_state, 'OK');

      v_state := NULL;
      BEGIN
        INSERT INTO public.customers (tenant_id, business_name, contact_name, phone, status, source, deleted_at)
        VALUES (tA, 'Invitado borrado', 'Invitado borrado', '7777 7777', 'activo', 'whatsapp', now());
        v_state := 'OK';
      EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
      END;
      PERFORM pg_temp.zz_ex('U4 un invitado borrado (soft delete) no ocupa el telefono', v_state, 'OK');

      v_state := NULL;
      BEGIN
        INSERT INTO public.customers (tenant_id, auth_user_id, business_name, contact_name, phone, status, source)
        VALUES (tA, uCus, 'Invitado con cuenta', 'X', '6000 0001', 'activo', 'whatsapp');
        v_state := 'OK';
      EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
      END;
      PERFORM pg_temp.zz_ex('U5 source=whatsapp con auth_user_id es rechazado', v_state, '23514');

      v_state := NULL;
      BEGIN
        INSERT INTO public.customers (tenant_id, business_name, status, source) VALUES (tA, 'Fuente rara', 'activo', 'facebook');
        v_state := 'OK';
      EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
      END;
      PERFORM pg_temp.zz_ex('U6 source fuera de la lista es rechazado', v_state, '23514');

      -- filtro de soporte del listado de Clientes: source IS NULL deja fuera a los invitados
      PERFORM pg_temp.zz_chk('U7 filtro source IS NULL: 1 cliente normal y 0 invitados en A',
        (SELECT count(*) FILTER (WHERE source IS NULL) = 1 AND count(*) FILTER (WHERE source IS NOT NULL) = 2
           FROM public.customers WHERE tenant_id = tA));

      -- ================================================================ orders.channel
      INSERT INTO public.customers (tenant_id, business_name, status) VALUES (tA, 'Cliente canal', 'activo');
      INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, origin, subtotal, total_amount)
      SELECT tA, v_stamp || '-c1', c.id, NULL, 'Pending', 'web', 1.00, 1.00 FROM public.customers c WHERE c.tenant_id = tA AND c.business_name = 'Cliente canal';
      PERFORM pg_temp.zz_chk('C1 channel por defecto = tienda',
        (SELECT channel = 'tienda' FROM public.orders WHERE order_number = v_stamp || '-c1'));

      v_state := NULL;
      BEGIN
        INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, origin, subtotal, total_amount, channel)
        SELECT tA, v_stamp || '-c2', c.id, uAdm, 'Pending', 'interno', 1.00, 1.00, 'whatsapp' FROM public.customers c WHERE c.tenant_id = tA AND c.business_name = 'Cliente canal';
        v_state := 'OK';
      EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
      END;
      PERFORM pg_temp.zz_ex('C2 channel=whatsapp con origin interno es rechazado', v_state, '23514');

      v_state := NULL;
      BEGIN
        INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, origin, subtotal, total_amount, channel)
        SELECT tA, v_stamp || '-c3', c.id, NULL, 'Pending', 'web', 1.00, 1.00, 'telegram' FROM public.customers c WHERE c.tenant_id = tA AND c.business_name = 'Cliente canal';
        v_state := 'OK';
      EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
      END;
      PERFORM pg_temp.zz_ex('C3 channel fuera de la lista es rechazado', v_state, '23514');

      v_state := NULL;
      BEGIN
        INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, origin, subtotal, total_amount, channel)
        SELECT tA, v_stamp || '-c4', c.id, NULL, 'Pending', 'web', 1.00, 1.00, 'whatsapp' FROM public.customers c WHERE c.tenant_id = tA AND c.business_name = 'Cliente canal';
        v_state := 'OK';
      EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
      END;
      PERFORM pg_temp.zz_ex('C4 channel=whatsapp con origin web es valido', v_state, 'OK');

      -- ================================================================ config publica (anon)
      UPDATE public.tenants SET store_enabled = true, store_whatsapp = '50377772397' WHERE id = tA;
      UPDATE public.tenants SET store_whatsapp = '50322223333' WHERE id = tB;

      PERFORM pg_temp.zz_chk('P1 anon: tenant con tienda => 1 fila con el numero',
        pg_temp.zz_q(c_anon, 'anon', format('SELECT count(*) || %L || max(whatsapp_number) FROM public.store_get_public_config(%L)', ':', tA)) = '1:50377772397');
      PERFORM pg_temp.zz_chk('P2 authenticated tambien lo lee',
        pg_temp.zz_q(jCus, 'authenticated', format('SELECT whatsapp_number FROM public.store_get_public_config(%L)', tA)) = '50377772397');
      PERFORM pg_temp.zz_chk('P3 anon: otro tenant (sin tienda) => 0 filas, sin error',
        pg_temp.zz_q(c_anon, 'anon', format('SELECT count(*) FROM public.store_get_public_config(%L)', tB)) = '0');
      PERFORM pg_temp.zz_chk('P4 anon: tenant inexistente / NULL => 0 filas',
        pg_temp.zz_q(c_anon, 'anon', format('SELECT count(*) FROM public.store_get_public_config(%L)', gen_random_uuid())) = '0'
        AND pg_temp.zz_q(c_anon, 'anon', 'SELECT count(*) FROM public.store_get_public_config(NULL)') = '0');
      PERFORM pg_temp.zz_chk('P5 solo la columna whatsapp_number (sin otras columnas del tenant)',
        pg_temp.zz_q(c_anon, 'anon', format($q$SELECT array_agg(k ORDER BY k)::text FROM (SELECT * FROM public.store_get_public_config(%L)) c, LATERAL jsonb_object_keys(to_jsonb(c)) k$q$, tA)) = '{whatsapp_number}');

      UPDATE public.tenants SET store_enabled = false WHERE id = tA;
      PERFORM pg_temp.zz_chk('P6 tienda deshabilitada => 0 filas',
        pg_temp.zz_q(c_anon, 'anon', format('SELECT count(*) FROM public.store_get_public_config(%L)', tA)) = '0');
      UPDATE public.tenants SET store_enabled = true, is_active = false WHERE id = tA;
      PERFORM pg_temp.zz_chk('P7 tenant inactivo => 0 filas',
        pg_temp.zz_q(c_anon, 'anon', format('SELECT count(*) FROM public.store_get_public_config(%L)', tA)) = '0');
      UPDATE public.tenants SET is_active = true WHERE id = tA;

      -- anon no puede leer ni escribir el numero por las RPC de admin ni leer la tabla
      PERFORM pg_temp.zz_ex('P8 anon no ejecuta get_store_whatsapp',  pg_temp.zz_try(c_anon, 'anon', 'SELECT public.get_store_whatsapp()'), '42501');
      PERFORM pg_temp.zz_ex('P9 anon no ejecuta set_store_whatsapp',  pg_temp.zz_try(c_anon, 'anon', $q$SELECT public.set_store_whatsapp('7777 2397')$q$), '42501');

      -- ================================================================ set_store_whatsapp (solo admin)
      PERFORM pg_temp.zz_chk('S1 admin guarda "7777 2397" => 50377772397',
        pg_temp.zz_q(jAdm, 'authenticated', $q$SELECT public.set_store_whatsapp('7777 2397')$q$) = '50377772397');
      PERFORM pg_temp.zz_chk('S2 admin guarda "+503 7777-2397" => 50377772397',
        pg_temp.zz_q(jAdm, 'authenticated', $q$SELECT public.set_store_whatsapp('+503 7777-2397')$q$) = '50377772397');
      PERFORM pg_temp.zz_chk('S3 el valor quedo en tenants de A',
        (SELECT store_whatsapp FROM public.tenants WHERE id = tA) = '50377772397');
      PERFORM pg_temp.zz_chk('S4 get_store_whatsapp (admin) devuelve el numero',
        pg_temp.zz_q(jAdm, 'authenticated', 'SELECT public.get_store_whatsapp()') = '50377772397');

      PERFORM pg_temp.zz_chk('S5a SC001 y el valor previo no cambia',
        pg_temp.zz_q(jAdm, 'authenticated', $q$SELECT public.set_store_whatsapp('123')$q$) LIKE 'ERR|SC001|%'
        AND (SELECT store_whatsapp FROM public.tenants WHERE id = tA) = '50377772397');
      PERFORM pg_temp.zz_chk('S5b letras, 9 digitos y prefijo ajeno => SC001',
        pg_temp.zz_q(jAdm, 'authenticated', $q$SELECT public.set_store_whatsapp('abcdefgh')$q$) LIKE 'ERR|SC001|%'
        AND pg_temp.zz_q(jAdm, 'authenticated', $q$SELECT public.set_store_whatsapp('777777777')$q$) LIKE 'ERR|SC001|%'
        AND pg_temp.zz_q(jAdm, 'authenticated', $q$SELECT public.set_store_whatsapp('+504 7777 7777')$q$) LIKE 'ERR|SC001|%');

      PERFORM pg_temp.zz_ex('S6 vendedor no puede guardar',  pg_temp.zz_try(jVen, 'authenticated', $q$SELECT public.set_store_whatsapp('7777 2397')$q$), '42501');
      PERFORM pg_temp.zz_ex('S7 cliente de tienda (claims hostiles) no puede guardar', pg_temp.zz_try(jCus, 'authenticated', $q$SELECT public.set_store_whatsapp('7777 2397')$q$), '42501');
      PERFORM pg_temp.zz_ex('S8 vendedor no puede leer (get_store_whatsapp)', pg_temp.zz_try(jVen, 'authenticated', 'SELECT public.get_store_whatsapp()'), '42501');
      PERFORM pg_temp.zz_ex('S9 cliente de tienda no puede leer (get_store_whatsapp)', pg_temp.zz_try(jCus, 'authenticated', 'SELECT public.get_store_whatsapp()'), '42501');

      -- (las subconsultas no correlacionadas se evaluan ANTES que las funciones de la misma expresion: se secuencian)
      v_txt := pg_temp.zz_q(jAdB, 'authenticated', $q$SELECT public.set_store_whatsapp('6111 2222')$q$);
      PERFORM pg_temp.zz_chk('S10 admin B guarda solo en B (el tenant sale de auth.uid())',
        v_txt = '50361112222'
        AND (SELECT store_whatsapp FROM public.tenants WHERE id = tB) = '50361112222'
        AND (SELECT store_whatsapp FROM public.tenants WHERE id = tA) = '50377772397');

      v_txt := pg_temp.zz_q(jAdm, 'authenticated', $q$SELECT coalesce(public.set_store_whatsapp('   '), 'NULO')$q$);
      PERFORM pg_temp.zz_chk('S11 vacio borra (NULL) y no toca otro tenant',
        v_txt = 'NULO'
        AND (SELECT store_whatsapp IS NULL FROM public.tenants WHERE id = tA)
        AND (SELECT store_whatsapp FROM public.tenants WHERE id = tB) = '50361112222');

      v_txt := pg_temp.zz_q(jAdm, 'authenticated', $q$SELECT public.set_store_whatsapp('7777 2397')$q$);
      PERFORM pg_temp.zz_chk('S12a admin vuelve a guardar', v_txt = '50377772397');
      v_txt := pg_temp.zz_q(jAdm, 'authenticated', $q$SELECT coalesce(public.set_store_whatsapp(NULL), 'NULO')$q$);
      PERFORM pg_temp.zz_chk('S12 NULL tambien borra', v_txt = 'NULO'
        AND (SELECT store_whatsapp IS NULL FROM public.tenants WHERE id = tA));
      PERFORM pg_temp.zz_chk('S13 la config publica sin numero devuelve la fila con NULL (el front oculta el boton)',
        pg_temp.zz_q(c_anon, 'anon', format('SELECT count(*) || %L || coalesce(max(whatsapp_number), %L) FROM public.store_get_public_config(%L)', ':', 'NULO', tA)) = '1:NULO');

      -- CHECK directo de la columna (sin pasar por la RPC)
      v_state := NULL;
      BEGIN
        UPDATE public.tenants SET store_whatsapp = '77772397' WHERE id = tA;
        v_state := 'OK';
      EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
      END;
      PERFORM pg_temp.zz_ex('S14 CHECK de la columna: formato no canonico rechazado', v_state, '23514');

      -- ================================================================ resultado
      SELECT count(*), string_agg(msg, E'\n - ' ORDER BY msg) INTO v_n, v_txt FROM zz_fail;
      IF v_n > 0 THEN
        RAISE EXCEPTION 'E1.1 VERIFY FAIL (comportamiento): % caso(s)%', v_n, E'\n - ' || v_txt;
      END IF;
    END IF;

    RAISE EXCEPTION 'e1a_sentinel' USING ERRCODE = 'ZZ001';
  EXCEPTION WHEN SQLSTATE 'ZZ001' THEN
    NULL;  -- esperado: fixtures, GUCs y rol deshechos
  END;

  PERFORM set_config('request.jwt.claims', '', true);
END
$verify_behavior$;

COMMIT;
