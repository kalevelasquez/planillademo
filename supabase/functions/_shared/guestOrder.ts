/**
 * supabase/functions/_shared/guestOrder.ts
 * ─────────────────────────────────────────────────────────────────
 * Logica PURA de la Edge Function `store-guest-order` (pedido de invitado por WhatsApp).
 * Sin globals del runtime: todas las dependencias (fetch, rpc, env, uuid, log) se inyectan, asi
 * se importa igual desde la Edge Function y desde vitest (ver guestOrder.test.ts).
 *
 * Contrato JSON (estable, el front traduce por `code`):
 *   200 { ok: true, order_number, total }
 *   200 { ok: true, order_number: null }             honeypot (no revela el motivo)
 *   4xx/5xx { ok: false, code, message, product? }   `message` es solo para debugging
 */

export const MAX_BODY_BYTES = 16 * 1024;
export const MAX_ITEMS = 30;
export const TURNSTILE_TIMEOUT_MS = 5000;
export const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
export const TURNSTILE_ACTION = 'guest_order';

export interface GuestOrderEnv {
  ALLOWED_ORIGINS?: string;
  TURNSTILE_SECRET_KEY?: string;
  TURNSTILE_ALLOWED_HOSTNAMES?: string;
}

export interface RpcError {
  code?: string;
  message?: string;
  details?: string | null;
  hint?: string | null;
}

export interface LogEntry {
  level: 'INFO' | 'WARN' | 'ERROR';
  message: string;
  context: Record<string, unknown>;
}

export interface GuestOrderDeps {
  fetch: typeof fetch;
  rpc: (
    fn: string,
    args: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: RpcError | null }>;
  env: GuestOrderEnv;
  randomUUID: () => string;
  log: (entry: LogEntry) => void;
}

export interface MappedError {
  status: number;
  code: string;
  message: string;
  product?: string;
}

/** Ultimos 4 digitos; nunca el telefono completo. */
export function maskPhone(phone: unknown): string {
  const digits = typeof phone === 'string' ? phone.replace(/\D/g, '') : '';
  return digits.length >= 4 ? `***${digits.slice(-4)}` : '***';
}

/** SQLSTATE de store_create_guest_order / store_place_order_internal -> {status, code}. */
export function mapRpcError(error: RpcError | null | undefined): MappedError {
  const sqlstate = error?.code;
  switch (sqlstate) {
    case 'SG001': return { status: 422, code: 'invalid_name', message: 'invalid name' };
    case 'SG002': return { status: 422, code: 'invalid_phone', message: 'invalid phone' };
    case 'SG003': return { status: 422, code: 'invalid_address', message: 'invalid address' };
    case 'SW005': return { status: 422, code: 'invalid_items', message: 'invalid items' };
    case 'SW004': return { status: 422, code: 'too_many_items', message: 'too many items' };
    case 'SW003': return { status: 422, code: 'invalid_quantity', message: 'invalid quantity' };
    case 'SW002': return { status: 422, code: 'product_unavailable', message: 'product unavailable' };
    case 'SW001': {
      const product = typeof error?.details === 'string' && error.details.trim() !== ''
        ? error.details
        : undefined;
      return {
        status: 422,
        code: 'insufficient_availability',
        message: 'insufficient availability',
        ...(product ? { product } : {}),
      };
    }
    case 'SG004': return { status: 429, code: 'too_many_pending', message: 'too many pending orders' };
    case 'SG005': return { status: 429, code: 'guest_rate_limited', message: 'rate limited' };
    case 'SW008': return { status: 503, code: 'store_unavailable', message: 'store unavailable' };
    default: return { status: 500, code: 'technical', message: 'technical error' };
  }
}

