import React from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { Checkbox } from '../../../components/Checkbox';
import { OrderExpandedRow } from './OrderExpandedRow';
import {
    AvailabilityCell, ChannelBadge, OrderRowMenu, PaymentText, SellerText, WaitingCell, type OrdersTableProps,
} from './ordersTableParts';
import { getDeliveryAddress, isSelectableOrder, TD_CLASS, TH_CLASS } from './ordersTableHelpers';

export type { OrdersTableProps } from './ordersTableParts';

/** Tabla del tab "Por aprobar": mas antiguo primero, con espera, disponibilidad y pago. */
export const PendingOrdersTable: React.FC<OrdersTableProps> = ({
    orders, now, canApprove, canCancel, canDispatch, canDispatchEdit, selectedIds, onToggleSelect, onToggleAll,
    expandedId, onToggleExpand, onAction,
}) => {
    const { t } = useTranslation();
    const selectable = orders.filter(o => isSelectableOrder(o, canApprove));
    const selectedCount = selectable.filter(o => selectedIds.has(o.id)).length;
    const allSelected = selectable.length > 0 && selectedCount === selectable.length;
    const colSpan = canApprove ? 10 : 9;

    return (
        <div className="overflow-x-auto rounded-lg border border-border bg-white">
            <table className="w-full min-w-[60rem] border-collapse">
                <thead className="border-b border-border bg-surface">
                    <tr>
                        {canApprove && (
                            <th scope="col" className="w-10 px-3 py-2.5">
                                <Checkbox
                                    checked={allSelected}
                                    indeterminate={selectedCount > 0 && !allSelected}
                                    disabled={selectable.length === 0}
                                    onChange={() => onToggleAll(!allSelected)}
                                    aria-label={t('orders.list.bulk.selectAll')}
                                />
                            </th>
                        )}
                        <th scope="col" className={TH_CLASS}>{t('orders.list.columns.order')}</th>
                        <th scope="col" className={TH_CLASS}>{t('orders.list.columns.customer')}</th>
                        <th scope="col" className={TH_CLASS}>{t('orders.list.columns.channel')}</th>
                        <th scope="col" className={TH_CLASS}>{t('orders.list.columns.seller')}</th>
                        <th scope="col" className={TH_CLASS}>{t('orders.list.columns.waiting')}</th>
                        <th scope="col" className={TH_CLASS}>{t('orders.list.columns.availability')}</th>
                        <th scope="col" className={TH_CLASS}>{t('orders.list.columns.payment')}</th>
                        <th scope="col" className={TH_CLASS}>{t('orders.list.columns.delivery')}</th>
                        <th scope="col" className={`${TH_CLASS} w-12`}>
                            <span className="sr-only">{t('orders.list.columns.actions')}</span>
                        </th>
                    </tr>
                </thead>
                <tbody className="divide-y divide-border">
                    {orders.map(order => {
                        const expanded = expandedId === order.id;
                        const address = getDeliveryAddress(order);
                        return (
                            <React.Fragment key={order.id}>
                                <tr className={expanded ? 'bg-surface-paper' : 'hover:bg-surface-paper'}>
                                    {canApprove && (
                                        <td className={TD_CLASS}>
                                            {isSelectableOrder(order, canApprove) && (
                                                <Checkbox
                                                    checked={selectedIds.has(order.id)}
                                                    onChange={() => onToggleSelect(order.id)}
                                                    aria-label={t('orders.list.bulk.selectRow', { number: order.order_number })}
                                                />
                                            )}
                                        </td>
                                    )}
                                    <td className={TD_CLASS}>
                                        <button
                                            type="button"
                                            aria-expanded={expanded}
                                            aria-label={t(expanded ? 'orders.list.row.collapse' : 'orders.list.row.expand', { number: order.order_number })}
                                            onClick={() => onToggleExpand(order.id)}
                                            className="inline-flex items-center gap-1 rounded text-heading hover:text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
                                        >
                                            {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                                            <span className="font-semibold">{order.order_number}</span>
                                        </button>
                                    </td>
                                    <td className={`${TD_CLASS} font-medium text-heading`}>{order.customers?.business_name ?? '—'}</td>
                                    <td className={TD_CLASS}><ChannelBadge order={order} /></td>
                                    <td className={TD_CLASS}><SellerText order={order} /></td>
                                    <td className={TD_CLASS}><WaitingCell createdAt={order.created_at} now={now} /></td>
                                    <td className={TD_CLASS}><AvailabilityCell order={order} /></td>
                                    <td className={TD_CLASS}><PaymentText order={order} /></td>
                                    <td className={`${TD_CLASS} max-w-[14rem] truncate text-text-secondary`}>{address || '—'}</td>
                                    <td className={`${TD_CLASS} text-right`}>
                                        <OrderRowMenu order={order} canApprove={canApprove} canCancel={canCancel} canDispatch={canDispatch} canDispatchEdit={canDispatchEdit} onAction={onAction} />
                                    </td>
                                </tr>
                                {expanded && (
                                    <tr>
                                        <td colSpan={colSpan} className="border-t border-border p-0">
                                            <OrderExpandedRow order={order} />
                                        </td>
                                    </tr>
                                )}
                            </React.Fragment>
                        );
                    })}
                </tbody>
            </table>
        </div>
    );
};
