/**
 * supabase/functions/_shared/whatsappWindow.ts
 * Ventana de servicio de 24 h de WhatsApp (design D12). Modulo puro: el reloj se inyecta.
 */

export type SendMode = 'free_text' | 'template_required';

const HOUR_MS = 3_600_000;
const WINDOW_MS = 24 * HOUR_MS;
const SAFETY_MARGIN_MS = 10 * 60_000;

/** Texto libre solo si `now < last + 24h - 10min`. Sin inbound valido -> plantilla. */
export function decideSendMode(lastInboundAt: Date | string | null, now: Date): SendMode {
    if (lastInboundAt === null || lastInboundAt === undefined) return 'template_required';
    const last = lastInboundAt instanceof Date ? lastInboundAt.getTime() : new Date(lastInboundAt).getTime();
    if (Number.isNaN(last)) return 'template_required';
    return now.getTime() < last + WINDOW_MS - SAFETY_MARGIN_MS ? 'free_text' : 'template_required';
}
