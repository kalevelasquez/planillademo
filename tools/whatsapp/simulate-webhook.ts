/**
 * Simula a Meta contra un `supabase functions serve whatsapp-webhook` LOCAL.
 *
 *   WHATSAPP_APP_SECRET=<valor dummy del .env local de functions> \
 *   deno run --allow-net --allow-read --allow-env tools/whatsapp/simulate-webhook.ts \
 *     <fixture> [--bad-signature] [--repeat N] [--url http://127.0.0.1:54321/functions/v1/whatsapp-webhook]
 *
 * <fixture> = nombre sin extension en supabase/functions/_shared/__fixtures__/whatsapp/ (p. ej. inbound-text)
 * o una ruta a un .json. Firma los bytes exactos con signMetaBody (la misma funcion que verifica el webhook).
 * Nunca imprime el secreto ni la firma. Usar SOLO un secreto de prueba: jamas el de produccion.
 */
import { signMetaBody } from "../../supabase/functions/_shared/whatsappSignature.ts";

const FIXTURES = new URL("../../supabase/functions/_shared/__fixtures__/whatsapp/", import.meta.url);
const DEFAULT_URL = "http://127.0.0.1:54321/functions/v1/whatsapp-webhook";

function usage(): never {
  console.error("uso: simulate-webhook.ts <fixture> [--bad-signature] [--repeat N] [--url URL]");
  Deno.exit(2);
}

const args = Deno.args;
const fixture = args.find((a) => !a.startsWith("--") && args[args.indexOf(a) - 1] !== "--repeat" && args[args.indexOf(a) - 1] !== "--url");
if (!fixture) usage();
const flagValue = (name: string): string | undefined => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const repeat = Math.max(1, Number(flagValue("--repeat") ?? "1") || 1);
const url = flagValue("--url") ?? DEFAULT_URL;
const badSignature = args.includes("--bad-signature");

const secret = Deno.env.get("WHATSAPP_APP_SECRET");
if (!secret) {
  console.error("falta WHATSAPP_APP_SECRET en el entorno (usa el valor de prueba del serve local)");
  Deno.exit(2);
}

const path = fixture.endsWith(".json") ? fixture : new URL(`${fixture}.json`, FIXTURES);
const raw = await Deno.readFile(path);
let signature = await signMetaBody(raw, secret);
if (badSignature) signature = "sha256=" + "0".repeat(64);

for (let i = 1; i <= repeat; i++) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", "x-hub-signature-256": signature },
    body: raw,
  });
  console.log(`#${i} ${res.status} ${(await res.text()).slice(0, 80)}`);
}
