-- =============================================================================
-- Consulta batch del catalogo por product_key (change historial-y-repetir-pedidos, slice S2)
--
-- Que hace
--   store_get_products_by_keys(p_tenant_id, p_keys): devuelve, para hasta 30 product_key, el MISMO
--   contrato de columnas seguras que store_get_product / store_list_products (product_key, name,
--   caliber, quality, price, image_url, availability), leyendo de store_catalog_groups. Es decir:
--     * precio vigente y disponibilidad EXACTAMENTE como los muestra el catalogo (grupo activo;
--       precio del lote activo mas antiguo con stock; 'Agotado' si no queda stock);
--     * solo tenants con store_enabled y activos (si no, 0 filas);
--     * NUNCA stock exacto, costos, proveedor, marca, lotes ni ids.
--   Sirve a "Repetir pedido": una sola llamada resuelve los items del historial contra el
--   catalogo actual (por key, nunca por id de lote). El checkout sigue revalidando precio y stock.
--
-- Contrato
--   * p_keys NULL                -> SW005 invalid_items (sin datos).
--   * cardinality(p_keys) > 30   -> SW004 too_many_items (sin datos). Array vacio -> 0 filas.
--   * Cada key se normaliza con lower(btrim()) y se deduplica; elementos NULL se ignoran.
--   * Keys ausentes (inactivas, renombradas, de otro tenant) se omiten sin error.
--
-- Seguridad: SECURITY DEFINER + search_path fijo; REVOKE ALL FROM PUBLIC/anon/authenticated y GRANT
-- explicito a anon y authenticated (igual que store_get_product). La funcion interna
-- store_catalog_groups sigue sin EXECUTE para esos roles (la llama el dueno via DEFINER).
-- No modifica datos. Idempotente (CREATE OR REPLACE).
--
-- Dependencias: no usa store_product_key (S1): el product_key ya sale de store_catalog_groups.
--
-- Rollback: supabase/rollback/20261218100000_rpc_productos_por_keys.down.sql
-- =============================================================================

