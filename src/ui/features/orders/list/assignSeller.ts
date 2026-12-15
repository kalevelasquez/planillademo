import type { AssignResultItem } from '../../../../services/orderService';

/** Roles que pueden figurar como vendedor de un pedido (mismo criterio que `assign_order_seller`, WA006). */
const ASSIGNABLE_ROLES = ['admin', 'supervisor', 'vendedor'];

export const isAssignableSeller = (user: { is_active: boolean; role: string[] }): boolean =>
    user.is_active && Array.isArray(user.role) && user.role.some(r => ASSIGNABLE_ROLES.includes(r));

export interface AssignSummary {
    total: number;
    succeeded: number;
    failed: AssignResultItem[];
    allOk: boolean;
}

export const summarizeAssignResult = (items: AssignResultItem[]): AssignSummary => {
    const failed = items.filter(i => !i.ok);
    return { total: items.length, succeeded: items.length - failed.length, failed, allOk: failed.length === 0 };
};
