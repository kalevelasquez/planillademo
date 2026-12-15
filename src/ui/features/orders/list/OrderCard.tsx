import React from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { OrderDTO } from '../../../../services/orderService';
import { Checkbox } from '../../../components/Checkbox';
import { StatusBadge } from '../../../components/StatusBadge';
import { OrderExpandedRow } from './OrderExpandedRow';
import type { RowActionId } from './orderRowActions';
import { AvailabilityCell, ChannelBadge, OrderRowMenu, SellerText, WaitingCell } from './ordersTableParts';
import { fmtDate, fmtMoney, isSelectableOrder } from './ordersTableHelpers';

export interface OrderCardProps {
    order: OrderDTO;
    now: Date;
    variant: 'pending' | 'all';
    canApprove: boolean;
    canCancel: boolean;
    canDispatch: boolean;
    canDispatchEdit: boolean;
    selected: boolean;
    expanded: boolean;
    onToggleSelect: (id: string) => void;
    onToggleExpand: (id: string) => void;
    onAction: (action: RowActionId, order: OrderDTO) => void;
}

/** Tarjeta movil: expansion inline y menu de acciones como bottom sheet. */
export const OrderCard: React.FC<OrderCardProps> = ({
    order, now, variant, canApprove, canCancel, canDispatch, canDispatchEdit, selected, expanded, onToggleSelect, onToggleExpand, onAction,
}) => {
    const { t } = useTranslation();
    // Los items solo se cargan en Por aprobar: fuera de ahi no hay nada que expandir.
    const expandable = variant === 'pending';
    return (
        <article className="overflow-hidden rounded-lg border border-border bg-white">
            <div className="flex items-start gap-3 p-3">
                {isSelectableOrder(order, canApprove) && (
                    <Checkbox
                        checked={selected}
                        onChange={() => onToggleSelect(order.id)}
                        aria-label={t('orders.list.bulk.selectRow', { number: order.order_number })}
                        className="mt-1"
                    />
                )}
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                    <div className="flex items-center justify-between gap-2">
                        {expandable ? (
                            <button
                                type="button"
                                aria-expanded={expanded}
                                aria-label={t(expanded ? 'orders.list.row.collapse' : 'orders.list.row.expand', { number: order.order_number })}
                                onClick={() => onToggleExpand(order.id)}
                                className="inline-flex items-center gap-1 text-heading focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
                            >
                                {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                                <span className="font-semibold">{order.order_number}</span>
                            </button>
                        ) : (
                            <span className="font-semibold text-heading">{order.order_number}</span>
                        )}
                        <OrderRowMenu
                            order={order} canApprove={canApprove} canCancel={canCancel} canDispatch={canDispatch} canDispatchEdit={canDispatchEdit}
                            onAction={onAction} presentation="sheet"
                        />
                    </div>
                    <p className="truncate text-sm font-medium text-heading">{order.customers?.business_name ?? '—'}</p>
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                        <ChannelBadge order={order} />
                        <SellerText order={order} />
                    </div>
                    {variant === 'pending' ? (
                        <div className="flex flex-wrap items-center gap-2 text-sm">
                            <WaitingCell createdAt={order.created_at} now={now} />
                            <AvailabilityCell order={order} />
                        </div>
                    ) : (
                        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                            <StatusBadge status={order.status} />
                            <span className="font-semibold text-heading">{fmtMoney(order.total_amount)}</span>
                            <span className="text-text-secondary">{fmtDate(order.created_at)}</span>
                        </div>
                    )}
                </div>
            </div>
            {expandable && expanded && (
                <div className="border-t border-border">
                    <OrderExpandedRow order={order} />
                </div>
            )}
        </article>
    );
};
