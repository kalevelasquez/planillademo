import { ORDER_STATUS } from '../../../../config/constants';

export type RowActionId =
    | 'approve' | 'reject' | 'viewDetail' | 'contactWhatsApp' | 'finalize' | 'duplicate' | 'delete'
    | 'startPreparation' | 'sendWhatsApp' | 'viewPdf' | 'viewDispatch' | 'cancel' | 'assignSeller';

export type RowActionIcon =
    | 'check' | 'x' | 'eye' | 'message' | 'edit' | 'copy' | 'trash' | 'truck' | 'file' | 'send' | 'ban' | 'user';

export interface RowAction {
    id: RowActionId;
    labelKey: string;
    icon: RowActionIcon;
    tone: 'default' | 'primary' | 'destructive';
    disabledReasonKey?: string;
    /** Divisor antes del item (acciones destructivas van al final). */
    separatorBefore?: boolean;
}

export interface RowActionContext {
    canApprove: boolean;
    /** admin | supervisor (multi-rol). */
    canCancel: boolean;
    /** `despacho.can_view`: gate de `viewDispatch` (solo lectura). */
    canDispatch: boolean;
    /** `despacho.can_edit`: gate de `startPreparation` (el servidor tambien lo exige en R3b). */
    canDispatchEdit: boolean;
}

export interface RowActionOrder {
    status: string;
    origin?: string | null;
}

const LEGACY_PENDING_REASON = 'orders.list.legacyPendingReason';

const ACTIONS: Record<RowActionId, Omit<RowAction, 'id'>> = {
    approve: { labelKey: 'orders.list.actions.approve', icon: 'check', tone: 'primary' },
    reject: { labelKey: 'orders.list.actions.reject', icon: 'x', tone: 'destructive' },
    viewDetail: { labelKey: 'orders.list.actions.viewDetail', icon: 'eye', tone: 'default' },
    contactWhatsApp: { labelKey: 'orders.list.actions.contactWhatsApp', icon: 'message', tone: 'default' },
    finalize: { labelKey: 'orders.list.actions.finalize', icon: 'edit', tone: 'primary' },
    duplicate: { labelKey: 'orders.list.actions.duplicate', icon: 'copy', tone: 'default' },
    delete: { labelKey: 'orders.list.actions.delete', icon: 'trash', tone: 'destructive' },
    startPreparation: { labelKey: 'orders.list.actions.startPreparation', icon: 'truck', tone: 'primary' },
    sendWhatsApp: { labelKey: 'orders.list.actions.sendWhatsApp', icon: 'send', tone: 'default' },
    viewPdf: { labelKey: 'orders.list.actions.viewPdf', icon: 'file', tone: 'default' },
    viewDispatch: { labelKey: 'orders.list.actions.viewDispatch', icon: 'truck', tone: 'primary' },
    cancel: { labelKey: 'orders.list.actions.cancel', icon: 'ban', tone: 'destructive' },
    assignSeller: { labelKey: 'orders.list.actions.assignSeller', icon: 'user', tone: 'default' },
};

const make = (id: RowActionId, extra?: Partial<RowAction>): RowAction => ({ id, ...ACTIONS[id], ...extra });

/**
 * Unica fuente de reglas del menu por fila (tabla, tarjeta y sheet): siguiente paso primero,
 * destructiva al final tras un separador. `assignSeller` (R2b): Pending/Approved/In Preparation, solo con canApprove.
 */
export const getOrderRowActions = (order: RowActionOrder, ctx: RowActionContext): RowAction[] => {
    const primary: RowAction[] = [];
    const destructive: RowAction[] = [];

    switch (order.status) {
        case ORDER_STATUS.PENDING: {
            if (order.origin === 'web') {
                if (ctx.canApprove) primary.push(make('approve'), make('assignSeller'));
                primary.push(make('viewDetail'), make('contactWhatsApp'));
                if (ctx.canApprove) destructive.push(make('reject'));
            } else {
                if (ctx.canApprove) {
                    primary.push(make('approve', { disabledReasonKey: LEGACY_PENDING_REASON }), make('assignSeller'));
                }
                primary.push(make('viewDetail'));
                if (ctx.canCancel) destructive.push(make('cancel'));
            }
            break;
        }
        case ORDER_STATUS.DRAFT:
            primary.push(make('finalize'), make('viewDetail'), make('duplicate'));
            destructive.push(make('delete'));
            break;
        case ORDER_STATUS.APPROVED:
            if (ctx.canDispatchEdit) primary.push(make('startPreparation'));
            if (ctx.canApprove) primary.push(make('assignSeller'));
            primary.push(make('sendWhatsApp'), make('viewPdf'), make('duplicate'));
            if (ctx.canCancel) destructive.push(make('cancel'));
            break;
        case ORDER_STATUS.IN_PREPARATION:
            if (ctx.canDispatch) primary.push(make('viewDispatch'));
            if (ctx.canApprove) primary.push(make('assignSeller'));
            primary.push(make('viewPdf'), make('sendWhatsApp'));
            if (ctx.canCancel) destructive.push(make('cancel'));
            break;
        case ORDER_STATUS.DELIVERED:
            primary.push(make('viewPdf'), make('sendWhatsApp'), make('duplicate'));
            break;
        case ORDER_STATUS.CANCELLED:
            primary.push(make('viewPdf'), make('duplicate'));
            break;
        default:
            primary.push(make('viewDetail'));
    }

    return [
        ...primary,
        ...destructive.map((a, i) => (i === 0 ? { ...a, separatorBefore: true } : a)),
    ];
};