interface ValidBody {
  name: string;
  phone: string;
  address: string;
  notes: string | null;
  items: Array<{ product_key: string; quantity: number }>;
  turnstileToken: string;
  honeypot: string;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Validacion rapida de forma/tipos. La BD sigue siendo la autoridad. */
function validateBody(raw: unknown): ValidBody | null {
  if (!isRecord(raw)) return null;
  const { name, phone, address, notes, items, turnstile_token, company_website } = raw;
  if (typeof name !== 'string' || typeof phone !== 'string' || typeof address !== 'string') return null;
  if (notes !== undefined && notes !== null && typeof notes !== 'string') return null;
  if (company_website !== undefined && company_website !== null && typeof company_website !== 'string') return null;
  if (!Array.isArray(items) || items.length < 1 || items.length > MAX_ITEMS) return null;

  const cleanItems: ValidBody['items'] = [];
  for (const it of items) {
    if (!isRecord(it)) return null;
    if (typeof it.product_key !== 'string' || it.product_key === '') return null;
    if (typeof it.quantity !== 'number' || !Number.isFinite(it.quantity)) return null;
    // Solo estos dos campos viajan al RPC (nada de precios/tenant del cliente).
    cleanItems.push({ product_key: it.product_key, quantity: it.quantity });
  }

  return {
    name,
    phone,
    address,
    notes: typeof notes === 'string' ? notes : null,
    items: cleanItems,
    turnstileToken: typeof turnstile_token === 'string' ? turnstile_token.trim() : '',
    honeypot: typeof company_website === 'string' ? company_website.trim() : '',
  };
}

const parseList = (v: string | undefined): string[] =>
  (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);

type Cors = Record<string, string>;

function respond(status: number, body: unknown, cors: Cors): Response {
  return new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: { ...(body === null ? {} : { 'Content-Type': 'application/json' }), ...cors },
  });
}

function fail(status: number, code: string, message: string, cors: Cors, extra: Record<string, unknown> = {}) {
  return respond(status, { ok: false, code, message, ...extra }, cors);
}

type TurnstileResult = 'ok' | 'rejected' | 'technical';

async function verifyTurnstile(
  req: Request,
  token: string,
  secret: string,
  allowedHostnames: string[],
  deps: GuestOrderDeps,
): Promise<TurnstileResult> {
  const form = new URLSearchParams();
  form.set('secret', secret);
  form.set('response', token);
  const ip = req.headers.get('cf-connecting-ip')?.trim()
    || req.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  if (ip) form.set('remoteip', ip);
  form.set('idempotency_key', deps.randomUUID());

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TURNSTILE_TIMEOUT_MS);
  try {
    const res = await deps.fetch(TURNSTILE_VERIFY_URL, {
      method: 'POST',
      body: form,
      signal: controller.signal,
    });
    if (!res.ok) {
      deps.log({ level: 'ERROR', message: 'siteverify HTTP error', context: { action: 'store-guest-order', status: res.status } });
      return 'technical';
    }
    const data = await res.json() as {
      success?: boolean;
      hostname?: string;
      action?: string;
      'error-codes'?: string[];
    };
    const hostnameOk = typeof data.hostname === 'string' && allowedHostnames.includes(data.hostname);
    if (data.success !== true || !hostnameOk || data.action !== TURNSTILE_ACTION) {
      deps.log({
        level: 'WARN',
        message: 'captcha rechazado',
        context: {
          action: 'store-guest-order',
          success: data.success === true,
          hostnameOk,
          actionOk: data.action === TURNSTILE_ACTION,
          errorCodes: Array.isArray(data['error-codes']) ? data['error-codes'] : undefined,
        },
      });
      return 'rejected';
    }
    return 'ok';
  } catch (e) {
    // Solo el nombre del error: el mensaje podria arrastrar secreto/token.
    deps.log({
      level: 'ERROR',
      message: 'siteverify fallo (red/timeout/JSON)',
      context: { action: 'store-guest-order', errorName: e instanceof Error ? e.name : 'unknown' },
    });
    return 'technical';
  } finally {
    clearTimeout(timer);
  }
}

