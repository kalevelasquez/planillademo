-- =============================================================================
-- Auto-vinculo cliente <-> cuenta de tienda al CONFIRMAR el email
-- (change historial-y-repetir-pedidos, slice S3)
--
-- PROBLEMA
--   Un cliente creado por staff (con email) que luego se registra en la tienda queda con DOS filas
--   en `customers`: la ficha de staff (con su historial) y la fila que `handle_new_user` crea para la
--   cuenta de la tienda (vacia). El cliente no ve su historial en "Mis pedidos".
--
-- SOLUCION (D5/D6 del design)
--   * `link_customer_to_auth_user(...)` (interna): une la ficha de staff X con la cuenta U. Mueve los
--     pedidos de la fila auto-creada S a X (con la marca `teknergy.web_order_op` por pedido para pasar
--     el guard WA005 de web Pending), completa SOLO columnas vacias de X, libera S ANTES de asignar
--     auth_user_id a X (indice unico), deja S soft-deleted con `merged_into = X` y registra la
--     auditoria en `customer_account_links` (con `moved_order_ids`, para poder deshacer).
--   * Triggers NUEVOS en auth.users (NO se toca `handle_new_user`):
--       on_auth_user_confirmed_link  AFTER UPDATE OF email_confirmed_at  (NULL -> NOT NULL)
--       on_auth_user_created_link    AFTER INSERT (solo si la cuenta ya nace confirmada; el nombre se
--                                    ordena DESPUES de `on_auth_user_created`, asi S ya existe)
--
-- REGLAS DE SEGURIDAD
--   * Solo email CONFIRMADO, comparacion lower(btrim()), mismo tenant de la tienda. Nunca por telefono.
--   * Nunca cuentas de staff (existe fila en user_profiles).
--   * Candidatos: auth_user_id NULL, no soft-deleted, source distinto de 'whatsapp'. EXACTAMENTE uno;
--     si hay 0 -> no vincula; si hay >1 -> 'ambiguous' (no se adivina; queda para el vinculo manual S4).
--     Una ficha ya vinculada a OTRA cuenta jamas es candidata (no se roba).
--   * NUNCA bloquea la confirmacion: el trigger envuelve TODO en BEGIN..EXCEPTION WHEN OTHERS ->
--     RAISE WARNING y siempre hace RETURN NEW. Ademas `lock_timeout = 3s` para no esperar bloqueos.
--   * Nunca se borran filas de customers (la fila auto-creada queda soft-deleted: puede tener pedidos).
--
-- ESQUEMA: customers.merged_into, customers.linked_at, idx_customers_email_link,
--          customer_account_links (RLS activada SIN politicas + REVOKE anon/authenticated).
--
-- AUTOVERIFICACION (cualquier fallo => RAISE EXCEPTION => no se aplica nada)
--   A. catalogo: columnas, indice, tabla (RLS sin politicas), funciones (DEFINER, search_path, privilegios,
--      texto), triggers con su WHEN y orden respecto de handle_new_user.
--   B. comportamiento con fixtures (se deshacen con el centinela ZZ001; si no se pueden crear se omite
--      con NOTICE): 1 candidato con web Pending movido, sin confirmar, ambiguo, sin candidato, invitado
--      WhatsApp, staff, otro tenant, ya confirmada al crear, no robar ficha ya vinculada, error forzado
--      que NO aborta el UPDATE de auth.users.
--
-- Orden de despliegue: va en el mismo push que el front de S3 (campo Email). El backfill de cuentas ya
-- confirmadas esta en 20261222100000_backfill_vinculo_cliente_cuenta.sql.
-- Rollback: supabase/rollback/20261222090000_vinculo_cliente_cuenta.down.sql
-- Dependencias: handle_new_user (20261127100000), guard WA005 (20261215100000), customers.source
-- (20261217090000), store_list_my_orders (20261218090000).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Esquema
-- -----------------------------------------------------------------------------
ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS merged_into uuid REFERENCES public.customers(id) ON DELETE SET NULL;
ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS linked_at timestamptz;

-- Busqueda de candidatos por email normalizado (parcial: solo fichas libres y vivas).
CREATE INDEX IF NOT EXISTS idx_customers_email_link
  ON public.customers (tenant_id, lower(btrim(email)))
  WHERE deleted_at IS NULL AND auth_user_id IS NULL;

-- Auditoria de vinculos (la escriben solo las funciones DEFINER; nadie de la API la lee ni la escribe).
CREATE TABLE IF NOT EXISTS public.customer_account_links (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid        NOT NULL REFERENCES public.tenants(id),
  customer_id        uuid        NOT NULL REFERENCES public.customers(id),   -- ficha de staff (X)
  auth_user_id       uuid        NOT NULL,                                   -- cuenta de la tienda (U)
  source_customer_id uuid        REFERENCES public.customers(id) ON DELETE SET NULL,  -- fila auto-creada (S)
  moved_order_ids    uuid[]      NOT NULL DEFAULT ARRAY[]::uuid[],           -- pedidos que se movieron de S a X
  source             text        NOT NULL CHECK (source IN ('auto', 'backfill', 'manual')),
  actor              uuid,
  linked_at          timestamptz NOT NULL DEFAULT now(),
  unlinked_at        timestamptz,
  unlinked_by        uuid
);