CREATE OR REPLACE FUNCTION public.store_get_products_by_keys(
  p_tenant_id uuid,
  p_keys      text[]
)
RETURNS TABLE (
  product_key  text,
  name         text,
  caliber      text,
  quality      text,
  price        numeric,
  image_url    text,
  availability text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
#variable_conflict use_column
BEGIN
  IF p_keys IS NULL THEN
    RAISE EXCEPTION 'invalid_items' USING ERRCODE = 'SW005';
  END IF;
  IF cardinality(p_keys) > 30 THEN
    RAISE EXCEPTION 'too_many_items' USING ERRCODE = 'SW004';
  END IF;

  RETURN QUERY
  SELECT g.product_key, g.name, g.caliber, g.quality, g.price, g.image_url, g.availability
    FROM public.store_catalog_groups(p_tenant_id) g
   WHERE g.product_key IN (
           SELECT DISTINCT lower(btrim(u.k))
             FROM unnest(p_keys) AS u(k)
            WHERE u.k IS NOT NULL
         )
   ORDER BY g.name, g.caliber, g.quality, g.product_key;
END;
$$;

REVOKE ALL ON FUNCTION public.store_get_products_by_keys(uuid, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.store_get_products_by_keys(uuid, text[]) TO anon, authenticated;

-- >>> AUTOVERIFICACION

-- -----------------------------------------------------------------------------
-- AUTOVERIFICACION A: catalogo (firma, DEFINER, STABLE, search_path, privilegios, texto)
-- -----------------------------------------------------------------------------
DO $verify_catalog$
DECLARE
  v_oid oid;
  v_src text;
  v_n   int;
BEGIN
  v_oid := to_regprocedure('public.store_get_products_by_keys(uuid,text[])');
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'S2 VERIFY FAIL: no existe store_get_products_by_keys(uuid, text[])';
  END IF;
  IF (SELECT count(*) FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
       WHERE ns.nspname = 'public' AND p.proname = 'store_get_products_by_keys') <> 1 THEN
    RAISE EXCEPTION 'S2 VERIFY FAIL: store_get_products_by_keys debe existir exactamente una vez (sin sobrecargas)';
  END IF;

  -- columnas del RETURNS: exactamente las seguras, en orden
  IF pg_get_function_result(v_oid) <>
     'TABLE(product_key text, name text, caliber text, quality text, price numeric, image_url text, availability text)' THEN
    RAISE EXCEPTION 'S2 VERIFY FAIL: columnas inesperadas: %', pg_get_function_result(v_oid);
  END IF;

  -- DEFINER + STABLE + search_path fijo
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p
     WHERE p.oid = v_oid AND p.prosecdef AND p.provolatile = 's'
       AND p.proconfig IS NOT NULL
       AND EXISTS (SELECT 1 FROM unnest(p.proconfig) c WHERE c ILIKE 'search_path=%public%pg_temp%')
  ) THEN
    RAISE EXCEPTION 'S2 VERIFY FAIL: debe ser SECURITY DEFINER, STABLE y con search_path fijo';
  END IF;

  -- privilegios: anon y authenticated si; PUBLIC no
  IF NOT has_function_privilege('anon', v_oid, 'EXECUTE')
     OR NOT has_function_privilege('authenticated', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'S2 VERIFY FAIL: debe ser ejecutable por anon y authenticated';
  END IF;
  SELECT count(*) INTO v_n
    FROM pg_proc p, LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
   WHERE p.oid = v_oid AND a.grantee = 0;
  IF v_n <> 0 THEN
    RAISE EXCEPTION 'S2 VERIFY FAIL: sigue ejecutable por PUBLIC';
  END IF;

  -- la funcion interna del catalogo no se expuso por accidente
  IF has_function_privilege('anon', 'public.store_catalog_groups(uuid)'::regprocedure, 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.store_catalog_groups(uuid)'::regprocedure, 'EXECUTE') THEN
    RAISE EXCEPTION 'S2 VERIFY FAIL: store_catalog_groups no debe ser ejecutable por anon/authenticated';
  END IF;

  -- texto: lee del catalogo, valida los limites, normaliza y nunca toca columnas internas
  SELECT p.prosrc INTO v_src FROM pg_proc p WHERE p.oid = v_oid;
  IF v_src !~* 'store_catalog_groups' OR v_src !~* 'SW004' OR v_src !~* 'SW005'
     OR v_src !~* 'cardinality\(p_keys\)\s*>\s*30' OR v_src !~* 'lower\(btrim\(' THEN
    RAISE EXCEPTION 'S2 VERIFY FAIL: el cuerpo debe leer store_catalog_groups, validar <= 30 keys (SW004/SW005) y normalizar con lower(btrim())';
  END IF;
  IF v_src ~* '\ycost\y' OR v_src ~* 'available_quantity' OR v_src ~* 'shipment' OR v_src ~* 'supplier'
     OR v_src ~* 'user_metadata' OR v_src ~* 'app_metadata' THEN
    RAISE EXCEPTION 'S2 VERIFY FAIL: el cuerpo no debe tocar costos, stock, lotes, proveedor ni metadata del JWT';
  END IF;
END
$verify_catalog$;

-- -----------------------------------------------------------------------------
-- AUTOVERIFICACION B: comportamiento con fixtures (se deshacen con el centinela ZZ001)
-- Si no se pueden crear los fixtures se omite con NOTICE (igual que las migraciones anteriores);
-- una asercion que falle SI aborta la migracion.
-- -----------------------------------------------------------------------------
DO $verify_behavior$
DECLARE
  v_stamp text := 'zzs2-' || substr(gen_random_uuid()::text, 1, 8);
  tA uuid := gen_random_uuid();   -- tienda habilitada
  tB uuid := gen_random_uuid();   -- tienda deshabilitada
  tX uuid := gen_random_uuid();   -- inexistente
  v_ready boolean := false;
  v_fail  text := '';
  v_n     int;
  v_state text;
  v_keys  text[];
  v_json  jsonb;
  v_one   record;
  kM text := md5(lower('ZZ Manzana') || '|C1|Q1');
  kP text := md5(lower('ZZ Pera') || '|C2|Q1');
  kK text := md5(lower('ZZ Kiwi') || '|C9|Q2');
  kU text := md5(lower('ZZ Uva') || '|C1|Q1');     -- inactiva
  kB text := md5(lower('ZZ Mango') || '|C1|Q1');   -- otro tenant
  rM record; rP record; rK record;
BEGIN
  BEGIN  -- sub-bloque revertible (centinela ZZ001)
    BEGIN
      INSERT INTO public.tenants (id, name) VALUES (tA, v_stamp || ' A'), (tB, v_stamp || ' B');
      UPDATE public.tenants SET store_enabled = false WHERE store_enabled;  -- solo dentro del sub-bloque
      UPDATE public.tenants SET store_enabled = true WHERE id = tA;

      INSERT INTO public.products (tenant_id, name, brand, caliber, quality, shipment_number, available_quantity, price, status, entry_date, image_url)
      VALUES
        (tA, 'ZZ Manzana', 'MarcaViejaSecreta', 'C1', 'Q1', 'ZZ-S2-OLD', 3.00, 10.00, 'active', DATE '2026-01-01', 'https://img.test/zz-old.webp'),
        (tA, 'ZZ Manzana', 'MarcaNuevaSecreta', 'C1', 'Q1', 'ZZ-S2-NEW', 5.00, 12.00, 'active', DATE '2026-02-01', NULL),
        (tA, 'ZZ MANZANA', 'OtraMarca',         'C1', 'Q1', 'ZZ-S2-MID', 1.00, 11.00, 'active', DATE '2026-01-15', NULL),
        (tA, 'ZZ Pera', 'MarcaP1', 'C2', 'Q1', 'ZZ-S2-P1', 0.00, 7.00, 'active', DATE '2026-01-01', NULL),
        (tA, 'ZZ Pera', 'MarcaP2', 'C2', 'Q1', 'ZZ-S2-P2', 0.00, 9.00, 'active', DATE '2026-03-01', NULL),
        (tA, 'ZZ Uva',  'MarcaU',  'C1', 'Q1', 'ZZ-S2-U1', 50.00, 5.00, 'inactive', DATE '2026-01-01', NULL),
        (tA, 'ZZ Kiwi', 'MarcaK',  'C9', 'Q2', 'ZZ-S2-K1', 37.50, 4.25, 'active', DATE '2026-01-01', NULL),
        (tB, 'ZZ Mango', 'MarcaM', 'C1', 'Q1', 'ZZ-S2-M1', 20.00, 6.00, 'active', DATE '2026-01-01', NULL);
      v_ready := true;
    EXCEPTION WHEN OTHERS THEN
      RAISE NOTICE 'S2 VERIFY: no se pudieron crear los fixtures (%): se omite el bloque de comportamiento', SQLERRM;
    END;

    IF v_ready THEN
      -- ---------------------------------------------------------------- anon
      PERFORM set_config('request.jwt.claims', jsonb_build_object('role', 'anon')::text, true);
      EXECUTE 'SET LOCAL ROLE anon';

      -- K1 keys validas: Manzana (agrupada, 10.00 = lote antiguo con stock), Pera (Agotado, 9.00), Kiwi
      SELECT count(*) INTO v_n FROM public.store_get_products_by_keys(tA, ARRAY[kM, kP, kK]);
      IF v_n <> 3 THEN v_fail := v_fail || format(E'\n - K1 keys validas: %s filas (esp 3)', v_n); END IF;
      SELECT * INTO rM FROM public.store_get_products_by_keys(tA, ARRAY[kM, kP, kK]) x WHERE x.product_key = kM;
      SELECT * INTO rP FROM public.store_get_products_by_keys(tA, ARRAY[kM, kP, kK]) x WHERE x.product_key = kP;
      SELECT * INTO rK FROM public.store_get_products_by_keys(tA, ARRAY[kM, kP, kK]) x WHERE x.product_key = kK;
      IF rM.product_key IS NULL OR rM.availability <> 'Disponible' OR rM.price IS DISTINCT FROM 10.00
         OR rM.caliber <> 'C1' OR rM.quality <> 'Q1' OR rM.image_url IS DISTINCT FROM 'https://img.test/zz-old.webp' THEN
        v_fail := v_fail || format(E'\n - K1b manzana: disp=%s precio=%s (esp Disponible, 10.00)', rM.availability, rM.price);
      END IF;
      IF rP.product_key IS NULL OR rP.availability <> 'Agotado' OR rP.price IS DISTINCT FROM 9.00 THEN
        v_fail := v_fail || format(E'\n - K1c pera: disp=%s precio=%s (esp Agotado, 9.00)', rP.availability, rP.price);
      END IF;
      IF rK.product_key IS NULL OR rK.availability <> 'Disponible' OR rK.price IS DISTINCT FROM 4.25 THEN
        v_fail := v_fail || format(E'\n - K1d kiwi: disp=%s precio=%s (esp Disponible, 4.25)', rK.availability, rK.price);
      END IF;

      -- K2 key inexistente / inactiva / de otro tenant: sin fila y sin error (triangulado con K1)
      SELECT count(*) INTO v_n FROM public.store_get_products_by_keys(tA, ARRAY[kM, md5('no-existe'), kU, kB]);
      IF v_n <> 1 THEN v_fail := v_fail || format(E'\n - K2 keys ausentes/inactivas/ajenas: %s filas (esp 1: solo Manzana)', v_n); END IF;

      -- K3 normalizacion: mayusculas, espacios y duplicados colapsan a UNA fila
      SELECT count(*) INTO v_n FROM public.store_get_products_by_keys(tA, ARRAY[upper(kM), '  ' || kM || ' ', kM, NULL]);
      IF v_n <> 1 THEN v_fail := v_fail || format(E'\n - K3 normalizacion/duplicados: %s filas (esp 1)', v_n); END IF;

      -- K4 limites: 30 keys OK; 31 keys SW004; NULL SW005; vacio = 0 filas
      SELECT count(*) INTO v_n FROM public.store_get_products_by_keys(tA, (SELECT array_agg(md5(i::text)) FROM generate_series(1, 30) i));
      IF v_n <> 0 THEN v_fail := v_fail || format(E'\n - K4a 30 keys inexistentes: %s filas (esp 0 y sin error)', v_n); END IF;

      v_state := 'OK';
      BEGIN
        PERFORM 1 FROM public.store_get_products_by_keys(tA, (SELECT array_agg(md5(i::text)) FROM generate_series(1, 30) i) || ARRAY[kM]);
      EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
      END;
      IF v_state IS DISTINCT FROM 'SW004' THEN
        v_fail := v_fail || format(E'\n - K4b 31 keys debia dar SW004 y dio %s', v_state);
      END IF;

      v_state := 'OK';
      BEGIN
        PERFORM 1 FROM public.store_get_products_by_keys(tA, NULL);
      EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
      END;
      IF v_state IS DISTINCT FROM 'SW005' THEN
        v_fail := v_fail || format(E'\n - K4c keys NULL debia dar SW005 y dio %s', v_state);
      END IF;

      SELECT count(*) INTO v_n FROM public.store_get_products_by_keys(tA, ARRAY[]::text[]);
      IF v_n <> 0 THEN v_fail := v_fail || format(E'\n - K4d array vacio: %s filas (esp 0)', v_n); END IF;

      -- K5 tenant deshabilitado / inexistente / NULL: sin datos aunque la key exista
      SELECT count(*) INTO v_n FROM public.store_get_products_by_keys(tB, ARRAY[kB]);
      IF v_n <> 0 THEN v_fail := v_fail || format(E'\n - K5a tienda deshabilitada devolvio %s filas', v_n); END IF;
      SELECT count(*) INTO v_n FROM public.store_get_products_by_keys(tX, ARRAY[kM]);
      IF v_n <> 0 THEN v_fail := v_fail || format(E'\n - K5b tenant inexistente devolvio %s filas', v_n); END IF;
      SELECT count(*) INTO v_n FROM public.store_get_products_by_keys(NULL, ARRAY[kM]);
      IF v_n <> 0 THEN v_fail := v_fail || format(E'\n - K5c tenant NULL devolvio %s filas', v_n); END IF;

      -- K6 payload minimo: llaves exactas y sin fuga (stock, marca, lote, ids, tenant)
      SELECT array_agg(DISTINCT k ORDER BY k) INTO v_keys
        FROM public.store_get_products_by_keys(tA, ARRAY[kM, kP, kK]) x, LATERAL jsonb_object_keys(to_jsonb(x)) k;
      IF v_keys IS DISTINCT FROM ARRAY['availability', 'caliber', 'image_url', 'name', 'price', 'product_key', 'quality'] THEN
        v_fail := v_fail || format(E'\n - K6a llaves del payload: %s', v_keys);
      END IF;
      SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) INTO v_json FROM public.store_get_products_by_keys(tA, ARRAY[kM, kP, kK]) x;
      IF v_json = '[]'::jsonb THEN
        v_fail := v_fail || E'\n - K6b payload vacio: la verificacion de fuga no es significativa';
      END IF;
      IF v_json::text LIKE '%37.5%' OR v_json::text ILIKE '%Secreta%' OR v_json::text ILIKE '%ZZ-S2-%'
         OR v_json::text LIKE '%' || tA::text || '%' THEN
        v_fail := v_fail || E'\n - K6c el JSON expone stock, marca, lote o tenant';
      END IF;

      -- K7 consistencia con el catalogo: mismo precio/disponibilidad que store_get_product por key
      FOR v_n IN 1..3 LOOP
        SELECT * INTO v_one FROM public.store_get_product(tA, (ARRAY[kM, kP, kK])[v_n]);
        IF NOT EXISTS (
          SELECT 1 FROM public.store_get_products_by_keys(tA, ARRAY[kM, kP, kK]) x
           WHERE x.product_key = v_one.product_key AND x.price IS NOT DISTINCT FROM v_one.price
             AND x.availability = v_one.availability AND x.name = v_one.name
        ) THEN
          v_fail := v_fail || format(E'\n - K7 la key % difiere del catalogo (store_get_product)', (ARRAY[kM, kP, kK])[v_n]);
        END IF;
      END LOOP;

      -- K8 acceso directo a products como anon: sin filas o sin privilegio (no se abrio nada)
      v_n := 0;
      BEGIN
        SELECT count(*) INTO v_n FROM public.products;
      EXCEPTION WHEN insufficient_privilege THEN v_n := 0;
      END;
      IF v_n <> 0 THEN v_fail := v_fail || format(E'\n - K8 anon vio %s filas de products por SELECT directo', v_n); END IF;

      EXECUTE 'RESET ROLE';

      -- ---------------------------------------------------------------- authenticated
      PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
      EXECUTE 'SET LOCAL ROLE authenticated';
      SELECT count(*) INTO v_n FROM public.store_get_products_by_keys(tA, ARRAY[kM, kP, kK]);
      IF v_n <> 3 THEN v_fail := v_fail || format(E'\n - K9a authenticated: %s filas (esp 3)', v_n); END IF;
      SELECT count(*) INTO v_n FROM public.store_get_products_by_keys(tB, ARRAY[kB]);
      IF v_n <> 0 THEN v_fail := v_fail || format(E'\n - K9b authenticated vio %s filas de una tienda deshabilitada', v_n); END IF;
      EXECUTE 'RESET ROLE';
    END IF;

    PERFORM set_config('request.jwt.claims', '', true);
    RAISE EXCEPTION 's2_sentinel' USING ERRCODE = 'ZZ001';
  EXCEPTION WHEN SQLSTATE 'ZZ001' THEN
    NULL;  -- esperado: fixtures, GUCs y rol deshechos
  END;

  IF v_fail <> '' THEN
    RAISE EXCEPTION E'S2 VERIFY FAIL (comportamiento):%', v_fail;
  END IF;
END
$verify_behavior$;
