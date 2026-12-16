import { createClient } from "@supabase/supabase-js";
import { Logger } from "../_shared/logger.ts";
import type { LogEntry } from "../_shared/guestOrder.ts";
import { handleInbound } from "../_shared/whatsappBot.ts";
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

const rpc = async (fn: string, args: Record<string, unknown>) => {
  const { data, error } = await supabaseAdmin.rpc(fn, args);
  return { data, error };
};

// Best effort (spec "Sender kick"): no espera al cron. Mismo secreto de worker; sin secretos nuevos.
async function kickSender(): Promise<void> {
  const secret = Deno.env.get("WHATSAPP_WORKER_SECRET");
  const base = Deno.env.get("SUPABASE_URL");
  if (!secret || !base) return;
  await fetch(`${base}/functions/v1/whatsapp-sender`, {
    method: "POST",
    headers: { "x-whatsapp-worker-secret": secret },
    signal: AbortSignal.timeout(2000),
  });
}

declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void } | undefined;

const deps: WhatsAppWebhookDeps = {
  rpc,
  onInbound: (args) => handleInbound({ rpc, now: () => new Date(), log, kickSender }, args).then(() => undefined),
  // Responde 200 a Meta sin esperar al bot; si el runtime no expone waitUntil, el hook se espera.
  defer: typeof EdgeRuntime !== "undefined" && EdgeRuntime ? (p) => EdgeRuntime.waitUntil(p) : undefined,
  // Se lee en cada request para que un `supabase secrets set` aplique sin redeploy de codigo.
  env: (key) => Deno.env.get(key) ?? undefined,
  now: () => new Date(),
  log,
};

Deno.serve((req) => handleWhatsAppWebhook(req, deps));
