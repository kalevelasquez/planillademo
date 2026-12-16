/**
 * supabase/functions/_shared/whatsappWebhook.ts
 * Handler del webhook de WhatsApp Cloud API (Meta). Toda la logica vive aqui (testeable con vitest);
 * `whatsapp-webhook/index.ts` solo cablea dependencias.
 *
 * Flujo POST (design D2/D3): arrayBuffer -> tamano <= 2 MB (413) -> firma HMAC sobre los bytes crudos (401)
 * -> JSON.parse (400) -> una RPC `whatsapp_ingest` por phone_number_id -> 200 (o 500 si una RPC falla,
 * Meta reintenta y el dedupe SQL lo vuelve seguro). Nunca encola salida ni llama a Meta (sin fetch).
 * Secretos: se leen por request desde `deps.env`; jamas se loguean (body, firma, tokens, telefonos completos).
 */
import type { LogEntry } from './guestOrder.ts';
import { collapseStatuses, parseMetaWebhook } from './whatsappInbound.ts';
import { logEvent } from './whatsappLog.ts';
import { timingSafeEqual, verifyMetaSignature } from './whatsappSignature.ts';

export const MAX_BODY_BYTES = 2 * 1024 * 1024;

export interface WhatsAppWebhookRpcError {
    code?: string;
    message?: string;
}

export interface WhatsAppWebhookDeps {
    /** Se invoca en cada request (nunca al cargar el modulo) para que un cambio de secretos aplique sin redeploy. */
    env: (key: string) => string | undefined;
    rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: WhatsAppWebhookRpcError | null }>;
    now: () => Date;
    log: (entry: LogEntry) => void;
    /** Hook post-ingest para el bot (2a): solo se invoca con cuenta encontrada+habilitada y mensajes de texto. */
    onInbound?: (args: InboundHookArgs) => Promise<void>;
    /** Registra trabajo en segundo plano (EdgeRuntime.waitUntil). Sin el, el hook se espera antes de responder. */
    defer?: (promise: Promise<unknown>) => void;
}

export interface InboundHookArgs {
    tenantId: string;
    wamids: string[];
}

const ACTION = 'whatsapp-webhook';
const encoder = new TextEncoder();

const respond = (status: number, body = '', contentType = 'text/plain; charset=utf-8'): Response =>
    new Response(body, { status, headers: { 'content-type': contentType } });

function isRecord(v: unknown): v is Record<string, unknown> {
    return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function handleHandshake(req: Request, deps: WhatsAppWebhookDeps): Response {
    const params = new URL(req.url).searchParams;
    const expected = deps.env('WHATSAPP_VERIFY_TOKEN');
    const given = params.get('hub.verify_token');
    const challenge = params.get('hub.challenge');
    const ok =
        params.get('hub.mode') === 'subscribe' &&
        !!expected &&
        given !== null &&
        challenge !== null &&
        timingSafeEqual(encoder.encode(given), encoder.encode(expected));
    if (!ok) {
        logEvent(deps.log, 'WARN', 'handshake rechazado', { action: ACTION });
        return respond(403, 'forbidden');
    }
    return respond(200, challenge);
}

/**
 * Hook post-ingest (2a, D10): nunca cambia la respuesta a Meta. Los errores se capturan y se loguean
 * solo con el nombre del error (sin telefono ni cuerpo). Con `defer` no se espera (EdgeRuntime.waitUntil).
 */
function dispatchInbound(deps: WhatsAppWebhookDeps, args: InboundHookArgs): Promise<void> {
    if (!deps.onInbound) return Promise.resolve();
    const run = async (): Promise<void> => {
        try {
            await deps.onInbound?.(args);
        } catch (e) {
            logEvent(deps.log, 'WARN', 'onInbound fallo', {
                action: ACTION, tenant_id: args.tenantId, errorName: e instanceof Error ? e.name : 'unknown', wamids: args.wamids.length,
            });
        }
    };
    const p = run();
    if (deps.defer) {
        deps.defer(p);
        return Promise.resolve();
    }
    return p;
}

async function handleDelivery(req: Request, deps: WhatsAppWebhookDeps): Promise<Response> {
    const declared = Number(req.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return respond(413, 'payload too large');

    const raw = new Uint8Array(await req.arrayBuffer());
    if (raw.byteLength > MAX_BODY_BYTES) return respond(413, 'payload too large');

    const secret = deps.env('WHATSAPP_APP_SECRET');
    if (!secret) logEvent(deps.log, 'ERROR', 'WHATSAPP_APP_SECRET sin configurar', { action: ACTION });
    const valid = await verifyMetaSignature(raw, req.headers.get('x-hub-signature-256'), secret ?? '');
    if (!valid) {
        logEvent(deps.log, 'WARN', 'firma invalida', { action: ACTION });
        return respond(401, 'invalid signature');
    }

    let json: unknown;
    try {
        json = JSON.parse(new TextDecoder().decode(raw));
    } catch {
        logEvent(deps.log, 'WARN', 'json invalido', { action: ACTION });
        return respond(400, 'invalid json');
    }

    let failed = false;
    for (const group of parseMetaWebhook(json).groups) {
        const counts = { messages: group.messages.length, echoes: group.echoes.length, statuses: group.statuses.length };
        try {
            const { data, error } = await deps.rpc('whatsapp_ingest', {
                p_phone_number_id: group.phone_number_id,
                p_events: {
                    messages: group.messages,
                    echoes: group.echoes,
                    statuses: collapseStatuses(group.statuses),
                },
            });
            if (error) {
                failed = true;
                logEvent(deps.log, 'ERROR', 'whatsapp_ingest fallo', {
                    action: ACTION, phone_number_id: group.phone_number_id, sqlstate: error.code ?? null, ...counts,
                });
            } else if (isRecord(data) && data.found === false) {
                logEvent(deps.log, 'WARN', 'cuenta desconocida', {
                    action: ACTION, phone_number_id: group.phone_number_id, ...counts,
                });
            } else {
                logEvent(deps.log, 'INFO', 'lote ingerido', {
                    action: ACTION, phone_number_id: group.phone_number_id, received_at: deps.now().toISOString(), ...counts,
                });
                if (isRecord(data) && data.enabled === true && typeof data.tenant_id === 'string') {
                    const wamids = group.messages.filter((m) => m.kind === 'text').map((m) => m.wamid);
                    if (wamids.length > 0) await dispatchInbound(deps, { tenantId: data.tenant_id, wamids });
                }
            }
        } catch (e) {
            failed = true;
            logEvent(deps.log, 'ERROR', 'whatsapp_ingest lanzo', {
                action: ACTION, phone_number_id: group.phone_number_id, errorName: e instanceof Error ? e.name : 'unknown',
            });
        }
    }
    return failed ? respond(500, 'ingest failed') : respond(200, 'ok');
}

export async function handleWhatsAppWebhook(req: Request, deps: WhatsAppWebhookDeps): Promise<Response> {
    if (req.method === 'GET') return handleHandshake(req, deps);
    if (req.method === 'POST') return handleDelivery(req, deps);
    return respond(405, 'method not allowed');
}
