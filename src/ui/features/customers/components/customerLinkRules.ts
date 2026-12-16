import type { Customer } from '../../../../services/customerService';

/**
 * Quien ve las acciones Vincular / Desvincular (el servidor valida igual): solo admin y supervisor, y no para
 * invitados de WhatsApp ni fichas creadas por la propia cuenta de tienda (auth_user_id sin linked_at).
 */
export const canManageCustomerLink = (
    customer: Pick<Customer, 'source' | 'auth_user_id' | 'linked_at'>,
    perms: { isAdmin: boolean; isSupervisor: boolean },
): boolean => {
    if (!(perms.isAdmin || perms.isSupervisor)) return false;
    if (customer.source === 'whatsapp') return false;
    if (!customer.linked_at && customer.auth_user_id) return false;
    return true;
};
