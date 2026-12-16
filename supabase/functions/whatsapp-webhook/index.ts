import { createClient } from "@supabase/supabase-js";
import { Logger } from "../_shared/logger.ts";
import type { LogEntry } from "../_shared/guestOrder.ts";
import { handleWhatsAppWebhook, type WhatsAppWebhookDeps } from "../_shared/whatsappWebhook.ts";

// Solo cableado: toda la logica vive en _shared/whatsappWebhook.ts (testeada con vitest).
// verify_jwt=false (la llama Meta); la autenticidad es la firma HMAC X-Hub-Signature-256.
// Unicamente rpc('whatsapp_ingest'), concedida solo a service_role.

const supabaseAdmin = createClient(
  Deno.env.get("SUPABASE_URL") ?? "",
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
  { auth: { persistSession: false, autoRefreshToken: false } },
);

function log({ level, message, context }: LogEntry) {
  const ctx = { ...context, action: "whatsapp-webhook" };
  if (level === "ERROR") Logger.error(message, ctx, undefined);
  else if (level === "WARN") Logger.warn(message, ctx);
  else Logger.info(message, ctx);
}

const deps: WhatsAppWebhookDeps = {
  rpc: async (fn, args) => {
    const { data, error } = await supabaseAdmin.rpc(fn, args);
    return { data, error };
  },
  // Se lee en cada request para que un `supabase secrets set` aplique sin redeploy de codigo.
  env: (key) => Deno.env.get(key) ?? undefined,
  now: () => new Date(),
  log,
};

Deno.serve((req) => handleWhatsAppWebhook(req, deps));
