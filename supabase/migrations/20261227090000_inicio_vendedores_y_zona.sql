-- =============================================================================
-- R6b - Inicio: Ventas por vendedor + zona horaria de get_sales_trend (change: rediseno-r6b-inicio-db)
--
-- PROBLEMA
--   get_sales_trend (20261216090000) ancla "hoy" en la fecha UTC de la base y usa el offset de TEXTO
--   '-06:00', que en Postgres es POSIX (signo invertido: +6h). Evidencia en PRODUCCION (2026-12-15 23:18
--   UTC, session_tz=UTC): entre las 18:00 y las 24:00 hora SV la serie incluye el dia de "manana" mientras
--   los filtros caen en el dia correcto por doble inversion => la serie y los filtros discrepan un dia.
--   Ademas el Inicio no tiene el panel "Ventas por vendedor" del PDF y los vendedores no tienen
--   reportes.view (get_report_sellers no les sirve y cuenta Pending).
--
-- QUE HACE
--   * sales_trend_series(p_tenant_id uuid, p_seller_id uuid, p_days int, p_today date) RETURNS jsonb
--       Helper INTERNO, SECURITY INVOKER, STABLE, search_path fijo. EXECUTE solo service_role (y su
--       duenio). Sin autorizacion propia: NUNCA se expone a clientes. Recibe "hoy" (fecha SV) como
--       argumento para que los bordes de dia sean verificables con fixtures deterministas.
--       Zona IANA 'America/El_Salvador'; limites timestamptz en medianoches SV:
--         [ (hoy - 2N + 1) 00:00 SV , (hoy + 1) 00:00 SV )
--       Serie actual = N dias terminando en hoy; espejo = los N dias anteriores (mismo formato de salida:
--       [{fullDate, label, current, previous}] ordenado por fecha). p_seller_id NULL = todo el tenant.
--       Argumentos invalidos (tenant/hoy NULL, dias NULL o fuera de 1..366) => 22023.
--   * get_sales_trend(p_tenant_id, p_user_id, p_roles, p_days): MISMA firma, retorno, DEFINER,
--       search_path y privilegios. assert_internal_user + scope por rol (admin/supervisor => todo; si no,
--       solo auth.uid()) y delega en el helper con hoy = (now() AT TIME ZONE 'America/El_Salvador')::date.
--       Diferencias observables: (1) entre 18:00 y 24:00 SV la serie termina en el dia SV correcto;
--       (2) p_days NULL o fuera de 1..366 => 22023 (antes devolvia basura); (3) jsonb_agg con ORDER BY.
--   * get_home_sellers(p_tenant_id uuid, p_start_date timestamptz, p_end_date timestamptz) RETURNS jsonb
--       SECURITY DEFINER, assert_internal_user + has_permission('pedidos', 'view') (42501). NO exige
--       reportes.view. Bounds NULL o start > end => 22023. Solo ventas D2 (Approved | In Preparation |
--       Delivered) del MISMO tenant con created_at BETWEEN bounds (inclusivo). Filas
--       [{seller_id, seller_name, orders_count, total_sales, avg_ticket}] ordenadas total desc, nombre asc.
--       Filas = (perfiles admin/supervisor/vendedor ACTIVOS del tenant, aunque tengan $0)
--               UNION (todo seller_id con ventas D2 de ESTE tenant en la ventana, sea cual sea el tenant o
--               el estado de su perfil; nombre desde user_profiles o 'Vendedor sin nombre').
--       Asi la suma de vendedores = suma de la serie actual de get_sales_trend para la misma ventana, y un
--       perfil de otro tenant SIN ventas en este tenant nunca aparece. Un perfil inactivo aparece solo si
--       vendio en la ventana. admin/supervisor ven todo el tenant; cualquier otro rol solo su fila.
--       p_tenant_id NULL => se usa el tenant del llamador (claims), igual que el resto de RPC con
--       assert_internal_user; un tenant distinto del de las claims => 42501.
--       EXECUTE: authenticated, service_role (no PUBLIC/anon).
--
-- lock_timeout 3s: la exposicion real es el UPDATE de filas de public.tenants (store_enabled) en los
--   fixtures de la autoverificacion B, ademas del CREATE OR REPLACE de get_sales_trend. Si hay trafico que
--   retiene esos locks, la migracion falla rapido (reintentar) en vez de encolar.
--
-- AUTOVERIFICACION (cualquier fallo => RAISE EXCEPTION => rollback total)
--   A. catalogo: zona IANA presente y UTC-6; firmas, retorno, DEFINER/INVOKER, STABLE del helper,
--      search_path fijo, privilegios (helper: solo service_role; RPCs: authenticated + service_role, sin
--      PUBLIC/anon), el duenio de get_sales_trend puede ejecutar el helper, marcadores del cuerpo
--      (America/El_Salvador, sin fecha UTC ni '-06:00', filtro D2, guardas 42501/22023).
--   B. comportamiento con fixtures (centinela ZZ001, todo se deshace). Solo se omite (NOTICE con el
--      motivo) si no hay privilegio para escribir en auth.users (42501). Cubre: bordes SV con
--      p_today = 2026-12-15 (23:30 SV del 14, 00:30 / 19:00 / 23:30 SV del 15, sin punto del 16, inicio
--      de ventana al espejo, borde inferior del espejo), D2, scope por vendedor, 22023 del helper, helper
--      no ejecutable por authenticated/anon; vendedores: D2 60/3, bordes de ventana SV, $0, inactivo sin
--      ventas oculto / con ventas visible, despachador sin ventas oculto, orden, forma, vendedor ve solo su
--      fila, supervisor ve todo, sin pedidos.view => 42501, otro tenant => 42501, anon => 42501, cliente
--      de tienda => 42501, bounds NULL / invertidos => 22023, pedido de otro tenant con el mismo vendedor
--      no se cuela, suma vendedores = suma serie actual; wrapper con now(): ultimo fullDate = hoy SV,
--      ninguno posterior, scope admin/vendedor, suma = vendedores en la misma ventana SV, otro tenant 42501.
--
-- Rollback: supabase/rollback/20261227090000_inicio_vendedores_y_zona.down.sql
-- Requiere: 20261216090000_dashboard_ventas_solo_confirmadas.sql (get_sales_trend vigente),
--           assert_internal_user (20261129090000), has_permission (20261124090000).
-- Orden de push: 20261225 (R3b) -> 20261226 (bot) -> 20261227 (esta).
-- =============================================================================

BEGIN;

SET LOCAL lock_timeout = '3s';

-- >>> IMPLEMENTACION

