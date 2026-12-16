-- =============================================================================
-- ROLLBACK de 20261228090000_whatsapp_core.sql (change whatsapp-bot)
--
--   1. Si existe pg_cron: desprograma el job 'whatsapp-sender-drain' (lo crea el runbook, no la migracion).
--   2. Si existe Vault: borra los secretos 'whatsapp_worker_secret' y 'whatsapp_project_url' (runbook).
--   3. Elimina las 4 RPCs por firma exacta.
--   4. Quita la FK whatsapp_messages.outbox_id y elimina las tablas: outbox, messages, conversations, accounts
--      (incluye las columnas D-BSUID user_id / to_user_id / contact_key y el indice ix_wa_conversations_user).
--   5. NO toca extensiones (pg_cron / pg_net se habilitaron a mano; desactivarlas es decision aparte).
--   6. Verificacion final: tablas, funciones y job ausentes (RAISE EXCEPTION si algo quedo).
--
-- PERDIDA DE DATOS: borra TODOS los mensajes, conversaciones y la cola de salida de WhatsApp. Antes de
--   correrlo en produccion: `UPDATE whatsapp_accounts SET enabled = false` y exportar lo que haga falta.
-- GUARDA: aborta si alguna OTRA funcion de la base (p. ej. un productor de etapas futuras) menciona las
--   RPCs o tablas whatsapp_* (las dependencias de plpgsql no las rastrea Postgres): primero revertir esas.
-- La fila de supabase_migrations.schema_migrations de 20261228090000 QUEDA: `db push` no la re-aplicara.
--   Para re-aplicarla, borrar esa fila a mano (o crear una migracion nueva).
-- Idempotente; aplicar a mano en el SQL Editor (staging primero). Nunca vive en supabase/migrations.
-- =============================================================================

BEGIN;

SET LOCAL lock_timeout = '3s';

-- 0. guarda de dependientes no rastreados
DO $down_guard$
DECLARE
  v_list text;
BEGIN
  SELECT string_agg(ns.nspname || '.' || p.proname, ', ') INTO v_list
    FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
   WHERE ns.nspname NOT IN ('pg_catalog', 'information_schema')
     AND p.proname NOT IN ('whatsapp_ingest', 'whatsapp_enqueue_outbound', 'whatsapp_outbox_claim', 'whatsapp_outbox_finish')
     AND p.prosrc ~* 'whatsapp_(accounts|conversations|messages|outbox|ingest|enqueue_outbound)';
  IF v_list IS NOT NULL THEN
    RAISE EXCEPTION 'WA DOWN ABORT: estas funciones dependen de objetos whatsapp_* y se romperian: %', v_list;
  END IF;
END
$down_guard$;

-- 1-2. job de cron y secretos de Vault (si esos esquemas existen)
DO $down_runtime$
DECLARE
  v_n int;
BEGIN
  IF to_regnamespace('cron') IS NOT NULL AND to_regclass('cron.job') IS NOT NULL THEN
    EXECUTE $q$SELECT count(*) FROM cron.job WHERE jobname = 'whatsapp-sender-drain'$q$ INTO v_n;
    IF v_n > 0 THEN
      EXECUTE $q$SELECT cron.unschedule('whatsapp-sender-drain')$q$;
    END IF;
  END IF;

  IF to_regclass('vault.secrets') IS NOT NULL THEN
    BEGIN
      EXECUTE $q$DELETE FROM vault.secrets WHERE name IN ('whatsapp_worker_secret', 'whatsapp_project_url')$q$;
    EXCEPTION WHEN insufficient_privilege THEN
      RAISE WARNING 'WA DOWN: sin privilegio para borrar los secretos de Vault (whatsapp_worker_secret, whatsapp_project_url): borrarlos desde el Dashboard';
    END;
  END IF;
END
$down_runtime$;

-- 3. RPCs: por nombre (cualquier firma, incluso si cambio despues)
DO $down_fns$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT p.oid::regprocedure AS sig
      FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
     WHERE ns.nspname = 'public'
       AND p.proname IN ('whatsapp_ingest', 'whatsapp_enqueue_outbound', 'whatsapp_outbox_claim', 'whatsapp_outbox_finish')
  LOOP
    EXECUTE format('DROP FUNCTION IF EXISTS %s', r.sig);
  END LOOP;
END
$down_fns$;

-- 4. tablas (policies, indices y constraints caen con ellas)
DO $down_fk$
BEGIN
  IF to_regclass('public.whatsapp_messages') IS NOT NULL THEN
    ALTER TABLE public.whatsapp_messages DROP CONSTRAINT IF EXISTS whatsapp_messages_outbox_id_fkey;
  END IF;
END
$down_fk$;
DROP TABLE IF EXISTS public.whatsapp_outbox;
DROP TABLE IF EXISTS public.whatsapp_messages;
DROP TABLE IF EXISTS public.whatsapp_conversations;
DROP TABLE IF EXISTS public.whatsapp_accounts;

-- 6. verificacion
DO $down_verify$
DECLARE
  v_n int;
BEGIN
  IF to_regclass('public.whatsapp_accounts') IS NOT NULL OR to_regclass('public.whatsapp_conversations') IS NOT NULL
     OR to_regclass('public.whatsapp_messages') IS NOT NULL OR to_regclass('public.whatsapp_outbox') IS NOT NULL THEN
    RAISE EXCEPTION 'WA DOWN VERIFY FAIL: siguen existiendo tablas whatsapp_*';
  END IF;

  SELECT count(*) INTO v_n
    FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
   WHERE ns.nspname = 'public'
     AND p.proname IN ('whatsapp_ingest', 'whatsapp_enqueue_outbound', 'whatsapp_outbox_claim', 'whatsapp_outbox_finish');
  IF v_n <> 0 THEN
    RAISE EXCEPTION 'WA DOWN VERIFY FAIL: siguen existiendo % funcion(es) whatsapp_* (otra firma?)', v_n;
  END IF;

  IF to_regclass('cron.job') IS NOT NULL THEN
    EXECUTE $q$SELECT count(*) FROM cron.job WHERE jobname = 'whatsapp-sender-drain'$q$ INTO v_n;
    IF v_n <> 0 THEN
      RAISE EXCEPTION 'WA DOWN VERIFY FAIL: el job whatsapp-sender-drain sigue programado';
    END IF;
  END IF;
END
$down_verify$;

COMMIT;
