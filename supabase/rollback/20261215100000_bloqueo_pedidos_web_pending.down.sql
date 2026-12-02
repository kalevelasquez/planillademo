-- =============================================================================
-- ROLLBACK de 20261215100000_bloqueo_pedidos_web_pending.sql (F3 / D1.5)
--
-- Se aplica como MIGRACION HACIA ADELANTE (copiar a supabase/migrations con un timestamp nuevo).
-- Quita el bloqueo en servidor de los pedidos web Pending: vuelven a poder editarse / borrarse por
-- las policies de siempre. NO toca approve_web_order / reject_web_order (20261215090000) ni datos.
-- Va ANTES que el down de 20261215090000. Idempotente y autoverificable.
-- =============================================================================

BEGIN;

DROP TRIGGER IF EXISTS aa_guard_pedido_web_orders ON public.orders;
DROP TRIGGER IF EXISTS aa_guard_pedido_web_items ON public.order_items;
DROP FUNCTION IF EXISTS public.fn_guard_pedido_web_pending();
DROP FUNCTION IF EXISTS public.fn_pedido_web_bloqueado(uuid);

DO $verify$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_trigger t WHERE NOT t.tgisinternal AND t.tgname IN ('aa_guard_pedido_web_orders', 'aa_guard_pedido_web_items')) THEN
    RAISE EXCEPTION 'D1.5 DOWN VERIFY FAIL: quedan triggers de bloqueo';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
              WHERE n.nspname = 'public' AND p.proname IN ('fn_guard_pedido_web_pending', 'fn_pedido_web_bloqueado')) THEN
    RAISE EXCEPTION 'D1.5 DOWN VERIFY FAIL: quedan funciones del bloqueo';
  END IF;
  -- la aprobacion (D1.2) no se toca
  IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                  WHERE n.nspname = 'public' AND p.proname = 'approve_web_order') THEN
    RAISE NOTICE 'D1.5 DOWN: approve_web_order no existe (D1.2 no estaba instalada)';
  END IF;
END
$verify$;

COMMIT;
