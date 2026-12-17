import { ORDER_STATUS } from '../../../../config/constants';
import type { OrderDTO } from '../../../../services/orderService';

export const fmtMoney = (v: number | null | undefined) => `$${Number(v ?? 0).toFixed(2)}`;

export const fmtDate = (iso: string) => {
    const d = new Date(iso);
    return isNaN(d.getTime()) ? '—' : d.toLocaleDateString('es-SV', { year: 'numeric', month: 'short', day: 'numeric' });
};

const ASSIGNABLE_STATUSES: readonly string[] = [ORDER_STATUS.PENDING, ORDER_STATUS.APPROVED, ORDER_STATUS.IN_PREPARATION];

/** Pedidos a los que se les puede asignar vendedor (R2b): Pending (web o legacy), Approved, In Preparation. */
export const isAssignableOrder = (order: OrderDTO): boolean => ASSIGNABLE_STATUSES.includes(order.status);

/** Seleccionable solo con permiso de aprobar y en estado asignable (R2b; antes solo web Pending). */
export const isSelectableOrder = (order: OrderDTO, canApprove: boolean): boolean =>
    canApprove && isAssignableOrder(order);

/** Direccion efectiva: la propia del pedido (bot de WhatsApp) si existe; si no, la del cliente + municipio/depto. */
export const getDeliveryAddress = (order: OrderDTO): string => {
    const own = order.delivery_address?.trim();
    if (own) return own;
    const c = order.customers;
    return [c?.address, c?.municipality, c?.department].filter(Boolean).join(', ');
};

export const TH_CLASS = 'px-3 py-2.5 text-left text-[11px] font-semibold uppercase tracking-wide text-text-secondary';
export const TD_CLASS = 'px-3 py-3 align-middle text-sm';
