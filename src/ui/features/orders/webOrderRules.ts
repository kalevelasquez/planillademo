/**
 * Reglas de UI para pedidos de la tienda web (D2.6).
 * Un pedido web `Pending` NO se edita, duplica, reenvia, elimina ni cancela desde el panel:
 * solo se Aprueba o se Rechaza (con motivo). El servidor lo hace cumplir (WA005); esto evita
 * ofrecer acciones que fallarian.
 */
export const isWebPending = (order: { origin?: string | null; status?: string | null } | null | undefined): boolean =>
    order?.origin === 'web' && order?.status === 'Pending';

/** Pedido enviado por el flujo "Pedir por WhatsApp" de la tienda (E4.2). */
export const isWhatsAppOrder = (order: { channel?: string | null } | null | undefined): boolean =>
    order?.channel === 'whatsapp';

/** Cliente creado como invitado por WhatsApp (sin cuenta): hay que confirmar con el por chat antes de aprobar (E4.2). */
export const isGuestWhatsAppCustomer = (customer: { source?: string | null } | null | undefined): boolean =>
    customer?.source === 'whatsapp';
