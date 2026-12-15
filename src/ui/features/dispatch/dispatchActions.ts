import { ORDER_STATUS } from '../../../config/constants';
import type { RowActionIcon } from '../orders/list/orderRowActions';

export type DispatchActionId = 'startPreparation' | 'confirmDelivery' | 'viewDetail' | 'viewPdf' | 'cancel';

/** Misma forma que `RowAction` (R2a) pero con los verbos del dominio de despacho. */
export interface DispatchAction {
    id: DispatchActionId;
    labelKey: string;
    icon: RowActionIcon;
    tone: 'default' | 'primary' | 'destructive';
    /** Divisor antes del item (la accion destructiva va al final). */
    separatorBefore?: boolean;
}

export interface DispatchActionContext {
    /** `despacho.can_view`: puede empezar a preparar / confirmar entrega. */
    canDispatch: boolean;
    /** admin | supervisor (multi-rol). */
    canCancel: boolean;
}

const ACTIONS: Record<DispatchActionId, Omit<DispatchAction, 'id'>> = {
    startPreparation: { labelKey: 'dispatch.actions.startPreparation', icon: 'truck', tone: 'primary' },
    confirmDelivery: { labelKey: 'dispatch.actions.confirmDelivery', icon: 'check', tone: 'primary' },
    viewDetail: { labelKey: 'dispatch.actions.viewDetail', icon: 'eye', tone: 'default' },
    viewPdf: { labelKey: 'dispatch.actions.viewPdf', icon: 'file', tone: 'default' },
    cancel: { labelKey: 'dispatch.actions.cancel', icon: 'ban', tone: 'destructive' },
};

const make = (id: DispatchActionId): DispatchAction => ({ id, ...ACTIONS[id] });

/** Unica fuente del menu de la tarjeta y del panel: siguiente paso primero, destructiva al final. */
export const getDispatchActions = (order: { status: string }, ctx: DispatchActionContext): DispatchAction[] => {
    const primary: DispatchAction[] = [];
    const destructive: DispatchAction[] = [];

    switch (order.status) {
        case ORDER_STATUS.APPROVED:
            if (ctx.canDispatch) primary.push(make('startPreparation'));
            primary.push(make('viewDetail'), make('viewPdf'));
            if (ctx.canCancel) destructive.push(make('cancel'));
            break;
        case ORDER_STATUS.IN_PREPARATION:
            if (ctx.canDispatch) primary.push(make('confirmDelivery'));
            primary.push(make('viewDetail'), make('viewPdf'));
            if (ctx.canCancel) destructive.push(make('cancel'));
            break;
        case ORDER_STATUS.DELIVERED:
            primary.push(make('viewDetail'), make('viewPdf'));
            break;
        default:
            primary.push(make('viewPdf'));
    }

    return [
        ...primary,
        ...destructive.map((a, i) => (i === 0 ? { ...a, separatorBefore: true } : a)),
    ];
};

/** Boton primario del footer del panel: la primera accion `primary`, o null (p. ej. Entregado). */
export const getPanelPrimaryAction = (actions: DispatchAction[]): DispatchAction | null =>
    actions.find(a => a.tone === 'primary') ?? null;

/** Menu "..." del panel: el resto sin la primaria y sin "Ver detalle" (el panel YA es el detalle). */
export const getPanelMenuActions = (actions: DispatchAction[]): DispatchAction[] => {
    const primary = getPanelPrimaryAction(actions);
    return actions
        .filter(a => a.id !== primary?.id && a.id !== 'viewDetail')
        // Un divisor antes del primer item no tiene sentido.
        .map((a, i) => (i === 0 && a.separatorBefore ? { ...a, separatorBefore: undefined } : a));
};
