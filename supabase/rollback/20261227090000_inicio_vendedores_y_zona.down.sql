-- =============================================================================
-- ROLLBACK de 20261227090000_inicio_vendedores_y_zona.sql (change rediseno-r6b-inicio-db)
--
--   * Restaura get_sales_trend LITERAL de 20261216090000_dashboard_ventas_solo_confirmadas.sql (vuelve la
--     limitacion conocida: entre 18:00 y 24:00 SV la serie se corre un dia).
--   * Elimina get_home_sellers(uuid, timestamptz, timestamptz) y el helper sales_trend_series(uuid, uuid,
--     integer, date). El wrapper se restaura ANTES de borrar el helper (deja de llamarlo).
--
-- Idempotente; aplicar a mano en el SQL Editor (staging primero). Revertir el front de R6b antes o a la vez
-- (sin la RPC, el panel "Ventas por vendedor" falla con 42883).
--
-- OJO: aplicarlo a mano NO borra la fila 20261227090000 de supabase_migrations.schema_migrations: el CLI
-- seguira creyendo que la migracion esta aplicada. Preferir copiar este contenido como una migracion
-- HACIA ADELANTE con un timestamp nuevo; si se aplica a mano, dejar constancia (y no re-pushear la
-- 20261227090000 esperando que se reaplique).
-- =============================================================================

BEGIN;

SET LOCAL lock_timeout = '3s';

-- get_sales_trend original (20261216090000, lineas 130-194)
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
    v_timezone TEXT := '-06:00'; -- Zona horaria de El Salvador/Centroamerica
    v_result JSONB;
BEGIN
    v_tenant := public.assert_internal_user(p_tenant_id);
    v_is_admin := ('admin' = ANY(public.get_auth_roles())) OR ('supervisor' = ANY(public.get_auth_roles()));

    WITH RECURSIVE day_series AS (
        -- Generamos la serie de fechas para el periodo actual
        SELECT (CURRENT_DATE AT TIME ZONE v_timezone)::date - (p_days - 1) as day_date, 0 as idx
        UNION ALL
        SELECT (day_date + 1)::date, idx + 1
        FROM day_series
        WHERE idx < (p_days - 1)
    ),
    orders_data AS (
        -- Pedidos de ambos periodos (Actual y Espejo) de una sola vez
        SELECT
            (created_at AT TIME ZONE 'UTC' AT TIME ZONE v_timezone)::date as order_date,
            total_amount
        FROM public.orders
        WHERE tenant_id = v_tenant
          AND status IN ('Approved', 'In Preparation', 'Delivered')
          AND created_at >= (CURRENT_DATE AT TIME ZONE 'UTC' AT TIME ZONE v_timezone)::date - (2 * p_days - 1)
          AND (v_is_admin OR seller_id = v_uid)
    ),
    current_agg AS (
        SELECT order_date, SUM(total_amount) as total
        FROM orders_data
        WHERE order_date >= (CURRENT_DATE AT TIME ZONE 'UTC' AT TIME ZONE v_timezone)::date - (p_days - 1)
        GROUP BY 1
    ),
    previous_agg AS (
        SELECT (order_date + p_days)::date as matching_date, SUM(total_amount) as total
        FROM orders_data
        WHERE order_date < (CURRENT_DATE AT TIME ZONE 'UTC' AT TIME ZONE v_timezone)::date - (p_days - 1)
        GROUP BY 1
    )
    SELECT jsonb_agg(jsonb_build_object(
        'fullDate', ds.day_date::text,
        'label', to_char(ds.day_date, 'DD Mon'), -- Formato ej: "18 Mar"
        'current', COALESCE(ca.total, 0),
        'previous', COALESCE(pa.total, 0)
    )) INTO v_result
    FROM day_series ds
    LEFT JOIN current_agg ca ON ds.day_date = ca.order_date
    LEFT JOIN previous_agg pa ON ds.day_date = pa.matching_date;

    RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.get_sales_trend(UUID, UUID, TEXT[], INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_sales_trend(UUID, UUID, TEXT[], INT) TO authenticated, service_role;

DROP FUNCTION IF EXISTS public.get_home_sellers(uuid, timestamptz, timestamptz);
DROP FUNCTION IF EXISTS public.sales_trend_series(uuid, uuid, integer, date);

-- comprobacion: estado ANTERIOR a 20261227090000
DO $down_verify$
DECLARE
  v_oid oid;
  v_src text;
BEGIN
  IF to_regprocedure('public.get_home_sellers(uuid,timestamptz,timestamptz)') IS NOT NULL THEN
    RAISE EXCEPTION 'R6B DOWN VERIFY FAIL: get_home_sellers sigue existiendo';
  END IF;
  IF to_regprocedure('public.sales_trend_series(uuid,uuid,integer,date)') IS NOT NULL THEN
    RAISE EXCEPTION 'R6B DOWN VERIFY FAIL: sales_trend_series sigue existiendo';
  END IF;

  v_oid := to_regprocedure('public.get_sales_trend(uuid,uuid,text[],integer)');
  IF v_oid IS NULL OR NOT EXISTS (
    SELECT 1 FROM pg_proc p
     WHERE p.oid = v_oid AND p.prosecdef
       AND pg_get_function_result(p.oid) = 'jsonb'
       AND p.proconfig @> ARRAY['search_path=public, pg_temp']
  ) THEN
    RAISE EXCEPTION 'R6B DOWN VERIFY FAIL: get_sales_trend ausente, sin DEFINER o sin search_path fijo';
  END IF;
  SELECT p.prosrc INTO v_src FROM pg_proc p WHERE p.oid = v_oid;
  IF position('v_timezone TEXT := ''-06:00''' IN v_src) = 0
     OR position('status IN (''Approved'', ''In Preparation'', ''Delivered'')' IN v_src) = 0
     OR position('sales_trend_series' IN v_src) > 0 THEN
    RAISE EXCEPTION 'R6B DOWN VERIFY FAIL: get_sales_trend no quedo en la version de 20261216090000';
  END IF;
  IF NOT has_function_privilege('authenticated', v_oid, 'EXECUTE')
     OR has_function_privilege('anon', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'R6B DOWN VERIFY FAIL: privilegios de get_sales_trend';
  END IF;
END
$down_verify$;

COMMIT;