-- -----------------------------------------------------------------------------
-- 1. Helper interno: serie diaria en hora SV con "hoy" inyectado
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sales_trend_series(
    p_tenant_id UUID,
    p_seller_id UUID,
    p_days INT,
    p_today DATE
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
    c_tz CONSTANT TEXT := 'America/El_Salvador';
    v_cur_start DATE;
    v_prev_start DATE;
    v_result JSONB;
BEGIN
    IF p_tenant_id IS NULL OR p_today IS NULL OR p_days IS NULL OR p_days < 1 OR p_days > 366 THEN
        RAISE EXCEPTION 'invalid_arguments: sales_trend_series(tenant, seller, dias 1..366, hoy)' USING ERRCODE = '22023';
    END IF;

    v_cur_start  := p_today - (p_days - 1);   -- primer dia del periodo actual (fecha SV)
    v_prev_start := v_cur_start - p_days;      -- primer dia del periodo espejo (fecha SV)

    WITH day_series AS (
        SELECT (v_cur_start + i)::date AS day_date
        FROM generate_series(0, p_days - 1) AS i
    ),
    orders_data AS (
        -- Pedidos de ambos periodos (actual y espejo), con limites en medianoches SV
        SELECT
            (o.created_at AT TIME ZONE c_tz)::date AS order_date,
            o.total_amount
        FROM public.orders o
        WHERE o.tenant_id = p_tenant_id
          AND o.status IN ('Approved', 'In Preparation', 'Delivered')
          AND o.created_at >= (v_prev_start::timestamp AT TIME ZONE c_tz)
          AND o.created_at <  ((p_today + 1)::timestamp AT TIME ZONE c_tz)
          AND (p_seller_id IS NULL OR o.seller_id = p_seller_id)
    ),
    current_agg AS (
        SELECT order_date, SUM(total_amount) AS total
        FROM orders_data
        WHERE order_date >= v_cur_start
        GROUP BY 1
    ),
    previous_agg AS (
        SELECT (order_date + p_days)::date AS matching_date, SUM(total_amount) AS total
        FROM orders_data
        WHERE order_date < v_cur_start
        GROUP BY 1
    )
    SELECT jsonb_agg(jsonb_build_object(
        'fullDate', ds.day_date::text,
        'label', to_char(ds.day_date, 'DD Mon'), -- Formato ej: "18 Mar"
        'current', COALESCE(ca.total, 0),
        'previous', COALESCE(pa.total, 0)
    ) ORDER BY ds.day_date) INTO v_result
    FROM day_series ds
    LEFT JOIN current_agg ca ON ds.day_date = ca.order_date
    LEFT JOIN previous_agg pa ON ds.day_date = pa.matching_date;

    RETURN COALESCE(v_result, '[]'::jsonb);
END;
$$;

REVOKE ALL ON FUNCTION public.sales_trend_series(UUID, UUID, INT, DATE) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sales_trend_series(UUID, UUID, INT, DATE) TO service_role;

-- -----------------------------------------------------------------------------
-- 2. get_sales_trend: misma firma / retorno / DEFINER / search_path / privilegios; hoy en hora SV
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_sales_trend(
    p_tenant_id UUID,
    p_user_id UUID,
    p_roles TEXT[],
    p_days INT -- Generalmente 7, 30 o 90
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_tenant UUID;
    v_uid UUID := auth.uid();
    v_is_admin BOOLEAN;
BEGIN
    -- p_user_id / p_roles se ignoran: usuario, tenant y roles salen de las claims
    v_tenant := public.assert_internal_user(p_tenant_id);
    v_is_admin := ('admin' = ANY(public.get_auth_roles())) OR ('supervisor' = ANY(public.get_auth_roles()));

    RETURN public.sales_trend_series(
        v_tenant,
        CASE WHEN v_is_admin THEN NULL ELSE v_uid END,
        p_days,
        (now() AT TIME ZONE 'America/El_Salvador')::date
    );
END;
$$;

REVOKE ALL ON FUNCTION public.get_sales_trend(UUID, UUID, TEXT[], INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_sales_trend(UUID, UUID, TEXT[], INT) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 3. get_home_sellers: ventas D2 por vendedor para el Inicio (pedidos.view, sin reportes.view)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_home_sellers(
    p_tenant_id UUID,
    p_start_date TIMESTAMPTZ,
    p_end_date TIMESTAMPTZ
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_tenant UUID;
    v_uid UUID := auth.uid();
    v_all BOOLEAN;
    v_result JSONB;
BEGIN
    -- personal interno ACTIVO del tenant de las claims + permiso de ver pedidos (si no => 42501).
    -- p_tenant_id NULL => el tenant del llamador (claims); distinto del de las claims => 42501.
    v_tenant := public.assert_internal_user(p_tenant_id);
    IF NOT public.has_permission('pedidos', 'view') THEN
        RAISE EXCEPTION 'c0_guard: sin permiso pedidos.view' USING ERRCODE = '42501';
    END IF;

    IF p_start_date IS NULL OR p_end_date IS NULL OR p_start_date > p_end_date THEN
        RAISE EXCEPTION 'invalid_range: se esperan p_start_date <= p_end_date (no NULL)' USING ERRCODE = '22023';
    END IF;

    v_all := ('admin' = ANY(public.get_auth_roles())) OR ('supervisor' = ANY(public.get_auth_roles()));

    WITH sales AS (
        -- ventas D2 de ESTE tenant en la ventana, por vendedor (mismo universo que la serie de ventas)
        SELECT o.seller_id AS sid, COUNT(o.id) AS n_orders, SUM(o.total_amount) AS amount
        FROM public.orders o
        WHERE o.tenant_id = v_tenant
          AND o.status IN ('Approved', 'In Preparation', 'Delivered')
          AND o.created_at BETWEEN p_start_date AND p_end_date
          AND o.seller_id IS NOT NULL
        GROUP BY o.seller_id
    ),
    candidates AS (
        -- perfiles de venta ACTIVOS del tenant: aparecen aunque tengan $0
        SELECT up.id AS sid
        FROM public.user_profiles up
        WHERE up.tenant_id = v_tenant
          AND up.role && ARRAY['admin', 'supervisor', 'vendedor']::TEXT[]
          AND COALESCE(up.is_active, true)
        UNION
        -- cualquiera que vendio en ESTE tenant (perfil inactivo, sin rol de venta o de otro tenant)
        SELECT s.sid FROM sales s
    )
    SELECT jsonb_agg(t ORDER BY t.total_sales DESC, t.seller_name ASC) INTO v_result
    FROM (
        SELECT
            c.sid AS seller_id,
            COALESCE(up.full_name, 'Vendedor sin nombre') AS seller_name,
            COALESCE(s.n_orders, 0) AS orders_count,
            COALESCE(s.amount, 0) AS total_sales,
            CASE
                WHEN COALESCE(s.n_orders, 0) > 0 THEN ROUND(s.amount / s.n_orders, 2)
                ELSE 0
            END AS avg_ticket
        FROM candidates c
        LEFT JOIN sales s ON s.sid = c.sid
        LEFT JOIN public.user_profiles up ON up.id = c.sid
        WHERE v_all OR c.sid = v_uid
    ) t;

    RETURN COALESCE(v_result, '[]'::jsonb);
END;
$$;

REVOKE ALL ON FUNCTION public.get_home_sellers(UUID, TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_home_sellers(UUID, TIMESTAMPTZ, TIMESTAMPTZ) TO authenticated, service_role;

-- >>> AUTOVERIFICACION

-- -----------------------------------------------------------------------------
-- AUTOVERIFICACION A: catalogo
-- -----------------------------------------------------------------------------
DO $verify_catalog$
DECLARE
  r       record;
  v_oid   oid;
  v_hoid  oid;
  v_n     int;
  v_src   text;
BEGIN
  -- zona IANA disponible y con el offset esperado (UTC-6, sin horario de verano)
  IF NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = 'America/El_Salvador') THEN
    RAISE EXCEPTION 'R6B VERIFY FAIL: la zona America/El_Salvador no existe en pg_timezone_names';
  END IF;
  IF (TIMESTAMPTZ '2026-12-16 05:30:00+00' AT TIME ZONE 'America/El_Salvador') IS DISTINCT FROM TIMESTAMP '2026-12-15 23:30:00'
     OR (TIMESTAMP '2026-12-09 00:00:00' AT TIME ZONE 'America/El_Salvador') IS DISTINCT FROM TIMESTAMPTZ '2026-12-09 06:00:00+00' THEN
    RAISE EXCEPTION 'R6B VERIFY FAIL: America/El_Salvador no se comporta como UTC-6';
  END IF;

  FOR r IN SELECT * FROM (VALUES
      ('sales_trend_series', 'sales_trend_series(uuid,uuid,integer,date)',
       'p_tenant_id uuid, p_seller_id uuid, p_days integer, p_today date', false, false),
      ('get_sales_trend',    'get_sales_trend(uuid,uuid,text[],integer)',
       'p_tenant_id uuid, p_user_id uuid, p_roles text[], p_days integer', true, true),
      ('get_home_sellers',   'get_home_sellers(uuid,timestamptz,timestamptz)',
       'p_tenant_id uuid, p_start_date timestamp with time zone, p_end_date timestamp with time zone', true, true)
    ) AS t(fname, sig, fargs, fdefiner, fclient)
  LOOP
    SELECT count(*) INTO v_n
      FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
     WHERE ns.nspname = 'public' AND p.proname = r.fname;
    v_oid := to_regprocedure('public.' || r.sig);
    IF v_n <> 1 OR v_oid IS NULL THEN
      RAISE EXCEPTION 'R6B VERIFY FAIL: % debe existir exactamente una vez (hay %)', r.sig, v_n;
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_proc p
       WHERE p.oid = v_oid
         AND pg_get_function_arguments(p.oid) = r.fargs
         AND pg_get_function_result(p.oid) = 'jsonb'
         AND p.prosecdef = r.fdefiner
         AND p.proconfig @> ARRAY['search_path=public, pg_temp']
    ) THEN
      RAISE EXCEPTION 'R6B VERIFY FAIL: % cambio de firma (%), retorno jsonb, SECURITY % o search_path',
        r.sig, r.fargs, CASE WHEN r.fdefiner THEN 'DEFINER' ELSE 'INVOKER' END;
    END IF;

    -- privilegios: nunca PUBLIC/anon; service_role siempre; authenticated solo las RPC de cliente
    IF has_function_privilege('anon', v_oid, 'EXECUTE')
       OR NOT has_function_privilege('service_role', v_oid, 'EXECUTE')
       OR has_function_privilege('authenticated', v_oid, 'EXECUTE') IS DISTINCT FROM r.fclient THEN
      RAISE EXCEPTION 'R6B VERIFY FAIL: % privilegios EXECUTE incorrectos (authenticated esperado: %)', r.sig, r.fclient;
    END IF;
    SELECT count(*) INTO v_n
      FROM pg_proc p, LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
     WHERE p.oid = v_oid AND a.grantee = 0 AND a.privilege_type = 'EXECUTE';
    IF v_n <> 0 THEN
      RAISE EXCEPTION 'R6B VERIFY FAIL: % sigue ejecutable por PUBLIC', r.sig;
    END IF;

    SELECT p.prosrc INTO v_src FROM pg_proc p WHERE p.oid = v_oid;
    IF v_src ILIKE '%user_metadata%' OR v_src ILIKE '%app_metadata%' THEN
      RAISE EXCEPTION 'R6B VERIFY FAIL: % lee metadata del JWT directamente', r.sig;
    END IF;
    IF v_src ~* 'current_date' OR position('-06:00' IN v_src) > 0 THEN
      RAISE EXCEPTION 'R6B VERIFY FAIL: % usa la fecha UTC de la base o el offset POSIX ''-06:00''', r.sig;
    END IF;
  END LOOP;

  -- helper: STABLE, zona IANA, filtro D2, limite superior, 22023
  v_hoid := to_regprocedure('public.sales_trend_series(uuid,uuid,integer,date)');
  SELECT p.prosrc INTO v_src FROM pg_proc p WHERE p.oid = v_hoid;
  IF (SELECT p.provolatile FROM pg_proc p WHERE p.oid = v_hoid) <> 's' THEN
    RAISE EXCEPTION 'R6B VERIFY FAIL: sales_trend_series debe ser STABLE';
  END IF;
  IF position('''America/El_Salvador''' IN v_src) = 0
     OR position('status IN (''Approved'', ''In Preparation'', ''Delivered'')' IN v_src) = 0
     OR position('(p_today + 1)::timestamp AT TIME ZONE c_tz' IN v_src) = 0
     OR position('22023' IN v_src) = 0 THEN
    RAISE EXCEPTION 'R6B VERIFY FAIL: sales_trend_series sin zona SV, filtro D2, limite superior o guarda 22023';
  END IF;

  -- wrapper: guarda de tenant, hoy en hora SV, delega en el helper; su duenio puede ejecutar el helper
  SELECT p.prosrc INTO v_src FROM pg_proc p WHERE p.oid = to_regprocedure('public.get_sales_trend(uuid,uuid,text[],integer)');
  IF v_src NOT ILIKE '%assert_internal_user(p_tenant_id)%'
     OR position('now() AT TIME ZONE ''America/El_Salvador''' IN v_src) = 0
     OR position('public.sales_trend_series(' IN v_src) = 0 THEN
    RAISE EXCEPTION 'R6B VERIFY FAIL: get_sales_trend no valida el tenant, no usa hoy SV o no delega en sales_trend_series';
  END IF;
  IF NOT has_function_privilege(
       (SELECT p.proowner FROM pg_proc p WHERE p.oid = to_regprocedure('public.get_sales_trend(uuid,uuid,text[],integer)')),
       v_hoid, 'EXECUTE') THEN
    RAISE EXCEPTION 'R6B VERIFY FAIL: el duenio de get_sales_trend no puede ejecutar sales_trend_series';
  END IF;

  -- get_home_sellers: guardas, D2, mismo tenant en el join, regla de inactivos, sin reportes.view
  SELECT p.prosrc INTO v_src FROM pg_proc p WHERE p.oid = to_regprocedure('public.get_home_sellers(uuid,timestamptz,timestamptz)');
  IF v_src NOT ILIKE '%assert_internal_user(p_tenant_id)%'
     OR v_src NOT ILIKE '%has_permission(''pedidos'', ''view'')%'
     OR position('42501' IN v_src) = 0 OR position('22023' IN v_src) = 0 THEN
    RAISE EXCEPTION 'R6B VERIFY FAIL: get_home_sellers sin assert_internal_user + has_permission(pedidos, view) / 42501 / 22023';
  END IF;
  IF position('status IN (''Approved'', ''In Preparation'', ''Delivered'')' IN v_src) = 0
     OR position('o.tenant_id = v_tenant' IN v_src) = 0
     OR position('COALESCE(up.is_active, true)' IN v_src) = 0
     OR position('UNION' IN v_src) = 0
     OR v_src ~* 'reportes' THEN
    RAISE EXCEPTION 'R6B VERIFY FAIL: get_home_sellers sin filtro D2, sin tenant en las ventas, sin regla de inactivos, sin UNION de vendedores con ventas o dependiente de reportes';
  END IF;
END
$verify_catalog$;

-- -----------------------------------------------------------------------------
-- AUTOVERIFICACION B: comportamiento (JWT simulados + SET LOCAL ROLE; todo se deshace)
--   Tenant A (fechas fijas, hoy = 2026-12-15 SV; SV = UTC-6):
--     V (vendedor) 12 Dic 12:00 SV: Approved 10, In Preparation 20, Delivered 30, Pending 40,
--                                   Cancelled 50, Draft 60
--     W (vendedor), todos Approved:
--       e1  100  23:30 SV 14 Dic (05:30 UTC 15)  -> dia 14
--       e2  200  00:30 SV 15 Dic (06:30 UTC 15)  -> dia 15
--       e3  400  19:00 SV 15 Dic (01:00 UTC 16)  -> dia 15 (tarde SV)
--       e4  800  23:30 SV 15 Dic (05:30 UTC 16)  -> dia 15 (ultimo minuto de la ventana)
--       e5 1600  00:30 SV  9 Dic (06:30 UTC  9)  -> dia 9 (inicio de la ventana)
--       e6 3200  23:30 SV  8 Dic (05:30 UTC  9)  -> espejo (8 -> 15), fuera de vendedores
--       e7 6400  00:30 SV 16 Dic (06:30 UTC 16)  -> fuera de todo
--       e8 12800 23:30 SV  1 Dic (05:30 UTC  2)  -> fuera del espejo
--       e9 25600 00:30 SV  2 Dic (06:30 UTC  2)  -> espejo (2 -> 9)
--     I2 (vendedor INACTIVO) 13 Dic 12:00 SV: Delivered 5.  I1 (vendedor INACTIVO): sin ventas.
--     Z (vendedor activo): sin ventas.  D (despachador, pedidos.can_view = false): sin ventas.
--   Tenant B: admin B Approved 50000 el 15 Dic; pedido de B con seller_id = V (perfil de A) 70000: en B
--     aparece V con 70000 (suma vendedores B = serie B = 120000); en A, V sigue en 60 (no se cuela).
--   Tenant N (relativo a now()): vendedor NV Approved 7 (now-1h) y Pending 1000 (now-1h); admin NA
--     Delivered 3 (now-2d).
-- -----------------------------------------------------------------------------
DO $verify_behavior$
DECLARE
  c_anon   CONSTANT text := '{"role": "anon"}';
  c_tz     CONSTANT text := 'America/El_Salvador';
  c_sel    CONSTANT text := 'SELECT public.get_home_sellers(%L::uuid, %L::timestamptz, %L::timestamptz)::text';
  c_trend  CONSTANT text := 'SELECT public.get_sales_trend(%L::uuid, NULL::uuid, NULL::text[], %L::int)::text';
  c_ser    CONSTANT text := 'SELECT public.sales_trend_series(%L::uuid, NULL::uuid, %L::int, %L::date)::text';
  d_today  CONSTANT date := DATE '2026-12-15';
  w_start  CONSTANT timestamptz := TIMESTAMPTZ '2026-12-09 06:00:00+00';       --  9 Dic 00:00:00.000 SV
  w_end    CONSTANT timestamptz := TIMESTAMPTZ '2026-12-16 05:59:59.999+00';   -- 15 Dic 23:59:59.999 SV
  v_stamp  text := 'zzr6b-' || substr(gen_random_uuid()::text, 1, 8);
  v_fail   text := '';
  v_ready  boolean := false;
  v_err    text;
  tA uuid := gen_random_uuid();  tB uuid := gen_random_uuid();  tN uuid := gen_random_uuid();
  uAdm uuid := gen_random_uuid();   -- admin A
  uSup uuid := gen_random_uuid();   -- supervisor A
  uVen uuid := gen_random_uuid();   -- vendedor V (A)
  uVe2 uuid := gen_random_uuid();   -- vendedor W (A)
  uZer uuid := gen_random_uuid();   -- vendedor activo sin ventas (A)
  uIn1 uuid := gen_random_uuid();   -- vendedor INACTIVO sin ventas (A)
  uIn2 uuid := gen_random_uuid();   -- vendedor INACTIVO con una venta (A)
  uDes uuid := gen_random_uuid();   -- despachador sin pedidos.view (A)
  uAdB uuid := gen_random_uuid();   -- admin B
  uNA  uuid := gen_random_uuid();   -- admin N
  uNV  uuid := gen_random_uuid();   -- vendedor N
  uCus uuid := gen_random_uuid();   -- cliente de tienda (sin perfil)
  cA uuid; cB uuid; cN uuid;
  jAdm text; jSup text; jVen text; jDes text; jAdB text; jNA text; jNV text; jCus text;
  v_res  text;
  v_j    jsonb;
  v_h    jsonb;
  v_sv   date;
  v_ws   timestamptz;
  v_we   timestamptz;
BEGIN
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

    -- ejecuta stmt como el duenio de la migracion (sin cambiar de rol); 'OK' o 'SQLSTATE|mensaje'
    CREATE FUNCTION pg_temp.zz_own(p_stmt text) RETURNS text LANGUAGE plpgsql AS $zz$
    DECLARE v_state text; v_msg text;
    BEGIN
      BEGIN
        EXECUTE p_stmt;
        v_state := 'OK';
      EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
        v_state := v_state || '|' || coalesce(v_msg, '');
      END;
      RETURN v_state;
    END $zz$;

    CREATE FUNCTION pg_temp.zz_chk(p_label text, p_ok boolean) RETURNS void LANGUAGE plpgsql AS $zz$
    BEGIN
      IF p_ok IS NOT TRUE THEN INSERT INTO zz_fail VALUES (p_label); END IF;
    END $zz$;

    -- espera SQLSTATE concreto
    CREATE FUNCTION pg_temp.zz_ex(p_label text, p_got text, p_state text) RETURNS void LANGUAGE plpgsql AS $zz$
    BEGIN
      IF split_part(p_got, '|', 1) IS DISTINCT FROM p_state THEN
        INSERT INTO zz_fail VALUES (format('%s: resultado "%s" (esperado %s)', p_label, p_got, p_state));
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

    -- valor de un punto de la serie (por fullDate); NULL si no existe
    CREATE FUNCTION pg_temp.zz_pt(p_j jsonb, p_date text, p_key text) RETURNS numeric LANGUAGE sql AS $zz$
      SELECT (e ->> p_key)::numeric FROM jsonb_array_elements(p_j) e WHERE e ->> 'fullDate' = p_date
    $zz$;

    -- suma de una clave numerica en un arreglo jsonb; NULL si el arreglo es NULL o vacio
    CREATE FUNCTION pg_temp.zz_sum(p_j jsonb, p_key text) RETURNS numeric LANGUAGE sql AS $zz$
      SELECT sum((e ->> p_key)::numeric) FROM jsonb_array_elements(p_j) e
    $zz$;

    -- fila de un vendedor; NULL si no aparece
    CREATE FUNCTION pg_temp.zz_row(p_j jsonb, p_id uuid) RETURNS jsonb LANGUAGE sql AS $zz$
      SELECT e FROM jsonb_array_elements(p_j) e WHERE e ->> 'seller_id' = p_id::text
    $zz$;

    -- ---------------------------------------------------------------- fixtures
    -- SOLO la escritura en auth.users puede omitirse, y SOLO por falta de privilegio (42501). Cualquier
    -- otro fallo de fixtures NO se captura: hace fallar el deploy en voz alta.
    UPDATE public.tenants SET store_enabled = false WHERE store_enabled;   -- handle_new_user no crea customers
    INSERT INTO public.tenants (id, name) VALUES (tA, v_stamp || ' A'), (tB, v_stamp || ' B'), (tN, v_stamp || ' N');

    BEGIN
      INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, email_confirmed_at)
      SELECT x.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v_stamp || '-' || x.tag || '@test.invalid',
             '', '{}'::jsonb, '{}'::jsonb, now(), now(), now()
        FROM (VALUES (uAdm, 'adm'), (uSup, 'sup'), (uVen, 'ven'), (uVe2, 've2'), (uZer, 'zer'), (uIn1, 'in1'),
                     (uIn2, 'in2'), (uDes, 'des'), (uAdB, 'adb'), (uNA, 'na'), (uNV, 'nv'), (uCus, 'cus')) AS x(id, tag);
      v_ready := true;
    EXCEPTION WHEN insufficient_privilege THEN
      v_err := SQLERRM;
      RAISE NOTICE 'R6B VERIFY: sin privilegio para crear usuarios de prueba en auth.users (%): se omite el bloque de comportamiento', v_err;
    END;

    IF v_ready THEN
      INSERT INTO public.user_profiles (id, tenant_id, role, full_name, email, is_active)
      VALUES (uAdm, tA, ARRAY['admin'],       'ZZ Admin',   v_stamp || '-adm@test.invalid', true),
             (uSup, tA, ARRAY['supervisor'],  'ZZ Super',   v_stamp || '-sup@test.invalid', true),
             (uVen, tA, ARRAY['vendedor'],    'ZZ Vend V',  v_stamp || '-ven@test.invalid', true),
             (uVe2, tA, ARRAY['vendedor'],    'ZZ Vend W',  v_stamp || '-ve2@test.invalid', true),
             (uZer, tA, ARRAY['vendedor'],    'ZZ Zero',    v_stamp || '-zer@test.invalid', true),
             (uIn1, tA, ARRAY['vendedor'],    'ZZ Inact1',  v_stamp || '-in1@test.invalid', false),
             (uIn2, tA, ARRAY['vendedor'],    'ZZ Inact2',  v_stamp || '-in2@test.invalid', false),
             (uDes, tA, ARRAY['despachador'], 'ZZ Desp',    v_stamp || '-des@test.invalid', true),
             (uAdB, tB, ARRAY['admin'],       'ZZ AdminB',  v_stamp || '-adb@test.invalid', true),
             (uNA,  tN, ARRAY['admin'],       'ZZ AdminN',  v_stamp || '-na@test.invalid',  true),
             (uNV,  tN, ARRAY['vendedor'],    'ZZ VendN',   v_stamp || '-nv@test.invalid',  true);

      -- matriz de pedidos explicita (no depende del seed); el despachador de A SIN pedidos.view
      INSERT INTO public.permission_matrix (tenant_id, role_name, resource, can_view, can_create, can_edit, can_delete, can_export, can_approve, view_scope, edit_scope, delete_scope)
      VALUES (tA, 'admin',       'pedidos', true,  true,  true,  true,  true,  true,  'all', 'all', 'all'),
             (tA, 'supervisor',  'pedidos', true,  true,  true,  true,  true,  true,  'all', 'all', 'all'),
             (tA, 'vendedor',    'pedidos', true,  true,  true,  false, true,  false, 'own', 'own', 'own'),
             (tA, 'despachador', 'pedidos', false, false, false, false, false, false, 'own', 'own', 'own'),
             (tB, 'admin',       'pedidos', true,  true,  true,  true,  true,  true,  'all', 'all', 'all'),
             (tN, 'admin',       'pedidos', true,  true,  true,  true,  true,  true,  'all', 'all', 'all'),
             (tN, 'vendedor',    'pedidos', true,  true,  true,  false, true,  false, 'own', 'own', 'own')
      ON CONFLICT (tenant_id, role_name, resource) DO UPDATE SET
        can_view = EXCLUDED.can_view, can_create = EXCLUDED.can_create, can_edit = EXCLUDED.can_edit,
        can_delete = EXCLUDED.can_delete, can_export = EXCLUDED.can_export, can_approve = EXCLUDED.can_approve,
        view_scope = EXCLUDED.view_scope, edit_scope = EXCLUDED.edit_scope, delete_scope = EXCLUDED.delete_scope;

      INSERT INTO public.customers (tenant_id, business_name, status) VALUES (tA, 'Cliente ZZ A', 'activo') RETURNING id INTO cA;
      INSERT INTO public.customers (tenant_id, business_name, status) VALUES (tB, 'Cliente ZZ B', 'activo') RETURNING id INTO cB;
      INSERT INTO public.customers (tenant_id, business_name, status) VALUES (tN, 'Cliente ZZ N', 'activo') RETURNING id INTO cN;

      -- pedidos internos, como duenio (contexto de confianza); subtotal y total_amount explicitos (el trigger
      -- recalcula total_amount = subtotal - descuento, aqui sin descuento => mismo valor)
      INSERT INTO public.orders (tenant_id, order_number, customer_id, seller_id, status, subtotal, total_amount, created_at) VALUES
        (tA, v_stamp || '-v1', cA, uVen, 'Approved',          10.00,    10.00, TIMESTAMPTZ '2026-12-12 18:00:00+00'),
        (tA, v_stamp || '-v2', cA, uVen, 'In Preparation',    20.00,    20.00, TIMESTAMPTZ '2026-12-12 18:00:00+00'),
        (tA, v_stamp || '-v3', cA, uVen, 'Delivered',         30.00,    30.00, TIMESTAMPTZ '2026-12-12 18:00:00+00'),
        (tA, v_stamp || '-v4', cA, uVen, 'Pending',           40.00,    40.00, TIMESTAMPTZ '2026-12-12 18:00:00+00'),
        (tA, v_stamp || '-v5', cA, uVen, 'Cancelled',         50.00,    50.00, TIMESTAMPTZ '2026-12-12 18:00:00+00'),
        (tA, v_stamp || '-v6', cA, uVen, 'Draft',             60.00,    60.00, TIMESTAMPTZ '2026-12-12 18:00:00+00'),
        (tA, v_stamp || '-e1', cA, uVe2, 'Approved',         100.00,   100.00, TIMESTAMPTZ '2026-12-15 05:30:00+00'),
        (tA, v_stamp || '-e2', cA, uVe2, 'Approved',         200.00,   200.00, TIMESTAMPTZ '2026-12-15 06:30:00+00'),
        (tA, v_stamp || '-e3', cA, uVe2, 'Approved',         400.00,   400.00, TIMESTAMPTZ '2026-12-16 01:00:00+00'),
        (tA, v_stamp || '-e4', cA, uVe2, 'Approved',         800.00,   800.00, TIMESTAMPTZ '2026-12-16 05:30:00+00'),
        (tA, v_stamp || '-e5', cA, uVe2, 'Approved',        1600.00,  1600.00, TIMESTAMPTZ '2026-12-09 06:30:00+00'),
        (tA, v_stamp || '-e6', cA, uVe2, 'Approved',        3200.00,  3200.00, TIMESTAMPTZ '2026-12-09 05:30:00+00'),
        (tA, v_stamp || '-e7', cA, uVe2, 'Approved',        6400.00,  6400.00, TIMESTAMPTZ '2026-12-16 06:30:00+00'),
        (tA, v_stamp || '-e8', cA, uVe2, 'Approved',       12800.00, 12800.00, TIMESTAMPTZ '2026-12-02 05:30:00+00'),
        (tA, v_stamp || '-e9', cA, uVe2, 'Approved',       25600.00, 25600.00, TIMESTAMPTZ '2026-12-02 06:30:00+00'),
        (tA, v_stamp || '-i2', cA, uIn2, 'Delivered',          5.00,     5.00, TIMESTAMPTZ '2026-12-13 18:00:00+00'),
        (tB, v_stamp || '-b1', cB, uAdB, 'Approved',       50000.00, 50000.00, TIMESTAMPTZ '2026-12-15 18:00:00+00'),
        (tB, v_stamp || '-b2', cB, uVen, 'Approved',       70000.00, 70000.00, TIMESTAMPTZ '2026-12-12 18:00:00+00'),
        (tN, v_stamp || '-n1', cN, uNV,  'Approved',           7.00,     7.00, now() - interval '1 hour'),
        (tN, v_stamp || '-n2', cN, uNA,  'Delivered',          3.00,     3.00, now() - interval '2 days'),
        (tN, v_stamp || '-n3', cN, uNV,  'Pending',         1000.00,  1000.00, now() - interval '1 hour');

      jAdm := jsonb_build_object('sub', uAdm, 'role', 'authenticated', 'app_metadata', jsonb_build_object('tenant_id', tA, 'roles', jsonb_build_array('admin')))::text;
      jSup := jsonb_build_object('sub', uSup, 'role', 'authenticated', 'app_metadata', jsonb_build_object('tenant_id', tA, 'roles', jsonb_build_array('supervisor')))::text;
      jVen := jsonb_build_object('sub', uVen, 'role', 'authenticated', 'app_metadata', jsonb_build_object('tenant_id', tA, 'roles', jsonb_build_array('vendedor')))::text;
      jDes := jsonb_build_object('sub', uDes, 'role', 'authenticated', 'app_metadata', jsonb_build_object('tenant_id', tA, 'roles', jsonb_build_array('despachador')))::text;
      jAdB := jsonb_build_object('sub', uAdB, 'role', 'authenticated', 'app_metadata', jsonb_build_object('tenant_id', tB, 'roles', jsonb_build_array('admin')))::text;
      jNA  := jsonb_build_object('sub', uNA,  'role', 'authenticated', 'app_metadata', jsonb_build_object('tenant_id', tN, 'roles', jsonb_build_array('admin')))::text;
      jNV  := jsonb_build_object('sub', uNV,  'role', 'authenticated', 'app_metadata', jsonb_build_object('tenant_id', tN, 'roles', jsonb_build_array('vendedor')))::text;
      jCus := jsonb_build_object('sub', uCus, 'role', 'authenticated')::text;

      -- ================================================================ Z: aritmetica de la ventana SV
      PERFORM pg_temp.zz_chk('Z1 w_start / w_end = medianoches SV de 9 y 16 Dic (fin inclusivo -1 ms)',
        w_start = ((d_today - 6)::timestamp AT TIME ZONE c_tz)
        AND w_end = ((d_today + 1)::timestamp AT TIME ZONE c_tz) - interval '1 millisecond');

      -- ================================================================ H: helper con hoy = 2026-12-15
      v_h := public.sales_trend_series(tA, NULL, 7, d_today);
      PERFORM pg_temp.zz_chk(format('H1 7 puntos del 9 al 15 Dic en orden y sin punto del 16: %s', left(coalesce(v_h::text, 'NULL'), 300)),
        jsonb_array_length(v_h) = 7
        AND v_h -> 0 ->> 'fullDate' = '2026-12-09'
        AND v_h -> 6 ->> 'fullDate' = '2026-12-15'
        AND pg_temp.zz_pt(v_h, '2026-12-16', 'current') IS NULL
        AND (SELECT bool_and(e ? 'fullDate' AND e ? 'label' AND e ? 'current' AND e ? 'previous'
                             AND (SELECT count(*) FROM jsonb_object_keys(e)) = 4)
               FROM jsonb_array_elements(v_h) e)
        AND v_h -> 6 ->> 'label' = to_char(DATE '2026-12-15', 'DD Mon'));
      PERFORM pg_temp.zz_chk(format('H2 23:30 SV del 14 cae en el 14 (esperado 100, hay %s)', pg_temp.zz_pt(v_h, '2026-12-14', 'current')),
        pg_temp.zz_pt(v_h, '2026-12-14', 'current') = 100);
      PERFORM pg_temp.zz_chk(format('H3 00:30, 19:00 y 23:30 SV del 15 caen en el 15 (esperado 1400, hay %s)', pg_temp.zz_pt(v_h, '2026-12-15', 'current')),
        pg_temp.zz_pt(v_h, '2026-12-15', 'current') = 1400);
      PERFORM pg_temp.zz_chk(format('H4 00:30 SV del 9 abre la ventana (esperado 1600, hay %s)', pg_temp.zz_pt(v_h, '2026-12-09', 'current')),
        pg_temp.zz_pt(v_h, '2026-12-09', 'current') = 1600);
      PERFORM pg_temp.zz_chk(format('H5 23:30 SV del 8 va al espejo del 15, no al actual (esperado 3200, hay %s)', pg_temp.zz_pt(v_h, '2026-12-15', 'previous')),
        pg_temp.zz_pt(v_h, '2026-12-15', 'previous') = 3200);
      PERFORM pg_temp.zz_chk(format('H6 espejo: 00:30 SV del 2 -> 9 (25600) y 23:30 SV del 1 fuera; suma espejo 28800 (hay %s)', pg_temp.zz_sum(v_h, 'previous')),
        pg_temp.zz_pt(v_h, '2026-12-09', 'previous') = 25600
        AND pg_temp.zz_sum(v_h, 'previous') = 28800);
      PERFORM pg_temp.zz_chk(format('H7 D2 (12 Dic = 60) y suma actual 3165 sin el 16 ni el tenant B (hay %s / %s)',
                                    pg_temp.zz_pt(v_h, '2026-12-12', 'current'), pg_temp.zz_sum(v_h, 'current')),
        pg_temp.zz_pt(v_h, '2026-12-12', 'current') = 60
        AND pg_temp.zz_pt(v_h, '2026-12-13', 'current') = 5
        AND pg_temp.zz_sum(v_h, 'current') = 3165);
      PERFORM pg_temp.zz_chk('H8 scope por vendedor: V actual 60 / espejo 0; W actual 3100 / espejo 28800',
        pg_temp.zz_sum(public.sales_trend_series(tA, uVen, 7, d_today), 'current') = 60
        AND pg_temp.zz_sum(public.sales_trend_series(tA, uVen, 7, d_today), 'previous') = 0
        AND pg_temp.zz_sum(public.sales_trend_series(tA, uVe2, 7, d_today), 'current') = 3100
        AND pg_temp.zz_sum(public.sales_trend_series(tA, uVe2, 7, d_today), 'previous') = 28800);
      PERFORM pg_temp.zz_chk('H9 1 dia: solo el 15 (1400) y espejo del 14 (100)',
        jsonb_array_length(public.sales_trend_series(tA, NULL, 1, d_today)) = 1
        AND pg_temp.zz_pt(public.sales_trend_series(tA, NULL, 1, d_today), '2026-12-15', 'current') = 1400
        AND pg_temp.zz_pt(public.sales_trend_series(tA, NULL, 1, d_today), '2026-12-15', 'previous') = 100);

      PERFORM pg_temp.zz_ex('H10 helper hoy NULL',   pg_temp.zz_own(format(c_ser, tA, 7, NULL::date)), '22023');
      PERFORM pg_temp.zz_ex('H11 helper dias 0',     pg_temp.zz_own(format(c_ser, tA, 0, d_today)), '22023');
      PERFORM pg_temp.zz_ex('H12 helper dias NULL',  pg_temp.zz_own(format(c_ser, tA, NULL::int, d_today)), '22023');
      PERFORM pg_temp.zz_ex('H13 helper dias 367',   pg_temp.zz_own(format(c_ser, tA, 367, d_today)), '22023');
      PERFORM pg_temp.zz_ex('H14 helper tenant NULL', pg_temp.zz_own(format(c_ser, NULL::uuid, 7, d_today)), '22023');
      PERFORM pg_temp.zz_ex('H15 helper NO ejecutable por authenticated', pg_temp.zz_try(jAdm, 'authenticated', format(c_ser, tA, 7, d_today)), '42501');
      PERFORM pg_temp.zz_ex('H16 helper NO ejecutable por anon',          pg_temp.zz_try(c_anon, 'anon',         format(c_ser, tA, 7, d_today)), '42501');

      -- ================================================================ S: get_home_sellers, admin de A, ventana fija
      v_res := pg_temp.zz_q(jAdm, 'authenticated', format(c_sel, tA, w_start, w_end));
      v_j := pg_temp.zz_json(v_res);
      PERFORM pg_temp.zz_chk(format('S0 admin obtiene un arreglo (%s)', left(coalesce(v_res, 'NULL'), 300)),
        v_j IS NOT NULL AND jsonb_typeof(v_j) = 'array');
      PERFORM pg_temp.zz_chk(format('S1 D2: V total 60, 3 pedidos, ticket 20 (%s)', pg_temp.zz_row(v_j, uVen)),
        (pg_temp.zz_row(v_j, uVen) ->> 'total_sales')::numeric = 60
        AND (pg_temp.zz_row(v_j, uVen) ->> 'orders_count')::int = 3
        AND (pg_temp.zz_row(v_j, uVen) ->> 'avg_ticket')::numeric = 20);
      PERFORM pg_temp.zz_chk(format('S2 bordes SV: W cuenta 23:30 SV del 15 y 00:30 SV del 9, no 23:30 SV del 8 ni el 16 => 3100 / 5 (%s)', pg_temp.zz_row(v_j, uVe2)),
        (pg_temp.zz_row(v_j, uVe2) ->> 'total_sales')::numeric = 3100
        AND (pg_temp.zz_row(v_j, uVe2) ->> 'orders_count')::int = 5
        AND (pg_temp.zz_row(v_j, uVe2) ->> 'avg_ticket')::numeric = 620);
      PERFORM pg_temp.zz_chk(format('S3 vendedor activo con $0 presente (%s)', pg_temp.zz_row(v_j, uZer)),
        (pg_temp.zz_row(v_j, uZer) ->> 'total_sales')::numeric = 0
        AND (pg_temp.zz_row(v_j, uZer) ->> 'orders_count')::int = 0
        AND (pg_temp.zz_row(v_j, uZer) ->> 'avg_ticket')::numeric = 0);
      PERFORM pg_temp.zz_chk(format('S4 inactivos: I1 ($0) ausente, I2 (una venta de 5) presente (%s)', pg_temp.zz_row(v_j, uIn2)),
        pg_temp.zz_row(v_j, uIn1) IS NULL
        AND (pg_temp.zz_row(v_j, uIn2) ->> 'total_sales')::numeric = 5
        AND (pg_temp.zz_row(v_j, uIn2) ->> 'orders_count')::int = 1);
      PERFORM pg_temp.zz_chk('S5 despachador sin ventas ausente; admin y supervisor presentes con $0',
        pg_temp.zz_row(v_j, uDes) IS NULL
        AND (pg_temp.zz_row(v_j, uAdm) ->> 'total_sales')::numeric = 0
        AND (pg_temp.zz_row(v_j, uSup) ->> 'total_sales')::numeric = 0);
      PERFORM pg_temp.zz_chk(format('S6 exactamente 6 filas, sin filas de otro tenant (hay %s)', jsonb_array_length(v_j)),
        jsonb_array_length(v_j) = 6 AND pg_temp.zz_row(v_j, uAdB) IS NULL);
      PERFORM pg_temp.zz_chk('S7 forma: {seller_id, seller_name, orders_count, total_sales, avg_ticket}',
        (SELECT bool_and(e ? 'seller_id' AND e ? 'seller_name' AND e ? 'orders_count' AND e ? 'total_sales' AND e ? 'avg_ticket'
                         AND (SELECT count(*) FROM jsonb_object_keys(e)) = 5)
           FROM jsonb_array_elements(v_j) e)
        AND (pg_temp.zz_row(v_j, uVen) ->> 'seller_name') = 'ZZ Vend V');
      PERFORM pg_temp.zz_chk('S8 orden: total desc y, a igual total, nombre asc (W, V, I2, Admin, Super, Zero)',
        v_j -> 0 ->> 'seller_id' = uVe2::text AND v_j -> 1 ->> 'seller_id' = uVen::text
        AND v_j -> 2 ->> 'seller_id' = uIn2::text AND v_j -> 3 ->> 'seller_id' = uAdm::text
        AND v_j -> 4 ->> 'seller_id' = uSup::text AND v_j -> 5 ->> 'seller_id' = uZer::text);
      PERFORM pg_temp.zz_chk(format('S9 suma vendedores (%s) = suma serie actual del helper (%s) para la misma ventana SV',
                                    pg_temp.zz_sum(v_j, 'total_sales'), pg_temp.zz_sum(v_h, 'current')),
        pg_temp.zz_sum(v_j, 'total_sales') = pg_temp.zz_sum(v_h, 'current'));

      -- supervisor: lo mismo que el admin
      v_j := pg_temp.zz_json(pg_temp.zz_q(jSup, 'authenticated', format(c_sel, tA, w_start, w_end)));
      PERFORM pg_temp.zz_chk('S10 supervisor ve todo el tenant (6 filas, suma 3165)',
        jsonb_array_length(v_j) = 6 AND pg_temp.zz_sum(v_j, 'total_sales') = 3165);

      -- vendedor V: solo su fila
      v_res := pg_temp.zz_q(jVen, 'authenticated', format(c_sel, tA, w_start, w_end));
      v_j := pg_temp.zz_json(v_res);
      PERFORM pg_temp.zz_chk(format('S11 vendedor ve solo su fila (%s)', left(coalesce(v_res, 'NULL'), 300)),
        jsonb_array_length(v_j) = 1
        AND v_j -> 0 ->> 'seller_id' = uVen::text
        AND (v_j -> 0 ->> 'total_sales')::numeric = 60);

      -- admin de B en su propio tenant: V (perfil de A) vendio en B => aparece con lo vendido en B;
      -- ningun otro perfil de A (sin ventas en B) se filtra
      v_res := pg_temp.zz_q(jAdB, 'authenticated', format(c_sel, tB, w_start, w_end));
      v_j := pg_temp.zz_json(v_res);
      PERFORM pg_temp.zz_chk(format('S12 admin B: V (perfil de A) 70000 / 1 y admin B 50000; ningun otro perfil de A (%s)', left(coalesce(v_res, 'NULL'), 300)),
        jsonb_array_length(v_j) = 2
        AND v_j -> 0 ->> 'seller_id' = uVen::text
        AND (v_j -> 0 ->> 'total_sales')::numeric = 70000
        AND (v_j -> 0 ->> 'orders_count')::int = 1
        AND v_j -> 0 ->> 'seller_name' = 'ZZ Vend V'
        AND v_j -> 1 ->> 'seller_id' = uAdB::text
        AND (v_j -> 1 ->> 'total_sales')::numeric = 50000
        AND pg_temp.zz_row(v_j, uAdm) IS NULL AND pg_temp.zz_row(v_j, uVe2) IS NULL);
      PERFORM pg_temp.zz_chk(format('S20 tenant B: suma vendedores (%s) = suma serie actual del helper (%s), incluso con vendedor de otro tenant',
                                    pg_temp.zz_sum(v_j, 'total_sales'),
                                    pg_temp.zz_sum(public.sales_trend_series(tB, NULL, 7, d_today), 'current')),
        pg_temp.zz_sum(v_j, 'total_sales') = 120000
        AND pg_temp.zz_sum(v_j, 'total_sales') = pg_temp.zz_sum(public.sales_trend_series(tB, NULL, 7, d_today), 'current'));

      -- permisos y aislamiento
      PERFORM pg_temp.zz_ex('S13 sin pedidos.view (despachador)', pg_temp.zz_try(jDes,   'authenticated', format(c_sel, tA, w_start, w_end)), '42501');
      PERFORM pg_temp.zz_ex('S14 admin de otro tenant',          pg_temp.zz_try(jAdB,   'authenticated', format(c_sel, tA, w_start, w_end)), '42501');
      PERFORM pg_temp.zz_ex('S15 anon',                          pg_temp.zz_try(c_anon, 'anon',          format(c_sel, tA, w_start, w_end)), '42501');
      PERFORM pg_temp.zz_ex('S16 cliente de tienda',             pg_temp.zz_try(jCus,   'authenticated', format(c_sel, tA, w_start, w_end)), '42501');

      -- bounds invalidos
      PERFORM pg_temp.zz_ex('S17 inicio NULL',     pg_temp.zz_try(jAdm, 'authenticated', format(c_sel, tA, NULL::timestamptz, w_end)), '22023');
      PERFORM pg_temp.zz_ex('S18 fin NULL',        pg_temp.zz_try(jAdm, 'authenticated', format(c_sel, tA, w_start, NULL::timestamptz)), '22023');
      PERFORM pg_temp.zz_ex('S19 inicio > fin',    pg_temp.zz_try(jAdm, 'authenticated', format(c_sel, tA, w_end, w_start)), '22023');

      -- ================================================================ G: get_sales_trend (now()) en el tenant N
      v_sv := (now() AT TIME ZONE c_tz)::date;
      v_ws := ((v_sv - 6)::timestamp AT TIME ZONE c_tz);
      v_we := ((v_sv + 1)::timestamp AT TIME ZONE c_tz) - interval '1 millisecond';

      v_res := pg_temp.zz_q(jNA, 'authenticated', format(c_trend, tN, 7));
      v_h := pg_temp.zz_json(v_res);
      PERFORM pg_temp.zz_chk(format('G1 wrapper: 7 puntos, el ultimo es hoy SV (%s) y ninguno posterior: %s', v_sv, left(coalesce(v_res, 'NULL'), 300)),
        jsonb_array_length(v_h) = 7
        AND v_h -> 6 ->> 'fullDate' = v_sv::text
        AND v_h -> 0 ->> 'fullDate' = (v_sv - 6)::text
        AND (SELECT bool_and((e ->> 'fullDate')::date <= v_sv) FROM jsonb_array_elements(v_h) e));
      PERFORM pg_temp.zz_chk(format('G2 admin N: suma actual 10 (Pending fuera) (hay %s)', pg_temp.zz_sum(v_h, 'current')),
        pg_temp.zz_sum(v_h, 'current') = 10);

      v_j := pg_temp.zz_json(pg_temp.zz_q(jNA, 'authenticated', format(c_sel, tN, v_ws, v_we)));
      PERFORM pg_temp.zz_chk(format('G3 suma vendedores (%s) = suma get_sales_trend(7).current (%s) en la misma ventana SV',
                                    pg_temp.zz_sum(v_j, 'total_sales'), pg_temp.zz_sum(v_h, 'current')),
        pg_temp.zz_sum(v_j, 'total_sales') = pg_temp.zz_sum(v_h, 'current'));

      v_h := pg_temp.zz_json(pg_temp.zz_q(jNV, 'authenticated', format(c_trend, tN, 7)));
      PERFORM pg_temp.zz_chk(format('G4 vendedor N: solo lo suyo (esperado 7, hay %s)', pg_temp.zz_sum(v_h, 'current')),
        pg_temp.zz_sum(v_h, 'current') = 7);

      PERFORM pg_temp.zz_ex('G5 wrapper: admin de otro tenant', pg_temp.zz_try(jAdB,   'authenticated', format(c_trend, tN, 7)), '42501');
      PERFORM pg_temp.zz_ex('G6 wrapper: anon',                 pg_temp.zz_try(c_anon, 'anon',          format(c_trend, tN, 7)), '42501');
      PERFORM pg_temp.zz_ex('G7 wrapper: dias invalidos',       pg_temp.zz_try(jNA,    'authenticated', format(c_trend, tN, 0)), '22023');

      SELECT string_agg(msg, E'\n - ') INTO v_fail FROM zz_fail;
    END IF;

    RAISE EXCEPTION 'r6b_sentinel' USING ERRCODE = 'ZZ001', DETAIL = coalesce(v_fail, '');
  EXCEPTION WHEN SQLSTATE 'ZZ001' THEN
    GET STACKED DIAGNOSTICS v_fail = PG_EXCEPTION_DETAIL;   -- fixtures, GUCs y rol deshechos
  END;

  PERFORM set_config('request.jwt.claims', '', true);

  -- las variables de plpgsql sobreviven al rollback del sub-bloque: si se omitio, el log dice POR QUE.
  -- r6b.behavior (GUC local de la transaccion) deja el resultado observable aunque el cliente no muestre
  -- NOTICEs. Se fija AQUI, fuera del sub-bloque: dentro, el rollback del centinela ZZ001 lo desharia.
  IF NOT v_ready THEN
    RAISE NOTICE 'R6B VERIFY: bloque de comportamiento OMITIDO (no se verifico get_home_sellers / get_sales_trend en ejecucion). Motivo: %',
      coalesce(v_err, 'desconocido');
    PERFORM set_config('r6b.behavior', 'skipped: ' || coalesce(v_err, 'desconocido'), true);
  END IF;

  IF coalesce(v_fail, '') <> '' THEN
    RAISE EXCEPTION E'R6B VERIFY FAIL (comportamiento):\n - %', v_fail;
  END IF;

  IF v_ready THEN
    PERFORM set_config('r6b.behavior', 'ran', true);
  END IF;
END
$verify_behavior$;

COMMIT;
