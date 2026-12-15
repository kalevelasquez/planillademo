-- =============================================================================
-- ROLLBACK de 20261225090000_despacho_rpcs.sql (change rediseno-r3b-despacho-servidor)
--
--   * Elimina las 4 RPC de despacho: start_order_preparation(uuid), confirm_order_delivery(uuid),
--     cancel_dispatch_order(uuid), assign_order_dispatcher(uuid[], uuid).
--   * No hay objetos previos que restaurar (la migracion solo creo funciones nuevas; no toco tablas,
--     policies ni triggers). NO deshace transiciones ni asignaciones ya hechas: los pedidos quedan como
--     estan.
--
-- Idempotente; aplicar a mano en el SQL Editor (staging primero). Revertir el front de R3b ANTES o a la
-- vez: sin las RPC, Preparar / Entregar / Cancelar / Asignar despachador fallan con 42883.
--
-- OJO: aplicarlo a mano NO borra la fila 20261225090000 de supabase_migrations.schema_migrations: el CLI
-- seguira creyendo que la migracion esta aplicada. Preferir copiar este contenido como una migracion
-- HACIA ADELANTE con un timestamp nuevo; si se aplica a mano, dejar constancia (y no re-pushear la
-- 20261225090000 esperando que se reaplique).
-- =============================================================================

BEGIN;

SET LOCAL lock_timeout = '3s';

DROP FUNCTION IF EXISTS public.start_order_preparation(uuid);
DROP FUNCTION IF EXISTS public.confirm_order_delivery(uuid);
DROP FUNCTION IF EXISTS public.cancel_dispatch_order(uuid);
DROP FUNCTION IF EXISTS public.assign_order_dispatcher(uuid[], uuid);

-- comprobacion: estado ANTERIOR a 20261225090000
DO $down_verify$
BEGIN
  IF to_regprocedure('public.start_order_preparation(uuid)') IS NOT NULL
     OR to_regprocedure('public.confirm_order_delivery(uuid)') IS NOT NULL
     OR to_regprocedure('public.cancel_dispatch_order(uuid)') IS NOT NULL
     OR to_regprocedure('public.assign_order_dispatcher(uuid[],uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'R3B DOWN VERIFY FAIL: alguna RPC de despacho sigue existiendo';
  END IF;
END
$down_verify$;

COMMIT;
