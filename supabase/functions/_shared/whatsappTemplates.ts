/**
 * supabase/functions/_shared/whatsappTemplates.ts
 * Construccion pura del objeto `template` de la Cloud API a partir de la config del tenant
 * (`whatsapp_templates`) y de `payload.vars` de la fila del outbox.
 */

export const TEMPLATE_EVENTS = {
    order_status: ['business_name', 'order_number', 'status_label'],
    repurchase_reminder: ['customer_name', 'business_name'],
} as const;

export interface TemplateConfig {
    name: string;
    language: string;
    param_keys: string[];
}

export type BuildTemplateResult = { ok: true; payload: unknown } | { ok: false; missing: string[] };

function asText(v: unknown): string | null {
    if (typeof v === 'string') return v.trim().length > 0 ? v : null;
    if (typeof v === 'number' && Number.isFinite(v)) return String(v);
    return null;
}

export function buildTemplatePayload(t: TemplateConfig, vars: Record<string, unknown>): BuildTemplateResult {
    const source = typeof vars === 'object' && vars !== null && !Array.isArray(vars) ? vars : {};
    const missing: string[] = [];
    const parameters: { type: 'text'; text: string }[] = [];
    for (const key of t.param_keys) {
        const text = asText(source[key]);
        if (text === null) missing.push(key);
        else parameters.push({ type: 'text', text });
    }
    if (missing.length > 0) return { ok: false, missing };
    return {
        ok: true,
        payload: { name: t.name, language: { code: t.language }, components: [{ type: 'body', parameters }] },
    };
}
