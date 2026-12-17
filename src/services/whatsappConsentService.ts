import { supabase } from './authService';

/**
 * whatsappConsentService.ts
 * Consentimiento de WhatsApp por cliente (append-only, migracion 20261229090000). Lectura: SELECT de
 * `whatsapp_consents` bajo RLS (clientes.view + alcance). Escritura: RPC `set_customer_whatsapp_consent`
 * (clientes.edit; la nota es obligatoria y queda como evidencia).
 */

export type ConsentCategory = 'marketing' | 'utility';
/** 'minimal' (solo utility): solo avisos de "En preparacion" y "Cancelado"; sin fila se presenta tambien como minimal. */
export type ConsentStatus = 'opted_in' | 'opted_out' | 'minimal';
export type ConsentSource = 'chat' | 'staff';

export interface ConsentRow {
    id: string;
    customerId: string | null;
    category: ConsentCategory;
    status: ConsentStatus;
    source: ConsentSource;
    note: string | null;
    createdAt: string;
}

export type WhatsappConsentErrorKey =
    | 'customerProfile.consent.errors.forbidden'
    | 'customerProfile.consent.errors.invalidNote'
    | 'customerProfile.consent.errors.notFound'
    | 'customerProfile.consent.errors.generic';

export class WhatsappConsentError extends Error {
    readonly i18nKey: WhatsappConsentErrorKey;
    constructor(i18nKey: WhatsappConsentErrorKey) {
        super(i18nKey);
        this.name = 'WhatsappConsentError';
        this.i18nKey = i18nKey;
    }
}

const toConsentError = (error: unknown): WhatsappConsentError => {
    const e = error as { code?: string; message?: string } | null;
    if (e?.code === '42501') return new WhatsappConsentError('customerProfile.consent.errors.forbidden');
    if (e?.code === 'P0002') return new WhatsappConsentError('customerProfile.consent.errors.notFound');
    if (e?.code === '22023' && e.message === 'invalid_note') return new WhatsappConsentError('customerProfile.consent.errors.invalidNote');
    // El mensaje de la BD nunca se expone.
    return new WhatsappConsentError('customerProfile.consent.errors.generic');
};

const HISTORY_LIMIT = 20;

/**
 * Un nivel desconocido nunca amplia permisos (spec "Unknown level is safe"): descartar la fila dejaria ver una
 * aceptacion mas vieja como vigente. utility -> minimal; marketing (donde minimal no existe) -> opted_out.
 */
const normalizeStatus = (category: ConsentCategory, status: unknown): ConsentStatus => {
    if (status === 'opted_in' || status === 'opted_out') return status;
    if (status === 'minimal' && category === 'utility') return 'minimal';
    return category === 'utility' ? 'minimal' : 'opted_out';
};

const normalize = (raw: unknown): ConsentRow | null => {
    if (typeof raw !== 'object' || raw === null) return null;
    const r = raw as Record<string, unknown>;
    const category = r.category;
    const status = r.status;
    const source = r.source;
    if (typeof r.id !== 'string' || typeof r.created_at !== 'string') return null;
    if (category !== 'marketing' && category !== 'utility') return null;
    if (source !== 'chat' && source !== 'staff') return null;
    return {
        id: r.id,
        customerId: typeof r.customer_id === 'string' ? r.customer_id : null,
        category,
        status: normalizeStatus(category, status),
        source,
        note: typeof r.note === 'string' ? r.note : null,
        createdAt: r.created_at,
    };
};

/** Ultimas 20 filas de consentimiento del cliente, la mas reciente primero. */
export async function listCustomerConsents(customerId: string): Promise<ConsentRow[]> {
    try {
        const { data, error } = await supabase
            .from('whatsapp_consents')
            .select('id, customer_id, category, status, source, note, created_at')
            .eq('customer_id', customerId)
            .order('created_at', { ascending: false })
            .limit(HISTORY_LIMIT);
        if (error) throw toConsentError(error);
        const rows: unknown[] = Array.isArray(data) ? data : [];
        return rows.map(normalize).filter((r): r is ConsentRow => r !== null);
    } catch (e) {
        throw e instanceof WhatsappConsentError ? e : toConsentError(e);
    }
}

export interface SetCustomerConsentInput {
    customerId: string;
    category: ConsentCategory;
    status: ConsentStatus;
    note: string;
}

/** Registra el consentimiento tomado fuera del chat (staff). */
export async function setCustomerConsent(input: SetCustomerConsentInput): Promise<void> {
    try {
        const { error } = await supabase.rpc('set_customer_whatsapp_consent', {
            p_customer_id: input.customerId,
            p_category: input.category,
            p_status: input.status,
            p_note: input.note.trim(),
        });
        if (error) throw toConsentError(error);
    } catch (e) {
        throw e instanceof WhatsappConsentError ? e : toConsentError(e);
    }
}
