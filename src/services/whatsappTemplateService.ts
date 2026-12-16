import { supabase } from './authService';

/**
 * whatsappTemplateService.ts
 * Plantillas de WhatsApp por tenant (solo admin). Se leen/escriben unicamente por RPC
 * (`list_whatsapp_templates` / `upsert_whatsapp_template`, migracion 20261229090000): la tabla no tiene grants.
 */

export type TemplateEventType = 'order_status' | 'repurchase_reminder';

export interface WhatsappTemplate {
    id: string;
    eventType: TemplateEventType;
    templateName: string;
    languageCode: string;
    category: 'utility' | 'marketing';
    paramKeys: string[];
    enabled: boolean;
}

export interface UpsertWhatsappTemplateInput {
    eventType: TemplateEventType;
    name: string;
    language: string;
    paramKeys: string[];
    enabled: boolean;
}

export type WhatsappTemplateErrorKey =
    | 'settings.whatsappTemplates.errors.adminOnly'
    | 'settings.whatsappTemplates.errors.invalid'
    | 'settings.whatsappTemplates.errors.generic';

export class WhatsappTemplateError extends Error {
    readonly i18nKey: WhatsappTemplateErrorKey;
    constructor(i18nKey: WhatsappTemplateErrorKey) {
        super(i18nKey);
        this.name = 'WhatsappTemplateError';
        this.i18nKey = i18nKey;
    }
}

const toTemplateError = (error: unknown): WhatsappTemplateError => {
    const code = (error as { code?: string } | null)?.code;
    if (code === '42501') return new WhatsappTemplateError('settings.whatsappTemplates.errors.adminOnly');
    if (code === '23514' || code === '22023') return new WhatsappTemplateError('settings.whatsappTemplates.errors.invalid');
    // El mensaje de la BD nunca se expone.
    return new WhatsappTemplateError('settings.whatsappTemplates.errors.generic');
};

const EVENTS: readonly string[] = ['order_status', 'repurchase_reminder'];

const normalize = (raw: unknown): WhatsappTemplate | null => {
    if (typeof raw !== 'object' || raw === null) return null;
    const r = raw as Record<string, unknown>;
    if (typeof r.id !== 'string' || typeof r.event_type !== 'string' || !EVENTS.includes(r.event_type)) return null;
    return {
        id: r.id,
        eventType: r.event_type as TemplateEventType,
        templateName: typeof r.template_name === 'string' ? r.template_name : '',
        languageCode: typeof r.language_code === 'string' ? r.language_code : 'es',
        category: r.category === 'marketing' ? 'marketing' : 'utility',
        paramKeys: Array.isArray(r.param_keys) ? r.param_keys.filter((k): k is string => typeof k === 'string') : [],
        enabled: r.enabled === true,
    };
};

/** Plantillas configuradas del tenant (una por evento a lo sumo). Solo admin. */
export async function listWhatsappTemplates(): Promise<WhatsappTemplate[]> {
    try {
        const { data, error } = await supabase.rpc('list_whatsapp_templates');
        if (error) throw toTemplateError(error);
        const rows: unknown[] = Array.isArray(data) ? data : [];
        return rows.map(normalize).filter((t): t is WhatsappTemplate => t !== null);
    } catch (e) {
        throw e instanceof WhatsappTemplateError ? e : toTemplateError(e);
    }
}

/** Crea/actualiza la plantilla del evento. La categoria la deriva el servidor del evento. */
export async function upsertWhatsappTemplate(input: UpsertWhatsappTemplateInput): Promise<WhatsappTemplate> {
    try {
        const { data, error } = await supabase.rpc('upsert_whatsapp_template', {
            p_event_type: input.eventType,
            p_name: input.name.trim(),
            p_language: input.language.trim(),
            p_param_keys: input.paramKeys,
            p_enabled: input.enabled,
        });
        if (error) throw toTemplateError(error);
        const t = normalize(data);
        if (!t) throw new WhatsappTemplateError('settings.whatsappTemplates.errors.generic');
        return t;
    } catch (e) {
        throw e instanceof WhatsappTemplateError ? e : toTemplateError(e);
    }
}
