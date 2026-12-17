/**
 * supabase/functions/_shared/whatsappNoticeMatrix.ts
 * Espejo TS de la matriz SQL `whatsapp_utility_notice_allowed(level, event_type, payload)` (design D13), usado por
 * el sender como defensa en profundidad al enviar:
 *   opted_in -> todo; opted_out -> nada;
 *   cualquier otro nivel (minimal, NULL = sin fila, desconocido) -> solo avisos de pedido In Preparation y Cancelled.
 * Un nivel desconocido NUNCA da mas permisos que minimal; filas legadas sin `order_status` fallan seguro.
 */

export const MINIMAL_ORDER_STATUSES: readonly string[] = ['In Preparation', 'Cancelled'];

export function noticeAllowed(level: string | null | undefined, eventType: string | null | undefined, payload: unknown): boolean {
    if (level === 'opted_in') return true;
    if (level === 'opted_out') return false;
    if (eventType !== 'order_status') return false;
    if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return false;
    const status = (payload as { order_status?: unknown }).order_status;
    return typeof status === 'string' && MINIMAL_ORDER_STATUSES.includes(status);
}
