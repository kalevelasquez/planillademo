import { ORDER_STATUS } from '../../../../config/constants';
import type { OrderDTO } from '../../../../services/orderService';

export const fmtMoney = (v: number | null | undefined) => `$${Number(v ?? 0).toFixed(2)}`;

export const fmtDate = (iso: string) => {
    const d = new Date(iso);
    return isNaN(d.getTime()) ? '—' : d.toLocaleDateString('es-SV', { year: 'numeric', month: 'short', day: 'numeric' });
};

/** Solo pedidos web en Pending, y solo con permiso de aprobar (decision de producto R2a). */
export const isSelectableOrder = (order: OrderDTO, canApprove: boolean): boolean =>
    canApprove && order.status === ORDER_STATUS.PENDING && order.origin === 'web';

export const getDeliveryAddress = (order: OrderDTO): string => {
    const c = order.customers;
    return [c?.address, c?.municipality, c?.department].filter(Boolean).join(', ');
};

export const TH_CLASS = 'px-3 py-2.5 text-left text-[11px] font-semibold uppercase tracking-wide text-text-secondary';
export const TD_CLASS = 'px-3 py-3 align-middle text-sm';
