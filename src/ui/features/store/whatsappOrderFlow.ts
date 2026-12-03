import { StoreError } from '../../../services/storeService';

/**
 * whatsappOrderFlow.ts
 * ─────────────────────────────────────────────────────────────────
 * Clasificadores PUROS del resultado de "Pedir por WhatsApp" (design E.8, matriz de fallas):
 *
 *  - `ok`       el pedido se creo: se vacia el carrito y se abre WhatsApp con el numero.
 *  - `business` el servidor rechazo por una regla de negocio: se muestra el mensaje y NO se abre WA.
 *  - `degraded` falla tecnica o techo por tenant (E-D12): NO se vacia el carrito y se abre WA SIN numero.
 */

export type WhatsAppOrderOutcome =
    | { kind: 'ok'; orderNumber: string | null }
    | { kind: 'business'; i18nKey: string; product?: string; resetCaptcha?: boolean }
    | { kind: 'degraded' };

const DEGRADED: WhatsAppOrderOutcome = { kind: 'degraded' };

/** `code` de la Edge Function (E.7) => clave i18n. Cualquier otro codigo es degradado. */
const BUSINESS_KEY_BY_CODE: Record<string, string> = {
    invalid_name: 'store.whatsapp.errors.invalid_name',
    invalid_phone: 'store.whatsapp.errors.invalid_phone',
    invalid_address: 'store.whatsapp.errors.invalid_address',
    invalid_items: 'store.errors.invalid_items',
    too_many_items: 'store.errors.too_many_items',
    invalid_quantity: 'store.errors.invalid_quantity',
    product_unavailable: 'store.errors.product_unavailable',
    too_many_pending: 'store.whatsapp.errors.too_many_pending',
    store_unavailable: 'store.whatsapp.errors.store_unavailable',
};

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * Clasifica la respuesta de `POST /functions/v1/store-guest-order`.
 * `status` es `null` ante red/timeout/abort; `body` es `undefined` si la respuesta no fue JSON.
 */
export function classifyGuestOrderResult(status: number | null, body: unknown): WhatsAppOrderOutcome {
    if (status === null || !isRecord(body)) return DEGRADED;

    if (body.ok === true) {
        const n = body.order_number;
        return { kind: 'ok', orderNumber: typeof n === 'string' && n.trim() !== '' ? n : null };
    }

    const code = typeof body.code === 'string' ? body.code : '';
    if (code === 'captcha_failed') {
        return { kind: 'business', i18nKey: 'store.whatsapp.captchaFailed', resetCaptcha: true };
    }
    if (code === 'insufficient_availability') {
        const product = typeof body.product === 'string' && body.product.trim() !== '' ? body.product.trim() : undefined;
        return product
            ? { kind: 'business', i18nKey: 'store.errors.insufficient_availability', product }
            : { kind: 'business', i18nKey: 'store.errors.insufficient_availability' };
    }
    const key = BUSINESS_KEY_BY_CODE[code];
    if (key) return { kind: 'business', i18nKey: key };

    // technical, guest_rate_limited (E-D12), origin_not_allowed, 5xx, codigo desconocido...
    return DEGRADED;
}

/**
 * Clasifica el fallo de `createStoreOrder` (logueado). Un `StoreError` con clave de negocio
 * (SW00x / 42501 ya mapeados) es de negocio; `generic`, red o cualquier otra cosa es degradado.
 */
export function classifyLoggedInOrderError(error: unknown): WhatsAppOrderOutcome {
    if (!(error instanceof StoreError) || error.i18nKey === 'store.errors.generic') return DEGRADED;
    return error.productName
        ? { kind: 'business', i18nKey: error.i18nKey, product: error.productName }
        : { kind: 'business', i18nKey: error.i18nKey };
}
