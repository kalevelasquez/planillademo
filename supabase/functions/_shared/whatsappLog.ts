/**
 * supabase/functions/_shared/whatsappLog.ts
 * Logging seguro para WhatsApp: telefonos enmascarados con maskPhone (guestOrder.ts) y
 * campos sensibles (body, firma, tokens, secretos, payload) eliminados antes de emitir.
 */
import { maskPhone, type LogEntry } from './guestOrder.ts';

const PHONE_KEYS = new Set(['wa_id', 'to', 'to_wa_id', 'from', 'recipient_id', 'phone', 'display_phone']);
const DROP_KEY = /body|signature|token|secret|authorization|payload/i;

function sanitizeValue(v: unknown): unknown {
    if (Array.isArray(v)) return v.map(sanitizeValue);
    if (typeof v === 'object' && v !== null) return sanitizeLogFields(v as Record<string, unknown>);
    return v;
}

export function sanitizeLogFields(fields: Record<string, unknown>): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(fields)) {
        if (DROP_KEY.test(k)) continue;
        out[k] = PHONE_KEYS.has(k.toLowerCase()) ? maskPhone(v) : sanitizeValue(v);
    }
    return out;
}

export function logEvent(
    log: (entry: LogEntry) => void,
    level: LogEntry['level'],
    message: string,
    fields: Record<string, unknown> = {},
): void {
    log({ level, message, context: sanitizeLogFields(fields) });
}
