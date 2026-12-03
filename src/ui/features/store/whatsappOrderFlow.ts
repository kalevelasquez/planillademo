import { StoreError } from '../../../services/storeService';
import type { WhatsAppOrderOutcome } from '../../../services/whatsappOrderErrors';

export { classifyGuestOrderResult, type WhatsAppOrderOutcome } from '../../../services/whatsappOrderErrors';

/**
 * whatsappOrderFlow.ts
 * ─────────────────────────────────────────────────────────────────
 * Clasificador del fallo de "Pedir por WhatsApp" para el usuario logueado. El clasificador de la
 * Edge Function (invitado) vive en `services/whatsappOrderErrors.ts` (sin ciclo services <-> ui).
 */

const DEGRADED: WhatsAppOrderOutcome = { kind: 'degraded' };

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