export async function handleGuestOrder(req: Request, deps: GuestOrderDeps): Promise<Response> {
  const action = 'store-guest-order';
  const origin = req.headers.get('origin');
  const allowedOrigins = parseList(deps.env.ALLOWED_ORIGINS);
  const originAllowed = origin !== null && allowedOrigins.includes(origin);
  const cors: Cors = originAllowed
    ? {
      'Access-Control-Allow-Origin': origin as string,
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
      'Access-Control-Max-Age': '86400',
      Vary: 'Origin',
    }
    : { Vary: 'Origin' };

  // 1. Metodo
  if (req.method !== 'POST' && req.method !== 'OPTIONS') {
    return fail(405, 'method_not_allowed', 'only POST is accepted', { ...cors, Allow: 'POST, OPTIONS' });
  }

  // 2. CORS (falla cerrado: sin lista configurada nadie pasa)
  if (allowedOrigins.length === 0) {
    deps.log({ level: 'ERROR', message: 'ALLOWED_ORIGINS no configurado', context: { action } });
    return fail(500, 'technical', 'server misconfigured', cors);
  }
  if (!originAllowed) {
    deps.log({ level: 'WARN', message: 'origin no permitido', context: { action, origin: origin ?? null } });
    return fail(403, 'origin_not_allowed', 'origin not allowed', { Vary: 'Origin' });
  }
  if (req.method === 'OPTIONS') return respond(204, null, cors);

  // 3. Tamano, JSON, tipos
  const declared = Number(req.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    return fail(413, 'payload_too_large', 'payload too large', cors);
  }
  let text: string;
  try {
    text = await req.text();
  } catch {
    return fail(400, 'invalid_request', 'unreadable body', cors);
  }
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) {
    return fail(413, 'payload_too_large', 'payload too large', cors);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return fail(400, 'invalid_request', 'invalid JSON', cors);
  }
  const body = validateBody(parsed);
  if (!body) return fail(400, 'invalid_request', 'invalid request body', cors);

  // 4. Honeypot: respuesta de exito falsa, sin tocar nada
  if (body.honeypot !== '') {
    deps.log({ level: 'WARN', message: 'honeypot activado', context: { action } });
    return respond(200, { ok: true, order_number: null }, cors);
  }

  // 5. Turnstile
  if (body.turnstileToken === '') {
    deps.log({ level: 'WARN', message: 'sin token de captcha', context: { action } });
    return fail(403, 'captcha_failed', 'captcha required', cors);
  }
  const secret = deps.env.TURNSTILE_SECRET_KEY?.trim();
  const hostnames = parseList(deps.env.TURNSTILE_ALLOWED_HOSTNAMES);
  if (!secret || hostnames.length === 0) {
    deps.log({ level: 'ERROR', message: 'config de Turnstile incompleta', context: { action } });
    return fail(500, 'technical', 'server misconfigured', cors);
  }
  const captcha = await verifyTurnstile(req, body.turnstileToken, secret, hostnames, deps);
  if (captcha === 'rejected') return fail(403, 'captcha_failed', 'captcha failed', cors);
  if (captcha === 'technical') return fail(502, 'technical', 'captcha verification unavailable', cors);

  // 6. RPC (service_role, inyectado). Solo estos 5 argumentos: el tenant lo resuelve la BD.
  let result: Awaited<ReturnType<GuestOrderDeps['rpc']>>;
  try {
    result = await deps.rpc('store_create_guest_order', {
      p_name: body.name,
      p_phone: body.phone,
      p_address: body.address,
      p_items: body.items,
      p_notes: body.notes,
    });
  } catch (e) {
    deps.log({
      level: 'ERROR',
      message: 'rpc lanzo excepcion',
      context: { action, phone: maskPhone(body.phone), errorName: e instanceof Error ? e.name : 'unknown' },
    });
    return fail(500, 'technical', 'technical error', cors);
  }

  // 7. Mapeo + logs sin PII
  if (result.error) {
    const mapped = mapRpcError(result.error);
    deps.log({
      level: mapped.status >= 500 ? 'ERROR' : 'WARN',
      message: 'rpc rechazo el pedido',
      context: { action, phone: maskPhone(body.phone), sqlstate: result.error.code ?? null, code: mapped.code },
    });
    return fail(mapped.status, mapped.code, mapped.message, cors, mapped.product ? { product: mapped.product } : {});
  }

  const row = Array.isArray(result.data) ? result.data[0] : result.data;
  if (!isRecord(row) || typeof row.order_number !== 'string') {
    deps.log({ level: 'ERROR', message: 'rpc sin filas', context: { action, phone: maskPhone(body.phone) } });
    return fail(500, 'technical', 'technical error', cors);
  }
  deps.log({
    level: 'INFO',
    message: 'pedido de invitado creado',
    context: { action, phone: maskPhone(body.phone), orderNumber: row.order_number, items: body.items.length },
  });
  return respond(200, { ok: true, order_number: row.order_number, total: row.total }, cors);
}
