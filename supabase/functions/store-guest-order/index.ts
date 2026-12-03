import { createClient } from "@supabase/supabase-js";
import { Logger } from "../_shared/logger.ts";
import { handleGuestOrder, type GuestOrderDeps, type LogEntry } from "../_shared/guestOrder.ts";

// Solo cableado: toda la logica vive en _shared/guestOrder.ts (testeada con vitest).
// Esta funcion NUNCA escribe orders/order_items directo: unicamente rpc('store_create_guest_order'),
// concedida solo a service_role. verify_jwt=false (la llama un visitante); la proteccion es Turnstile.

const supabaseAdmin = createClient(
  Deno.env.get("SUPABASE_URL") ?? "",
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
  { auth: { persistSession: false, autoRefreshToken: false } },
);

function log({ level, message, context }: LogEntry) {
  const ctx = { ...context, action: "store-guest-order" };
  if (level === "ERROR") Logger.error(message, ctx, undefined);
  else if (level === "WARN") Logger.warn(message, ctx);
  else Logger.info(message, ctx);
}

const deps: GuestOrderDeps = {
  fetch: (input, init) => fetch(input, init),
  rpc: async (fn, args) => {
    const { data, error } = await supabaseAdmin.rpc(fn, args);
    return { data, error };
  },
  // Se lee en cada request para que un `supabase secrets set` aplique sin redeploy de codigo.
  get env() {
    return {
      ALLOWED_ORIGINS: Deno.env.get("ALLOWED_ORIGINS") ?? undefined,
      TURNSTILE_SECRET_KEY: Deno.env.get("TURNSTILE_SECRET_KEY") ?? undefined,
      TURNSTILE_ALLOWED_HOSTNAMES: Deno.env.get("TURNSTILE_ALLOWED_HOSTNAMES") ?? undefined,
    };
  },
  randomUUID: () => crypto.randomUUID(),
  log,
};

Deno.serve((req) => handleGuestOrder(req, deps));
