import React from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { RecentOrderRow } from '../../../../services/orderService';
import { svShift } from '../../../../utils/svTime';
import { StatusBadge } from '../../../components/StatusBadge';
import { formatMoney } from '../../../../utils/numberFormat';
import { HomeBlock } from './HomeBlock';
import { HOME_LINKS, orderDetailLink } from './homeLinks';
import type { HomeQueryResult } from './useHomeQuery';

interface RecentOrdersProps {
    state: HomeQueryResult<RecentOrderRow[]>;
    className?: string;
}

/** Fecha corta del dia SV del pedido ("14 dic" / "Dec 14"), no la del navegador. */
const shortSvDate = (iso: string, lang: string): string =>
    new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(svShift(new Date(iso)));

/** "Ultimos pedidos": los 5 mas recientes (sin Draft, con Cancelled); cada fila abre el detalle del pedido. */
export const RecentOrders: React.FC<RecentOrdersProps> = ({ state, className }) => {
    const { t, i18n } = useTranslation();
    const lang = i18n.language;
    const orders = state.data;
    const status = orders ? 'ready' : state.error ? 'error' : 'loading';

    return (
        <HomeBlock title={t('home.recent.title')} status={status} onRetry={state.retry} skeletonClassName="h-64" staleError={Boolean(orders && state.error)} className={className}
            actions={orders && (
                <Link to={HOME_LINKS.verPedidos} className="text-sm font-semibold text-primary hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/30">
                    {t('home.recent.viewAll')}
                </Link>
            )}
        >
            {orders && orders.length === 0 && (
                <p className="rounded-lg border border-dashed border-border bg-surface-paper p-4 text-sm text-text-secondary">{t('home.recent.empty')}</p>
            )}
            {orders && orders.length > 0 && (
                <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-surface-paper">
                    {orders.map(order => (
                        <li key={order.id} data-testid="recent-order-row">
                            <Link to={orderDetailLink(order.id)} className="flex items-center gap-3 p-3 transition-colors hover:bg-surface focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/30">
                                <div className="flex min-w-0 flex-1 flex-col">
                                    <span className="truncate text-sm font-semibold text-heading">{order.customer_name ?? '—'}</span>
                                    <span className="text-xs text-text-secondary">
                                        <span className="font-mono">{order.order_number}</span>
                                        <span aria-hidden="true"> · </span>
                                        <span>{shortSvDate(order.created_at, lang)}</span>
                                    </span>
                                </div>
                                <StatusBadge status={order.status} />
                                <span className="w-20 shrink-0 text-right text-sm font-bold text-heading">{formatMoney(order.total_amount, lang)}</span>
                            </Link>
                        </li>
                    ))}
                </ul>
            )}
        </HomeBlock>
    );
};
