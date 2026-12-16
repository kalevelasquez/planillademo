import { createClient } from "@supabase/supabase-js";
import { Logger } from "../_shared/logger.ts";
import type { LogEntry } from "../_shared/guestOrder.ts";
import { createMetaProviderFromEnv } from "../_shared/whatsappProvider.ts";
import { handleWhatsAppSender, type WhatsAppSenderDeps } from "../_shared/whatsappSender.ts";

// Solo cableado: toda la logica vive en _shared/whatsappSender.ts (testeada con vitest).
// verify_jwt=false (lo invoca pg_cron/pg_net); la autenticacion es x-whatsapp-worker-secret (WHATSAPP_WORKER_SECRET).
// RPCs: whatsapp_outbox_claim / whatsapp_outbox_finish, concedidas solo a service_role.

const supabaseAdmin = createClient(
  Deno.env.get("SUPABASE_URL") ?? "",
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
  { auth: { persistSession: false, autoRefreshToken: false } },
);

function log({ level, message, context }: LogEntry) {
  const ctx = { ...context, action: "whatsapp-sender" };
  if (level === "ERROR") Logger.error(message, ctx, undefined);
  else if (level === "WARN") Logger.warn(message, ctx);
  else Logger.info(message, ctx);
}

const deps: WhatsAppSenderDeps = {
  rpc: async (fn, args) => {
    const { data, error } = await supabaseAdmin.rpc(fn, args);
    return { data, error };
  },
  // Se lee en cada request: token y version de Graph (WHATSAPP_ACCESS_TOKEN / WHATSAPP_GRAPH_API_VERSION)
  // aplican con `supabase secrets set`, sin redeploy. Si faltan, la fabrica lanza y el handler responde 500.
  env: (key) => Deno.env.get(key) ?? undefined,
  provider: (env) => createMetaProviderFromEnv(env, fetch, 10_000),
  now: () => new Date(),
  random: () => Math.random(),
  log,
};

Deno.serve((req) => handleWhatsAppSender(req, deps));
