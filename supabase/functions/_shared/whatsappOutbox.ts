/**
 * supabase/functions/_shared/whatsappOutbox.ts
 * Hook de productores (Etapa 1/2): clave de dedupe estable y encolado via RPC `whatsapp_enqueue_outbound`
 * (solo service_role). Nunca lanza por `disabled | no_account | duplicate`: son resultados normales.
 */

export type EnqueueReason = 'disabled' | 'no_account' | 'duplicate' | 'no_consent' | null;
export type EnqueueCategory = 'service' | 'utility' | 'marketing';

export interface EnqueueResult {
    enqueued: boolean;
    id: string | null;
    reason: EnqueueReason;
}

export interface WhatsAppOutboxDeps {
    rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { code?: string; message?: string } | null }>;
}

export interface EnqueueArgs {
    tenantId: string;
    eventType: string;
    dedupeKey: string;
    /** Telefono (wa_id) o null si el contacto solo tiene BSUID. */
    toWaId: string | null;
    toUserId?: string | null;
    kind: 'text' | 'template';
    payload: unknown;
    orderId?: string | null;
    /** Cliente destinatario (consentimiento 2a). */
    customerId?: string | null;
    /** `service` (por defecto, sin chequeo de consentimiento) | `utility` | `marketing`. */
    category?: EnqueueCategory;
}

export class WhatsAppOutboxError extends Error {
    readonly sqlstate: string | null;
    constructor(message: string, sqlstate: string | null = null) {
        super(message);
        this.name = 'WhatsAppOutboxError';
        this.sqlstate = sqlstate;
    }
}

const EVENT_TYPE_RE = /^[a-z][a-z0-9_]{2,40}$/;
const PHONE_LIKE_RE = /^\+?[0-9]{8,15}$/;
const MAX_KEY_LEN = 200;
const HEAD_LEN = 170;

/** FNV-1a 32 bits con semilla; dos semillas dan 16 hex (suficiente para desambiguar claves largas). */
function fnv1a(text: string, seed: number): string {
    let h = seed >>> 0;
    for (let i = 0; i < text.length; i++) {
        h ^= text.charCodeAt(i);
        h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h.toString(16).padStart(8, '0');
}

/**
 * `eventType:part1:part2...`. Determinista, <= 200 chars, sin PII: rechaza partes con forma de telefono.
 * Usar ids internos (order_id, estado) como partes, nunca telefonos ni nombres.
 */
export function buildDedupeKey(eventType: string, parts: readonly string[]): string {
    if (!EVENT_TYPE_RE.test(eventType)) throw new Error('whatsapp outbox: invalid event_type');
    const norm = parts.map((p) => {
        const raw = String(p).trim();
        if (PHONE_LIKE_RE.test(raw)) throw new Error('whatsapp outbox: dedupe part looks like a phone number (PII)');
        return raw.toLowerCase().replace(/[^a-z0-9_.-]+/g, '-');
    });
    const key = [eventType, ...norm].join(':');
    if (key.length <= MAX_KEY_LEN) return key;
    return `${key.slice(0, HEAD_LEN)}~${fnv1a(key, 0x811c9dc5)}${fnv1a(key, 0x9747b28c)}`;
}

function isRecord(v: unknown): v is Record<string, unknown> {
    return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export async function enqueueOutbound(deps: WhatsAppOutboxDeps, args: EnqueueArgs): Promise<EnqueueResult> {
    const { data, error } = await deps.rpc('whatsapp_enqueue_outbound', {
        p_tenant_id: args.tenantId,
        p_event_type: args.eventType,
        p_dedupe_key: args.dedupeKey,
        p_to_wa_id: args.toWaId,
        p_kind: args.kind,
        p_payload: args.payload,
        p_order_id: args.orderId ?? null,
        p_to_user_id: args.toUserId ?? null,
        p_customer_id: args.customerId ?? null,
        p_category: args.category ?? 'service',
    });
    // El mensaje crudo del error puede traer datos del payload: solo se conserva el sqlstate.
    if (error) throw new WhatsAppOutboxError('whatsapp_enqueue_outbound failed', error.code ?? null);
    if (!isRecord(data) || typeof data.enqueued !== 'boolean') {
        throw new WhatsAppOutboxError('whatsapp_enqueue_outbound returned an unexpected shape');
    }
    return {
        enqueued: data.enqueued,
        id: typeof data.id === 'string' ? data.id : null,
        reason: typeof data.reason === 'string' ? (data.reason as EnqueueReason) : null,
    };
}
