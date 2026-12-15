import React from 'react';
import { useTranslation } from 'react-i18next';
import { MessageCircle } from 'lucide-react';
import { isGuestWhatsAppCustomer } from '../webOrderRules';
import type { OrderDTO } from '../../../../services/orderService';
import { computeAvailability, type AvailabilityItem } from './orderAvailability';
import { getDeliveryAddress } from './ordersTableHelpers';

interface ExpandedItem extends AvailabilityItem {
    id: string;
    products?: {
        name?: string | null;
        caliber?: string | null;
        quality?: string | null;
        shipment_number?: string | null;
        available_quantity?: number | null;
        status?: string | null;
    } | null;
}

/** Detalle inline del pedido: items (con faltantes resaltados), notas y direccion de entrega. */
export const OrderExpandedRow: React.FC<{ order: OrderDTO }> = ({ order }) => {
    const { t } = useTranslation();
    const items = (order.order_items ?? []) as unknown as ExpandedItem[];
    const availability = computeAvailability(items);
    const shortIds = availability.kind === 'short' ? availability.shortProductIds : new Set<string>();
    const address = getDeliveryAddress(order);

    return (
        <div className="flex flex-col gap-3 bg-surface-paper px-4 py-3">
            {order.status === 'Pending' && isGuestWhatsAppCustomer(order.customers) && (
                <div role="note" className="flex items-start gap-2 rounded-md border border-success/30 bg-success/10 p-2 text-xs font-semibold text-success">
                    <MessageCircle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                    <p>{t('orders.web.confirmByWhatsApp')}</p>
                </div>
            )}
            {items.length > 0 && (
                <table className="w-full text-sm" aria-label={t('orders.list.items.title')}>
                    <thead>
                        <tr className="text-left text-[11px] font-semibold uppercase tracking-wide text-text-secondary">
                            <th scope="col" className="py-1 pr-3">{t('orders.list.items.product')}</th>
                            <th scope="col" className="py-1 pr-3">{t('orders.list.items.lot')}</th>
                            <th scope="col" className="py-1 text-right">{t('orders.list.items.quantity')}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {items.map(item => {
                            const short = shortIds.has(item.product_id);
                            const p = item.products;
                            return (
                                <tr
                                    key={item.id}
                                    data-short={short ? 'true' : undefined}
                                    className={short ? 'bg-status-alert-bg' : undefined}
                                >
                                    <td className="py-1.5 pr-3">
                                        <span className="font-medium text-heading">{p?.name ?? '—'}</span>
                                        <span className="ml-2 text-xs text-text-secondary">
                                            {[p?.caliber, p?.quality].filter(Boolean).join(' · ')}
                                        </span>
                                        {short && (
                                            <span className="ml-2 text-xs font-semibold text-status-alert-fg">
                                                {t('orders.list.items.short')}
                                            </span>
                                        )}
                                    </td>
                                    <td className="py-1.5 pr-3 text-text-secondary">{p?.shipment_number ?? '—'}</td>
                                    <td className="py-1.5 text-right font-semibold text-heading">{item.quantity}</td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            )}
            {order.notes && (
                <p className="text-sm text-heading">
                    <span className="font-semibold">{t('orders.list.items.notes')}: </span>
                    <span>{order.notes}</span>
                </p>
            )}
            {address && (
                <p className="text-sm text-heading">
                    <span className="font-semibold">{t('orders.list.items.address')}: </span>
                    <span>{address}</span>
                </p>
            )}
        </div>
    );
};
