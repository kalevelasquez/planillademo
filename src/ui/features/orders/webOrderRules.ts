/**
 * Reglas de UI para pedidos de la tienda web (D2.6).
 * Un pedido web `Pending` NO se edita, duplica, reenvia, elimina ni cancela desde el panel:
 * solo se Aprueba o se Rechaza (con motivo). El servidor lo hace cumplir (WA005); esto evita
 * ofrecer acciones que fallarian.
 */
export const isWebPending = (order: { origin?: string | null; status?: string | null } | null | undefined): boolean =>
    order?.origin === 'web' && order?.status === 'Pending';
