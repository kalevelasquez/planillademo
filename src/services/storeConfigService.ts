import { supabase } from './authService';

/**
 * storeConfigService.ts
 * ─────────────────────────────────────────────────────────────────
 * Configuracion de la tienda desde el panel (cliente ADMIN). Hoy: numero de WhatsApp del negocio
 * (`tenants.store_whatsapp`). El servidor exige rol admin real y normaliza a `503XXXXXXXX`
 * (RPCs `get_store_whatsapp` / `set_store_whatsapp`, migracion 20261217090000).
 */

export type StoreConfigErrorKey =
    | 'settings.storeWhatsapp.invalid'
    | 'settings.storeWhatsapp.adminOnly'
    | 'settings.storeWhatsapp.error';

export class StoreConfigError extends Error {
    readonly i18nKey: StoreConfigErrorKey;
    constructor(i18nKey: StoreConfigErrorKey) {
        super(i18nKey);
        this.name = 'StoreConfigError';
        this.i18nKey = i18nKey;
    }
}

const toConfigError = (error: unknown): StoreConfigError => {
    const code = (error as { code?: string } | null)?.code;
    if (code === 'SC001') return new StoreConfigError('settings.storeWhatsapp.invalid');
    if (code === '42501') return new StoreConfigError('settings.storeWhatsapp.adminOnly');
    // El mensaje de la BD nunca se expone.
    return new StoreConfigError('settings.storeWhatsapp.error');
};

const cleanNumber = (value: unknown): string | null =>
    typeof value === 'string' && value.trim() !== '' ? value.trim() : null;

/** Numero guardado (`503XXXXXXXX`) o `null` si no hay. Solo admin. */
export async function getStoreWhatsapp(): Promise<string | null> {
    try {
        const { data, error } = await supabase.rpc('get_store_whatsapp');
        if (error) throw toConfigError(error);
        return cleanNumber(data);
    } catch (e) {
        throw e instanceof StoreConfigError ? e : toConfigError(e);
    }
}

/** Guarda (o quita con `null`/vacio) el numero. Devuelve el numero normalizado o `null`. */
export async function setStoreWhatsapp(input: string | null): Promise<string | null> {
    try {
        const { data, error } = await supabase.rpc('set_store_whatsapp', { p_number: (input ?? '').trim() });
        if (error) throw toConfigError(error);
        return cleanNumber(data);
    } catch (e) {
        throw e instanceof StoreConfigError ? e : toConfigError(e);
    }
}
