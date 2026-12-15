import React from 'react';
import { useTranslation } from 'react-i18next';
import { Checkbox } from '../../../components/Checkbox';
import { StatusBadge } from '../../../components/StatusBadge';
import { ChannelBadge, OrderRowMenu, SellerText, type OrdersTableProps } from './ordersTableParts';
import { fmtDate, fmtMoney, isSelectableOrder, TD_CLASS, TH_CLASS } from './ordersTableHelpers';

/** Tabla de Todos y de los tabs por estado: Estado, Total y Fecha (mas reciente primero). Sin expansion: los items solo se cargan en Por aprobar. */
export const AllOrdersTable: React.FC<OrdersTableProps> = ({
    orders, canApprove, canCancel, canDispatch, canDispatchEdit, selectedIds, onToggleSelect, onToggleAll,
    onAction,
}) => {
    const { t } = useTranslation();
    const selectable = orders.filter(o => isSelectableOrder(o, canApprove));
    const selectedCount = selectable.filter(o => selectedIds.has(o.id)).length;
    const allSelected = selectable.length > 0 && selectedCount === selectable.length;
    const showSelect = canApprove && selectable.length > 0;

    return (
        <div className="overflow-x-auto rounded-lg border border-border bg-white">
            <table className="w-full min-w-[52rem] border-collapse">
                <thead className="border-b border-border bg-surface">
                    <tr>
                        {showSelect && (
                            <th scope="col" className="w-10 px-3 py-2.5">
                                <Checkbox
                                    checked={allSelected}
                                    indeterminate={selectedCount > 0 && !allSelected}
                                    onChange={() => onToggleAll(!allSelected)}
                                    aria-label={t('orders.list.bulk.selectAll')}
                                />
                            </th>
                        )}
                        <th scope="col" className={TH_CLASS}>{t('orders.list.columns.order')}</th>
                        <th scope="col" className={TH_CLASS}>{t('orders.list.columns.customer')}</th>
                        <th scope="col" className={TH_CLASS}>{t('orders.list.columns.channel')}</th>
                        <th scope="col" className={TH_CLASS}>{t('orders.list.columns.seller')}</th>
                        <th scope="col" className={TH_CLASS}>{t('orders.list.columns.status')}</th>
                        <th scope="col" className={`${TH_CLASS} text-right`}>{t('orders.list.columns.total')}</th>
                        <th scope="col" className={TH_CLASS}>{t('orders.list.columns.date')}</th>
                        <th scope="col" className={`${TH_CLASS} w-12`}>
                            <span className="sr-only">{t('orders.list.columns.actions')}</span>
                        </th>
                    </tr>
                </thead>
                <tbody className="divide-y divide-border">
                    {orders.map(order => {
                                        return (
                            <React.Fragment key={order.id}>
                                <tr className="hover:bg-surface-paper">
                                    {showSelect && (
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
                                        <span className="font-semibold text-heading">{order.order_number}</span>
                                    </td>
                                    <td className={`${TD_CLASS} font-medium text-heading`}>{order.customers?.business_name ?? '—'}</td>
                                    <td className={TD_CLASS}><ChannelBadge order={order} /></td>
                                    <td className={TD_CLASS}><SellerText order={order} /></td>
                                    <td className={TD_CLASS}><StatusBadge status={order.status} /></td>
                                    <td className={`${TD_CLASS} text-right font-semibold text-heading`}>{fmtMoney(order.total_amount)}</td>
                                    <td className={`${TD_CLASS} text-text-secondary`}>{fmtDate(order.created_at)}</td>
                                    <td className={`${TD_CLASS} text-right`}>
                                        <OrderRowMenu order={order} canApprove={canApprove} canCancel={canCancel} canDispatch={canDispatch} canDispatchEdit={canDispatchEdit} onAction={onAction} />
                                    </td>
                                </tr>
                            </React.Fragment>
                        );
                    })}
                </tbody>
            </table>
        </div>
    );
};
