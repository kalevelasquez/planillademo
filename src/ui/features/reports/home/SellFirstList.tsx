import React from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { OldestLotRow } from '../../../../services/productService';
import { ProductImage } from '../../store/components/ProductImage';
import { DaysChip } from '../../products/list/InventoryRowParts';
import { HomeBlock } from './HomeBlock';
import { HOME_LINKS } from './homeLinks';
import type { HomeQueryResult } from './useHomeQuery';

interface SellFirstListProps {
    state: HomeQueryResult<OldestLotRow[]>;
    /** Instante de referencia para los dias en bodega. */
    now: Date;
    className?: string;
}

/**
 * "Vender primero": hasta 4 lotes en vigor con stock, los de `entry_date` mas antigua. El chip de dias se resalta
 * desde `AGED_LOT_DAYS` (mismo criterio que el KPI de R4a); sin `entry_date` no hay chip.
 */
export const SellFirstList: React.FC<SellFirstListProps> = ({ state, now, className }) => {
    const { t } = useTranslation();
    const lots = state.data;
    const status = lots ? 'ready' : state.error ? 'error' : 'loading';

    return (
        <HomeBlock title={t('home.sellFirst.title')} status={status} onRetry={state.retry} skeletonClassName="h-72" staleError={Boolean(lots && state.error)} className={className}>
            {lots && lots.length === 0 && (
                <p className="rounded-lg border border-dashed border-border bg-surface-paper p-4 text-sm text-text-secondary">{t('home.sellFirst.empty')}</p>
            )}
            {lots && lots.length > 0 && (
                <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-surface-paper">
                    {lots.map(lot => (
                        <li key={lot.id} data-testid="sell-first-row" className="flex items-center gap-3 p-3">
                            <ProductImage src={lot.image_url} alt="" className="h-10 w-10 shrink-0 rounded-md" />
                            <div className="flex min-w-0 flex-1 flex-col">
                                <span className="truncate text-sm font-semibold text-heading" title={lot.name}>{lot.name}</span>
                                <span className="text-xs text-text-secondary">{t('home.sellFirst.boxes', { count: lot.available_quantity })}</span>
                            </div>
                            {lot.entry_date && <DaysChip entryDate={lot.entry_date} today={now} />}
                        </li>
                    ))}
                </ul>
            )}
            {lots && (
                <Link to={HOME_LINKS.venderPrimero} className="text-sm font-semibold text-primary hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/30">
                    {t('home.sellFirst.viewAll')}
                </Link>
            )}
        </HomeBlock>
    );
};
