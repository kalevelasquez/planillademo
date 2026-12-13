import React from 'react';
import { useTranslation } from 'react-i18next';
import type { CustomerOrderStatus, MyOrder } from '../../../../services/storeService';
import { formatOrderDate, formatPrice } from '../utils/storeFormat';

const STATUS_STYLE: Record<CustomerOrderStatus, string> = {
    received: 'bg-success-light text-success-dark',
    in_preparation: 'bg-primary-light text-primary',
    delivered: 'bg-success-light text-success-dark',
    cancelled: 'bg-error-light text-error-dark',
    unknown: 'bg-surface-hover text-text-secondary',
};

interface OrderStatusListProps {
    orders: MyOrder[];
    /** Si se pasa, cada pedido con algun item con `productKey` muestra "Repetir pedido". */
    onReorder?: (order: MyOrder) => void;
    /** Id (o numero) del pedido que se esta repitiendo: bloquea todos los botones mientras tanto. */
    reorderingId?: string | null;
}

const orderRef = (o: MyOrder): string => o.id ?? o.orderNumber;

/** Lista de pedidos del cliente con estado traducido (un estado desconocido nunca muestra el valor crudo). */
export const OrderStatusList: React.FC<OrderStatusListProps> = ({ orders, onReorder, reorderingId = null }) => {
    const { t, i18n } = useTranslation();

    return (
        <ul className="m-0 flex list-none flex-col gap-md p-0">
            {orders.map((o) => {
                return (
                    <li key={o.id ?? o.orderNumber} data-order={o.orderNumber} className="flex flex-col gap-sm rounded-lg border border-border bg-surface p-md shadow-cards">
                        <div className="flex flex-wrap items-center justify-between gap-sm">
                            <p className="font-display text-lg font-bold">{t('store.orders.number', { number: o.orderNumber })}</p>
                            <div className="flex flex-wrap items-center gap-xs">
                                <span className={`rounded-full px-3 py-0.5 text-sm font-semibold ${STATUS_STYLE[o.customerStatus]}`}>
                                    {t(`store.orders.status.${o.customerStatus}`)}
                                </span>
                                {o.awaitingConfirmation && (
                                    <span className="rounded-full bg-warning-light px-3 py-0.5 text-sm font-semibold text-primary">
                                        {t('store.orders.awaitingConfirmation')}
                                    </span>
                                )}
                            </div>
                        </div>
                        <p className="text-sm text-text-secondary">{formatOrderDate(o.createdAt, i18n.language)}</p>
                        {o.customerStatus === 'cancelled' && o.rejectionReason && (
                            <p className="text-sm font-medium text-error-dark">{t('store.orders.rejectionReason', { reason: o.rejectionReason })}</p>
                        )}
                        {o.items.length > 0 && (
                            <ul className="m-0 list-none p-0 text-sm text-text-secondary">
                                {o.items.map((it, idx) => (
                                    <li key={`${it.name}-${it.caliber}-${it.quality}-${idx}`}>
                                        {`${it.quantity} × ${it.name}`}
                                        {it.caliber ? ` · ${t('store.catalog.caliber', { value: it.caliber })}` : ''}
                                        {it.quality ? ` · ${it.quality}` : ''}
                                    </li>
                                ))}
                            </ul>
                        )}
                        <div className="flex items-baseline justify-between gap-sm border-t border-border pt-sm">
                            <span className="text-sm text-text-secondary">{t('store.orders.total')}</span>
                            <span className="font-display text-lg font-bold text-primary">{formatPrice(o.total)}</span>
                        </div>
                        {onReorder && o.items.some((it) => it.productKey) && (
                            <button
                                type="button"
                                onClick={() => onReorder(o)}
                                disabled={reorderingId !== null}
                                className="inline-flex h-11 items-center justify-center self-start rounded-full border border-primary px-lg font-semibold text-primary hover:bg-primary-light disabled:cursor-not-allowed disabled:opacity-60"
                            >
                                {reorderingId === orderRef(o) ? t('store.orders.reorder.loading') : t('store.orders.reorder.button')}
                            </button>
                        )}
                    </li>
                );
            })}
        </ul>
    );
};