CREATE INDEX IF NOT EXISTS idx_customer_account_links_customer
  ON public.customer_account_links (customer_id, linked_at DESC);

ALTER TABLE public.customer_account_links ENABLE ROW LEVEL SECURITY;   -- sin politicas a proposito
REVOKE ALL ON TABLE public.customer_account_links FROM PUBLIC, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 2. link_customer_to_auth_user (interna). Resultado:
--    linked | no_candidate | ambiguous | not_eligible | already_linked
--    p_target_customer NULL = auto/backfill (busca el candidato por email); con valor = manual (S4):
--    ese cliente debe cumplir las mismas guardas salvo la igualdad de email.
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
-- 3. Trigger function: NUNCA lanza, NUNCA bloquea, SIEMPRE RETURN NEW
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_link_customer_on_confirm()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET lock_timeout = '3s'
AS $$
DECLARE
  v_res text;
BEGIN
  BEGIN
    v_res := public.link_customer_to_auth_user(NEW.id, NULL, 'auto', NULL);
  EXCEPTION WHEN OTHERS THEN
    -- el sub-bloque revierte lo parcial; la confirmacion del email sigue adelante
    RAISE WARNING 'fn_link_customer_on_confirm % : % (%)', NEW.id, SQLERRM, SQLSTATE;
  END;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_link_customer_on_confirm() FROM PUBLIC, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 4. Triggers en auth.users
-- -----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS on_auth_user_confirmed_link ON auth.users;
CREATE TRIGGER on_auth_user_confirmed_link
  AFTER UPDATE OF email_confirmed_at ON auth.users
  FOR EACH ROW
  WHEN (OLD.email_confirmed_at IS NULL AND NEW.email_confirmed_at IS NOT NULL)
  EXECUTE FUNCTION public.fn_link_customer_on_confirm();

DROP TRIGGER IF EXISTS on_auth_user_created_link ON auth.users;
CREATE TRIGGER on_auth_user_created_link
  AFTER INSERT ON auth.users
  FOR EACH ROW
  WHEN (NEW.email_confirmed_at IS NOT NULL)
  EXECUTE FUNCTION public.fn_link_customer_on_confirm();

-- >>> AUTOVERIFICACION

-- -----------------------------------------------------------------------------
-- AUTOVERIFICACION A: catalogo
-- -----------------------------------------------------------------------------
DO $verify_catalog$
DECLARE
  v_def  text;
  v_src  text;
  v_oid  oid;
  v_n    int;
  v_hnu  text;
