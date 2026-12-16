import React from 'react';
import { useTranslation } from 'react-i18next';
import { Avatar } from '../../../components/Avatar';
import { formatMoney } from '../../../../utils/numberFormat';
import { HomeBlock } from './HomeBlock';
import { sellerBarPercents } from './sellerBars';
import type { HomeSellersData } from './useHomeSellers';
import type { HomeQueryResult } from './useHomeQuery';
import type { SalesPeriod } from './useSalesPanel';

interface SellersPanelProps {
    /** Periodo SELECCIONADO en Ventas. Los datos pueden ser aun de otro periodo. */
    days: SalesPeriod;
    state: HomeQueryResult<HomeSellersData>;
    className?: string;
}

/**
 * "Ventas por vendedor": una fila por vendedor (ya ordenada por la RPC) con avatar, pedidos, total en USD y una barra
 * proporcional al mayor. Solo muestra valores del periodo seleccionado; mientras llega el nuevo, Skeleton (o error).
 */
export const SellersPanel: React.FC<SellersPanelProps> = ({ days, state, className }) => {
    const { t, i18n } = useTranslation();
    const lang = i18n.language;
    const loaded = state.data?.days === days ? state.data : null;
    const status = loaded ? 'ready' : state.error ? 'error' : 'loading';
    const bars = loaded ? sellerBarPercents(loaded.rows) : [];

    return (
        <HomeBlock
            title={t('home.sellers.title')}
            subtitle={t('home.sellers.subtitle')}
            status={status}
            onRetry={state.retry}
            skeletonClassName="h-64"
            staleError={Boolean(loaded && state.error)}
            className={className}
        >
            {loaded && loaded.rows.length === 0 && (
                <p className="rounded-lg border border-dashed border-border bg-surface-paper p-4 text-sm text-text-secondary">{t('home.sellers.empty')}</p>
            )}
            {loaded && loaded.rows.length > 0 && (
                <ul aria-label={t('home.sellers.aria')} className="flex flex-col divide-y divide-border rounded-lg border border-border bg-surface-paper">
                    {loaded.rows.map((row, i) => (
                        <li key={row.seller_id} data-testid="seller-row" className="flex items-center gap-3 p-3">
                            <Avatar nombre={row.seller_name} size={36} />
                            <div className="flex min-w-0 flex-1 flex-col gap-1">
                                <div className="flex items-baseline justify-between gap-2">
                                    <span className="truncate text-sm font-semibold text-heading">{row.seller_name}</span>
                                    <span className="shrink-0 text-sm font-bold text-heading">{formatMoney(row.total_sales, lang)}</span>
                                </div>
                                <span className="text-xs text-text-secondary">{t('home.sellers.orders', { count: row.orders_count })}</span>
                                <div aria-hidden="true" className="h-1.5 w-full overflow-hidden rounded-full bg-surface">
                                    <div data-testid="seller-bar" className="h-full rounded-full bg-primary" style={{ width: `${bars[i]}%` }} />
                                </div>
                            </div>
                        </li>
                    ))}
                </ul>
            )}
        </HomeBlock>
    );
};
