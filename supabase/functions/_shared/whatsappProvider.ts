/**
 * supabase/functions/_shared/whatsappProvider.ts
 * Contrato WhatsAppProvider + adaptador Meta Cloud API. `fetch` se inyecta (sin globals):
 * corre igual en Deno, vitest y con un fake. send() NUNCA lanza y el token nunca sale en errores.
 */
import { parseMetaWebhook, type ParsedWebhook } from './whatsappInbound.ts';
import { classifyMetaError, type ClassifiedError, type ClassifyInput } from './whatsappRetry.ts';

export type { ClassifiedError, ClassifyInput } from './whatsappRetry.ts';

export interface SendMessage {
    phoneNumberId: string;
    /** Telefono (wa_id). Null cuando el contacto solo tiene BSUID. */
    to: string | null;
    /** BSUID (user_id). Se envia como `recipient` solo si no hay `to` (Meta: `to` gana si ambos). */
    toUserId?: string | null;
    kind: 'text' | 'template';
    /** text: `{ body: string }`; template: el objeto `template` de la Cloud API (name, language, components). */
    payload: unknown;
}

export type SendResult = { ok: true; wamid: string } | { ok: false; error: ClassifiedError };

export interface WhatsAppProvider {
    parseInbound(json: unknown): ParsedWebhook;
    send(msg: SendMessage): Promise<SendResult>;
    classifyError(input: ClassifyInput): ClassifiedError;
}

export interface MetaCloudProviderOptions {
    fetch: typeof fetch;
    accessToken: string;
    apiVersion: string;
    timeoutMs: number;
}

const GRAPH_BASE = 'https://graph.facebook.com';

function buildBody(msg: SendMessage): Record<string, unknown> {
    const base = msg.to
        ? { messaging_product: 'whatsapp', to: msg.to }
        : { messaging_product: 'whatsapp', recipient: msg.toUserId };
    if (msg.kind === 'template') return { ...base, type: 'template', template: msg.payload };
    const body = typeof msg.payload === 'object' && msg.payload !== null ? (msg.payload as { body?: unknown }).body : undefined;
    return { ...base, type: 'text', text: { body: typeof body === 'string' ? body : '' } };
}

function extractWamid(body: unknown): string | null {
    if (typeof body !== 'object' || body === null) return null;
    const messages = (body as { messages?: unknown }).messages;
    if (!Array.isArray(messages) || typeof messages[0] !== 'object' || messages[0] === null) return null;
    const id = (messages[0] as { id?: unknown }).id;
    return typeof id === 'string' && id.length > 0 ? id : null;
}

const GRAPH_VERSION_RE = /^v[0-9]+\.[0-9]+$/;

/**
 * Construye el proveedor Meta leyendo WHATSAPP_ACCESS_TOKEN y WHATSAPP_GRAPH_API_VERSION del env (por request).
 * Falla rapido con mensajes fijos que solo nombran la variable, jamas su valor.
 */
export function createMetaProviderFromEnv(
    env: (key: string) => string | undefined,
    fetchImpl: typeof fetch,
    timeoutMs = 10_000,
): WhatsAppProvider {
    const accessToken = env('WHATSAPP_ACCESS_TOKEN');
    if (!accessToken) throw new Error('whatsapp provider: WHATSAPP_ACCESS_TOKEN is not configured');
    const apiVersion = env('WHATSAPP_GRAPH_API_VERSION');
    if (!apiVersion || !GRAPH_VERSION_RE.test(apiVersion)) {
        throw new Error('whatsapp provider: WHATSAPP_GRAPH_API_VERSION is not configured or malformed (expected e.g. v26.0)');
    }
    return createMetaCloudProvider({ fetch: fetchImpl, accessToken, apiVersion, timeoutMs });
}

export function createMetaCloudProvider(opts: MetaCloudProviderOptions): WhatsAppProvider {
    const { fetch: doFetch, accessToken, apiVersion, timeoutMs } = opts;
    // Mensajes de error fijos: jamas incluyen valores de secretos.
    if (!apiVersion) throw new Error('whatsapp provider: apiVersion is required');
    if (!accessToken) throw new Error('whatsapp provider: accessToken is required');

    const scrub = (e: ClassifiedError): ClassifiedError => ({ ...e, message: e.message.split(accessToken).join('[redacted]') });
    const classifyError = (input: ClassifyInput): ClassifiedError => scrub(classifyMetaError(input));

    return {
        parseInbound: parseMetaWebhook,
        classifyError,
        async send(msg) {
            if (!msg.to && !msg.toUserId) {
                return { ok: false, error: { class: 'permanent', code: 'no_recipient', message: 'missing recipient (to / toUserId)' } };
            }
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), timeoutMs);
            try {
                const res = await doFetch(`${GRAPH_BASE}/${apiVersion}/${msg.phoneNumberId}/messages`, {
                    method: 'POST',
                    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
                    body: JSON.stringify(buildBody(msg)),
                    signal: controller.signal,
                });
                const text = await res.text();
                let body: unknown = null;
                try { body = JSON.parse(text); } catch { /* cuerpo no JSON: se clasifica por status */ }
                if (res.ok) {
                    const wamid = extractWamid(body);
                    if (wamid) return { ok: true, wamid };
                    return { ok: false, error: { ...classifyError({ httpStatus: res.status, body }), message: 'malformed success response' } };
                }
                return { ok: false, error: classifyError({ httpStatus: res.status, body }) };
            } catch (e) {
                return { ok: false, error: classifyError({ httpStatus: null, body: null, networkError: e }) };
            } finally {
                clearTimeout(timer);
            }
        },
    };
}