BEGIN
  -- columnas, indice, tabla
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'customers' AND column_name = 'merged_into' AND data_type = 'uuid')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'customers' AND column_name = 'linked_at' AND data_type = 'timestamp with time zone') THEN
    RAISE EXCEPTION 'S3 VERIFY FAIL: faltan customers.merged_into / customers.linked_at';
  END IF;
  IF to_regclass('public.idx_customers_email_link') IS NULL THEN
    RAISE EXCEPTION 'S3 VERIFY FAIL: falta idx_customers_email_link';
  END IF;
  IF to_regclass('public.customer_account_links') IS NULL THEN
    RAISE EXCEPTION 'S3 VERIFY FAIL: falta customer_account_links';
  END IF;
  IF NOT (SELECT c.relrowsecurity FROM pg_class c WHERE c.oid = 'public.customer_account_links'::regclass) THEN
    RAISE EXCEPTION 'S3 VERIFY FAIL: customer_account_links sin RLS';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'customer_account_links') THEN
    RAISE EXCEPTION 'S3 VERIFY FAIL: customer_account_links no debe tener politicas';
  END IF;
  IF has_table_privilege('anon', 'public.customer_account_links', 'SELECT')
     OR has_table_privilege('authenticated', 'public.customer_account_links', 'SELECT')
     OR has_table_privilege('anon', 'public.customer_account_links', 'INSERT')
     OR has_table_privilege('authenticated', 'public.customer_account_links', 'INSERT')
     OR has_table_privilege('authenticated', 'public.customer_account_links', 'UPDATE') THEN
    RAISE EXCEPTION 'S3 VERIFY FAIL: anon/authenticated no deben tener acceso a customer_account_links';
  END IF;

  -- link_customer_to_auth_user: DEFINER, search_path fijo, sin EXECUTE para nadie de la API, texto clave
  v_oid := to_regprocedure('public.link_customer_to_auth_user(uuid,uuid,text,uuid)');
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'S3 VERIFY FAIL: falta link_customer_to_auth_user(uuid,uuid,text,uuid)';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc p
                  WHERE p.oid = v_oid AND p.prosecdef AND p.proconfig IS NOT NULL
                    AND EXISTS (SELECT 1 FROM unnest(p.proconfig) c WHERE c ILIKE 'search_path=%public%pg_temp%')) THEN
    RAISE EXCEPTION 'S3 VERIFY FAIL: link_customer_to_auth_user debe ser SECURITY DEFINER con search_path fijo';
  END IF;
  IF has_function_privilege('anon', v_oid, 'EXECUTE') OR has_function_privilege('authenticated', v_oid, 'EXECUTE')
     OR has_function_privilege('service_role', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'S3 VERIFY FAIL: link_customer_to_auth_user no debe ser ejecutable por anon/authenticated/service_role';
  END IF;
  SELECT count(*) INTO v_n
    FROM pg_proc p, LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
   WHERE p.oid = v_oid AND a.grantee = 0;
  IF v_n <> 0 THEN
    RAISE EXCEPTION 'S3 VERIFY FAIL: link_customer_to_auth_user sigue ejecutable por PUBLIC';
  END IF;
  SELECT p.prosrc INTO v_src FROM pg_proc p WHERE p.oid = v_oid;
  IF v_src !~* 'teknergy\.web_order_op' OR v_src !~* 'pg_advisory_xact_lock' OR v_src !~* 'user_profiles'
     OR v_src !~* 'email_confirmed_at' OR v_src !~* 'whatsapp' OR v_src !~* 'lower\(btrim\(' THEN
    RAISE EXCEPTION 'S3 VERIFY FAIL: link_customer_to_auth_user debe usar la marca web_order_op, lock advisory, excluir staff/whatsapp y exigir email confirmado';
  END IF;

  -- fn_link_customer_on_confirm: DEFINER, search_path, lock_timeout, EXCEPTION WHEN OTHERS, RETURN NEW, jamas RAISE EXCEPTION
  v_oid := to_regprocedure('public.fn_link_customer_on_confirm()');
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'S3 VERIFY FAIL: falta fn_link_customer_on_confirm()';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc p
                  WHERE p.oid = v_oid AND p.prosecdef AND p.prorettype = 'trigger'::regtype
                    AND p.proconfig IS NOT NULL
                    AND EXISTS (SELECT 1 FROM unnest(p.proconfig) c WHERE c ILIKE 'search_path=%public%pg_temp%')
                    AND EXISTS (SELECT 1 FROM unnest(p.proconfig) c WHERE c ILIKE 'lock_timeout=%')) THEN
    RAISE EXCEPTION 'S3 VERIFY FAIL: fn_link_customer_on_confirm debe ser DEFINER, trigger, con search_path y lock_timeout';
  END IF;
  SELECT p.prosrc INTO v_src FROM pg_proc p WHERE p.oid = v_oid;
  IF v_src !~* 'EXCEPTION\s+WHEN\s+OTHERS' OR v_src !~* 'RAISE\s+WARNING' OR v_src !~* 'RETURN\s+NEW' THEN
    RAISE EXCEPTION 'S3 VERIFY FAIL: fn_link_customer_on_confirm debe envolver en EXCEPTION WHEN OTHERS, avisar con WARNING y hacer RETURN NEW';
  END IF;
  IF v_src ~* 'RAISE\s+EXCEPTION' THEN
    RAISE EXCEPTION 'S3 VERIFY FAIL: fn_link_customer_on_confirm no debe lanzar nunca (RAISE EXCEPTION)';
  END IF;
  IF has_function_privilege('anon', v_oid, 'EXECUTE') OR has_function_privilege('authenticated', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'S3 VERIFY FAIL: fn_link_customer_on_confirm no debe ser ejecutable por anon/authenticated';
  END IF;

  -- triggers con su WHEN
  SELECT pg_get_triggerdef(t.oid) INTO v_def
    FROM pg_trigger t
   WHERE t.tgrelid = 'auth.users'::regclass AND t.tgname = 'on_auth_user_confirmed_link' AND NOT t.tgisinternal AND t.tgenabled = 'O';
  IF v_def IS NULL OR v_def NOT ILIKE '%AFTER UPDATE OF email_confirmed_at%' OR v_def NOT ILIKE '%FOR EACH ROW%'
     OR v_def NOT ILIKE '%WHEN%' OR v_def NOT ILIKE '%IS NULL%' OR v_def NOT ILIKE '%IS NOT NULL%'
     OR v_def NOT ILIKE '%fn_link_customer_on_confirm%' THEN
    RAISE EXCEPTION 'S3 VERIFY FAIL: on_auth_user_confirmed_link ausente o mal definido: %', coalesce(v_def, 'NULL');
  END IF;

  SELECT pg_get_triggerdef(t.oid) INTO v_def
    FROM pg_trigger t
   WHERE t.tgrelid = 'auth.users'::regclass AND t.tgname = 'on_auth_user_created_link' AND NOT t.tgisinternal AND t.tgenabled = 'O';
  IF v_def IS NULL OR v_def NOT ILIKE '%AFTER INSERT%' OR v_def NOT ILIKE '%FOR EACH ROW%'
     OR v_def NOT ILIKE '%WHEN%' OR v_def NOT ILIKE '%IS NOT NULL%' OR v_def ILIKE '%UPDATE%'
     OR v_def NOT ILIKE '%fn_link_customer_on_confirm%' THEN
    RAISE EXCEPTION 'S3 VERIFY FAIL: on_auth_user_created_link ausente o mal definido: %', coalesce(v_def, 'NULL');
  END IF;

  -- handle_new_user sigue intacto y su trigger se dispara ANTES (orden alfabetico) que el del vinculo
  SELECT p.prosrc INTO v_hnu FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
   WHERE ns.nspname = 'public' AND p.proname = 'handle_new_user';
  IF v_hnu IS NULL OR v_hnu !~* 'EXCEPTION\s+WHEN\s+OTHERS' THEN
    RAISE EXCEPTION 'S3 VERIFY FAIL: handle_new_user cambio o desaparecio (esta migracion no debe tocarlo)';
  END IF;
  SELECT count(*) INTO v_n
    FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
   WHERE t.tgrelid = 'auth.users'::regclass AND NOT t.tgisinternal AND p.proname = 'handle_new_user'
     AND (t.tgtype & 4) = 4                                            -- INSERT
     AND t.tgname::text COLLATE "C" < 'on_auth_user_created_link' COLLATE "C";
  IF v_n < 1 THEN
    RAISE EXCEPTION 'S3 VERIFY FAIL: el trigger de handle_new_user debe ordenarse ANTES de on_auth_user_created_link (la fila de la tienda tiene que existir)';
  END IF;
END
$verify_catalog$;

-- -----------------------------------------------------------------------------
-- AUTOVERIFICACION B: comportamiento con fixtures (se deshacen con el centinela ZZ001)
-- Si no se pueden crear los fixtures base (p. ej. auth.users no es escribible) se omite con NOTICE,
-- igual que las migraciones anteriores; una asercion que falle SI aborta la migracion.
-- Tenant de la tienda: se desactiva el real y se habilita uno sintetico (todo se revierte).
-- -----------------------------------------------------------------------------
DO $verify_behavior$
DECLARE
  v_stamp text := 'zzs3-' || substr(gen_random_uuid()::text, 1, 8);
  v_ready boolean := false;
  v_fail  text := '';
  v_res   text;
  v_n     int;
  v_flag  text;
  tA uuid := gen_random_uuid();   -- tenant de la tienda (sintetico)
  tB uuid := gen_random_uuid();   -- otro tenant
  uA uuid := gen_random_uuid();   -- A: 1 candidato, con web Pending
  uB uuid := gen_random_uuid();   -- B: sin confirmar
  uC uuid := gen_random_uuid();   -- C: ambiguo
  uD uuid := gen_random_uuid();   -- D: sin candidato
  uE uuid := gen_random_uuid();   -- E: invitado WhatsApp
  uF uuid := gen_random_uuid();   -- F: staff
  uG uuid := gen_random_uuid();   -- G: candidato en otro tenant
  uH uuid := gen_random_uuid();   -- H: creada ya confirmada
  uK1 uuid := gen_random_uuid();  -- K: dueno previo de la ficha
  uK2 uuid := gen_random_uuid();  -- K: intruso con el mismo email
  uI uuid := gen_random_uuid();   -- I: error forzado
  cXA uuid; cSA uuid; cXB uuid; cXC1 uuid; cXC2 uuid; cSC uuid; cSD uuid; cXE uuid; cXF uuid; cXG uuid; cXH uuid; cSH uuid; cXK uuid; cXI uuid;
  oXA uuid; oWA uuid;
  eA text := v_stamp || '-a@zz.invalid';
  eB text := v_stamp || '-b@zz.invalid';
  eC text := v_stamp || '-c@zz.invalid';
  eD text := v_stamp || '-d@zz.invalid';
  eE text := v_stamp || '-e@zz.invalid';
  eF text := v_stamp || '-f@zz.invalid';
  eG text := v_stamp || '-g@zz.invalid';
  eH text := v_stamp || '-h@zz.invalid';
  eK text := v_stamp || '-k@zz.invalid';
  eI text := v_stamp || '-i@zz.invalid';
  v_guest_ok boolean := false;
  v_staff_ok boolean := false;
  jA text;
  v_orders jsonb;
BEGIN
  BEGIN  -- sub-bloque revertible (centinela ZZ001)
    BEGIN
      UPDATE public.tenants SET store_enabled = false WHERE store_enabled;
      INSERT INTO public.tenants (id, name) VALUES (tA, v_stamp || ' A'), (tB, v_stamp || ' B');
      UPDATE public.tenants SET store_enabled = true WHERE id = tA;

      -- Cuentas SIN confirmar: handle_new_user crea la fila de la tienda (S) para cada una
      INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, email_confirmed_at)
      VALUES
        (uA, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', eA, '', '{}'::jsonb,
         jsonb_build_object('full_name', 'Ana Web', 'phone', '7000-9999', 'address', 'Calle Web 1'), now(), now(), NULL),
        (uB, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', eB, '', '{}'::jsonb, '{}'::jsonb, now(), now(), NULL),
        (uC, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', eC, '', '{}'::jsonb, '{}'::jsonb, now(), now(), NULL),
        (uD, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', eD, '', '{}'::jsonb, '{}'::jsonb, now(), now(), NULL),
        (uG, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', eG, '', '{}'::jsonb, '{}'::jsonb, now(), now(), NULL),
        (uI, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', eI, '', '{}'::jsonb, '{}'::jsonb, now(), now(), NULL);

      -- A: ficha de staff (email con mayusculas y espacios) con un pedido interno; la fila de la tienda tiene un web Pending
      INSERT INTO public.customers (tenant_id, email, business_name, contact_name, phone, status)
      VALUES (tA, '  ' || upper(eA) || ' ', 'Ana Staff', 'Ana Staff', '7000-0001', 'activo') RETURNING id INTO cXA;
      SELECT id INTO cSA FROM public.customers WHERE auth_user_id = uA;
      IF cSA IS NULL THEN
        RAISE EXCEPTION 'handle_new_user no creo la fila de la tienda para la cuenta de prueba';
      END IF;
      INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, origin, subtotal, total_amount, created_at)
      VALUES (tA, v_stamp || '-XA', cXA, NULL, 'Approved', 'interno', 10, 10, now() - interval '5 days') RETURNING id INTO oXA;
      INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, origin, subtotal, total_amount, created_at)
      VALUES (tA, v_stamp || '-WA', cSA, NULL, 'Pending', 'web', 20, 20, now() - interval '1 day') RETURNING id INTO oWA;

      -- B: ficha de staff con el email de una cuenta que NO confirma
      INSERT INTO public.customers (tenant_id, email, business_name, contact_name, status)
      VALUES (tA, eB, 'Bea Staff', 'Bea Staff', 'activo') RETURNING id INTO cXB;

      -- C: DOS fichas elegibles con el mismo email
      INSERT INTO public.customers (tenant_id, email, business_name, contact_name, status)
      VALUES (tA, eC, 'Carla Uno', 'Carla Uno', 'activo') RETURNING id INTO cXC1;
      INSERT INTO public.customers (tenant_id, email, business_name, contact_name, status)
      VALUES (tA, upper(eC), 'Carla Dos', 'Carla Dos', 'activo') RETURNING id INTO cXC2;
      SELECT id INTO cSC FROM public.customers WHERE auth_user_id = uC;

      -- D: ninguna ficha con ese email
      SELECT id INTO cSD FROM public.customers WHERE auth_user_id = uD;

      -- G: la unica ficha con el email esta en OTRO tenant
      INSERT INTO public.customers (tenant_id, email, business_name, contact_name, status)
      VALUES (tB, eG, 'Gus Otro Tenant', 'Gus', 'activo') RETURNING id INTO cXG;

      -- I: ficha elegible para la prueba de error forzado
      INSERT INTO public.customers (tenant_id, email, business_name, contact_name, status)
      VALUES (tA, eI, 'Ivan Staff', 'Ivan', 'activo') RETURNING id INTO cXI;

      v_ready := true;
    EXCEPTION WHEN OTHERS THEN
      RAISE NOTICE 'S3 VERIFY: no se pudieron crear los fixtures (%): se omite el bloque de comportamiento', SQLERRM;
    END;

    IF v_ready THEN
      -- ------------------------------------------------------------------ B. email SIN confirmar
      IF (SELECT auth_user_id FROM public.customers WHERE id = cXB) IS NOT NULL THEN
        v_fail := v_fail || E'\n - B1 la ficha se vinculo SIN confirmar el email';
      END IF;
      v_res := public.link_customer_to_auth_user(uB);
      IF v_res <> 'not_eligible' THEN
        v_fail := v_fail || format(E'\n - B2 cuenta sin confirmar: resultado %s (esp not_eligible)', v_res);
      END IF;
      -- una cuenta sin confirmar no ve el historial de la ficha de staff (solo lo propio: nada)
      PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', uA, 'role', 'authenticated')::text, true);
      EXECUTE 'SET LOCAL ROLE authenticated';
      SELECT coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) INTO v_orders FROM public.store_list_my_orders() r;
      EXECUTE 'RESET ROLE';
      IF jsonb_array_length(v_orders) <> 1 OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_orders) e WHERE e ->> 'order_number' = v_stamp || '-XA') THEN
        v_fail := v_fail || format(E'\n - B3 sin confirmar la cuenta ve %s pedidos (esp 1: solo el propio) o vio el de staff', jsonb_array_length(v_orders));
      END IF;

      -- ------------------------------------------------------------------ A. UN candidato (confirma -> trigger)
      UPDATE auth.users SET email_confirmed_at = now() WHERE id = uA;
      IF (SELECT email_confirmed_at FROM auth.users WHERE id = uA) IS NULL THEN
        v_fail := v_fail || E'\n - A0 la confirmacion no quedo guardada';
      END IF;
      IF (SELECT auth_user_id FROM public.customers WHERE id = cXA) IS DISTINCT FROM uA
         OR (SELECT linked_at FROM public.customers WHERE id = cXA) IS NULL THEN
        v_fail := v_fail || E'\n - A1 un candidato: la ficha de staff no quedo vinculada a la cuenta';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.customers WHERE id = cSA AND auth_user_id IS NULL AND deleted_at IS NOT NULL AND merged_into = cXA) THEN
        v_fail := v_fail || E'\n - A2 merge: la fila auto-creada debe quedar soft-deleted, sin auth_user_id y con merged_into = ficha';
      END IF;
      IF (SELECT customer_id FROM public.orders WHERE id = oWA) IS DISTINCT FROM cXA
         OR (SELECT customer_id FROM public.orders WHERE id = oXA) IS DISTINCT FROM cXA THEN
        v_fail := v_fail || E'\n - A3 merge con pedidos: los pedidos no pertenecen a la ficha de staff';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.orders WHERE id = oWA AND status = 'Pending' AND origin = 'web' AND total_amount = 20) THEN
        v_fail := v_fail || E'\n - A4 el web Pending solo debia cambiar de cliente (estado/origen/total intactos)';
      END IF;
      IF (SELECT phone FROM public.customers WHERE id = cXA) IS DISTINCT FROM '7000-0001' THEN
        v_fail := v_fail || E'\n - A5 datos preservados: el telefono de la ficha de staff se piso';
      END IF;
      IF (SELECT address FROM public.customers WHERE id = cXA) IS DISTINCT FROM 'Calle Web 1' THEN
        v_fail := v_fail || E'\n - A6 el campo vacio (direccion) debia completarse con el de la cuenta';
      END IF;
      SELECT cardinality(moved_order_ids) INTO v_n FROM public.customer_account_links
       WHERE customer_id = cXA AND auth_user_id = uA AND source = 'auto' AND source_customer_id = cSA AND moved_order_ids = ARRAY[oWA];
      IF v_n IS DISTINCT FROM 1 THEN
        v_fail := v_fail || E'\n - A7 auditoria: falta el evento auto con moved_order_ids = [pedido web de la cuenta]';
      END IF;
      v_flag := nullif(current_setting('teknergy.web_order_op', true), '');
      IF v_flag IS NOT NULL THEN
        v_fail := v_fail || format(E'\n - A8 la marca web_order_op quedo fijada: %s', v_flag);
      END IF;
      -- la cuenta ahora ve AMBOS pedidos en su historial (S1)
      PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', uA, 'role', 'authenticated')::text, true);
      EXECUTE 'SET LOCAL ROLE authenticated';
      SELECT coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) INTO v_orders FROM public.store_list_my_orders() r;
      EXECUTE 'RESET ROLE';
      IF jsonb_array_length(v_orders) <> 2 THEN
        v_fail := v_fail || format(E'\n - A9 tras vincular, Mis pedidos devuelve %s (esp 2)', jsonb_array_length(v_orders));
      END IF;
      -- idempotencia: volver a vincular no cambia nada
      v_res := public.link_customer_to_auth_user(uA);
      IF v_res <> 'already_linked' THEN
        v_fail := v_fail || format(E'\n - A10 segunda llamada: %s (esp already_linked)', v_res);
      END IF;
      SELECT count(*) INTO v_n FROM public.customer_account_links WHERE auth_user_id = uA;
      IF v_n <> 1 THEN
        v_fail := v_fail || format(E'\n - A11 la auditoria quedo con %s filas (esp 1)', v_n);
      END IF;

      -- ------------------------------------------------------------------ C. ambiguos
      UPDATE auth.users SET email_confirmed_at = now() WHERE id = uC;
      SELECT count(*) INTO v_n FROM public.customers WHERE id IN (cXC1, cXC2) AND auth_user_id IS NOT NULL;
      IF v_n <> 0 THEN
        v_fail := v_fail || format(E'\n - C1 ambiguos: se vincularon %s fichas (esp 0)', v_n);
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.customers WHERE id = cSC AND auth_user_id = uC AND deleted_at IS NULL AND merged_into IS NULL) THEN
        v_fail := v_fail || E'\n - C2 ambiguos: la fila de la tienda debia quedar intacta';
      END IF;
      IF (SELECT email_confirmed_at FROM auth.users WHERE id = uC) IS NULL THEN
        v_fail := v_fail || E'\n - C3 la confirmacion no quedo guardada';
      END IF;
      v_res := public.link_customer_to_auth_user(uC);
      IF v_res <> 'ambiguous' THEN
        v_fail := v_fail || format(E'\n - C4 resultado %s (esp ambiguous)', v_res);
      END IF;

      -- ------------------------------------------------------------------ D. sin candidato
      UPDATE auth.users SET email_confirmed_at = now() WHERE id = uD;
      IF (SELECT email_confirmed_at FROM auth.users WHERE id = uD) IS NULL THEN
        v_fail := v_fail || E'\n - D1 sin candidato: la confirmacion debe seguir siendo exitosa';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.customers WHERE id = cSD AND auth_user_id = uD AND deleted_at IS NULL AND linked_at IS NULL) THEN
        v_fail := v_fail || E'\n - D2 sin candidato: la fila de la tienda debia quedar intacta';
      END IF;
      v_res := public.link_customer_to_auth_user(uD);
      IF v_res <> 'no_candidate' THEN
        v_fail := v_fail || format(E'\n - D3 resultado %s (esp no_candidate)', v_res);
      END IF;

      -- ------------------------------------------------------------------ G. otro tenant
      UPDATE auth.users SET email_confirmed_at = now() WHERE id = uG;
      IF (SELECT auth_user_id FROM public.customers WHERE id = cXG) IS NOT NULL THEN
        v_fail := v_fail || E'\n - G1 aislamiento: se vinculo una ficha de OTRO tenant';
      END IF;

      -- ------------------------------------------------------------------ E. invitado WhatsApp (sub-bloque propio)
      BEGIN
        INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, email_confirmed_at)
        VALUES (uE, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', eE, '', '{}'::jsonb, '{}'::jsonb, now(), now(), NULL);
        INSERT INTO public.customers (tenant_id, email, business_name, contact_name, phone, status, source)
        VALUES (tA, eE, 'Invitado WA', 'Invitado WA', '50377770001', 'activo', 'whatsapp') RETURNING id INTO cXE;
        v_guest_ok := true;
      EXCEPTION WHEN OTHERS THEN
        RAISE NOTICE 'S3 VERIFY: escenario invitado WhatsApp omitido (%)', SQLERRM;
      END;
      IF v_guest_ok THEN
        UPDATE auth.users SET email_confirmed_at = now() WHERE id = uE;
        IF (SELECT auth_user_id FROM public.customers WHERE id = cXE) IS NOT NULL THEN
          v_fail := v_fail || E'\n - E1 invitado WhatsApp: nunca se vincula automaticamente';
        END IF;
      END IF;

      -- ------------------------------------------------------------------ F. staff (sub-bloque propio)
      BEGIN
        INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, email_confirmed_at)
        VALUES (uF, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', eF, '', '{}'::jsonb, '{}'::jsonb, now(), now(), NULL);
        INSERT INTO public.user_profiles (id, full_name, role, tenant_id, email, is_active, status)
        VALUES (uF, 'ZZ Staff', ARRAY['vendedor'], tA, eF, true, 'PENDING');
        INSERT INTO public.customers (tenant_id, email, business_name, contact_name, status)
        VALUES (tA, eF, 'Fabio Staff', 'Fabio', 'activo') RETURNING id INTO cXF;
        v_staff_ok := true;
      EXCEPTION WHEN OTHERS THEN
        RAISE NOTICE 'S3 VERIFY: escenario staff omitido (%)', SQLERRM;
      END;
      IF v_staff_ok THEN
        UPDATE auth.users SET email_confirmed_at = now() WHERE id = uF;
        IF (SELECT auth_user_id FROM public.customers WHERE id = cXF) IS NOT NULL THEN
          v_fail := v_fail || E'\n - F1 cuenta de staff: se vinculo una ficha';
        END IF;
        v_res := public.link_customer_to_auth_user(uF);
        IF v_res <> 'not_eligible' THEN
          v_fail := v_fail || format(E'\n - F2 staff: resultado %s (esp not_eligible)', v_res);
        END IF;
      END IF;

      -- ------------------------------------------------------------------ H. cuenta creada YA confirmada
      INSERT INTO public.customers (tenant_id, email, business_name, contact_name, status)
      VALUES (tA, eH, 'Hugo Staff', 'Hugo', 'activo') RETURNING id INTO cXH;
      INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, email_confirmed_at)
      VALUES (uH, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', eH, '', '{}'::jsonb, '{}'::jsonb, now(), now(), now());
      SELECT id INTO cSH FROM public.customers WHERE merged_into = cXH;
      IF (SELECT auth_user_id FROM public.customers WHERE id = cXH) IS DISTINCT FROM uH OR cSH IS NULL THEN
        v_fail := v_fail || E'\n - H1 cuenta creada ya confirmada: no se vinculo como al confirmar (o no se fusiono la fila de la tienda)';
      END IF;

      -- ------------------------------------------------------------------ K. no robar una ficha ya vinculada a OTRA cuenta
      INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, email_confirmed_at)
      VALUES (uK1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v_stamp || '-k1@zz.invalid', '', '{}'::jsonb, '{}'::jsonb, now(), now(), NULL),
             (uK2, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', eK, '', '{}'::jsonb, '{}'::jsonb, now(), now(), NULL);
      DELETE FROM public.customers WHERE auth_user_id = uK1;   -- libera el unique para asignarla a la ficha
      INSERT INTO public.customers (tenant_id, email, business_name, contact_name, status, auth_user_id, linked_at)
      VALUES (tA, eK, 'Karla Ya Vinculada', 'Karla', 'activo', uK1, now()) RETURNING id INTO cXK;
      UPDATE auth.users SET email_confirmed_at = now() WHERE id = uK2;
      IF (SELECT auth_user_id FROM public.customers WHERE id = cXK) IS DISTINCT FROM uK1 THEN
        v_fail := v_fail || E'\n - K1 se le quito la ficha a la cuenta que ya la tenia';
      END IF;
      v_res := public.link_customer_to_auth_user(uK2);
      IF v_res <> 'no_candidate' THEN
        v_fail := v_fail || format(E'\n - K2 ficha ya vinculada: resultado %s (esp no_candidate)', v_res);
      END IF;

      -- ------------------------------------------------------------------ I. error interno forzado: NO aborta el UPDATE de auth.users
      CREATE FUNCTION public.zz_s3_force_fail() RETURNS trigger LANGUAGE plpgsql AS $zz$
      BEGIN
        RAISE EXCEPTION 'zz_s3 error forzado dentro del vinculo' USING ERRCODE = 'XX000';
      END;
      $zz$;
      CREATE TRIGGER zz_s3_force_fail BEFORE UPDATE ON public.customers
        FOR EACH ROW EXECUTE FUNCTION public.zz_s3_force_fail();
      BEGIN
        UPDATE auth.users SET email_confirmed_at = now() WHERE id = uI;
      EXCEPTION WHEN OTHERS THEN
        v_fail := v_fail || format(E'\n - I1 el error interno del vinculo ABORTO la confirmacion: %s', SQLERRM);
      END;
      DROP TRIGGER zz_s3_force_fail ON public.customers;
      DROP FUNCTION public.zz_s3_force_fail();
      IF (SELECT email_confirmed_at FROM auth.users WHERE id = uI) IS NULL THEN
        v_fail := v_fail || E'\n - I2 error forzado: la confirmacion del email no quedo guardada';
      END IF;
      IF (SELECT auth_user_id FROM public.customers WHERE id = cXI) IS NOT NULL THEN
        v_fail := v_fail || E'\n - I3 error forzado: no debia vincularse';
      END IF;
      IF EXISTS (SELECT 1 FROM public.customer_account_links WHERE auth_user_id = uI) THEN
        v_fail := v_fail || E'\n - I4 error forzado: quedo una auditoria parcial (el sub-bloque debia revertirse)';
      END IF;

      -- ------------------------------------------------------------------ privilegios: la API no ejecuta el vinculo
      v_n := 0;
      PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', uA, 'role', 'authenticated')::text, true);
      EXECUTE 'SET LOCAL ROLE authenticated';
      BEGIN
        PERFORM public.link_customer_to_auth_user(uA);
        v_n := 1;
      EXCEPTION WHEN insufficient_privilege THEN v_n := 0;
      END;
      EXECUTE 'RESET ROLE';
      IF v_n <> 0 THEN
        v_fail := v_fail || E'\n - P1 authenticated pudo ejecutar link_customer_to_auth_user';
      END IF;
    END IF;

    PERFORM set_config('request.jwt.claims', '', true);
    RAISE EXCEPTION 's3_sentinel' USING ERRCODE = 'ZZ001';
  EXCEPTION WHEN SQLSTATE 'ZZ001' THEN
    NULL;  -- esperado: fixtures, GUCs, tenants y DDL de prueba deshechos
  END;

  IF v_fail <> '' THEN
    RAISE EXCEPTION E'S3 VERIFY FAIL (comportamiento):%', v_fail;
  END IF;
END
$verify_behavior$;
