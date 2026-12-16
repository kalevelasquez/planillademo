import React from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { StatCard, type StatCardHintTone } from '../../../components/StatCard';
import { Tabs } from '../../../components/Tabs';
import { formatInt, formatMoney } from '../../../../utils/numberFormat';
import { HomeBlock } from './HomeBlock';
import { SalesChart } from './SalesChart';
import { SALES_PERIODS, type SalesPanelData, type SalesPeriod } from './useSalesPanel';
import type { PeriodDelta } from './periodSummary';
import type { HomeQueryResult } from './useHomeQuery';

interface SalesPanelProps {
    /** Periodo SELECCIONADO. Los datos pueden ser aun de otro periodo (ver D6). */
    days: SalesPeriod;
    onDaysChange: (days: SalesPeriod) => void;
    state: HomeQueryResult<SalesPanelData>;
    className?: string;
}

const deltaHint = (delta: PeriodDelta, days: SalesPeriod, lang: string, t: TFunction): { text: string; tone: StatCardHintTone } => {
    if (delta.kind === 'no-previous') return { text: t(`home.sales.period.${days}.noPrevious`), tone: 'neutral' };
    if (delta.kind === 'no-sales') return { text: t('home.sales.noSales'), tone: 'neutral' };
    const { value } = delta;
    const sign = value > 0 ? '+' : value < 0 ? '-' : '';
    const pct = `${sign}${new Intl.NumberFormat(lang, { maximumFractionDigits: 1 }).format(Math.abs(value))}%`;
    return { text: t(`home.sales.period.${days}.delta`, { pct }), tone: value < 0 ? 'negative' : value > 0 ? 'positive' : 'neutral' };
};

/**
 * Panel "Ventas": selector Semana | Mes | 90 dias y cuatro StatCards que lo siguen, mas el grafico. Los valores
 * solo se muestran si los datos cargados son del periodo seleccionado; mientras llega el nuevo, Skeleton (o error).
 */
export const SalesPanel: React.FC<SalesPanelProps> = ({ days, onDaysChange, state, className }) => {
    const { t, i18n } = useTranslation();
    const lang = i18n.language;
    const loaded = state.data?.days === days ? state.data : null;
    const status = loaded ? 'ready' : state.error ? 'error' : 'loading';

    const selector = (
        <Tabs
            ariaLabel={t('home.sales.title')}
            value={String(days)}
            onChange={key => onDaysChange(Number(key) as SalesPeriod)}
            items={SALES_PERIODS.map(d => ({ key: String(d), label: t(`home.sales.period.${d}.tab`) }))}
            className="border-b-0"
        />
    );

    const currentLabel = t(`home.sales.period.${days}.current`);
    const previousLabel = t(`home.sales.period.${days}.previous`);
    const delta = loaded ? deltaHint(loaded.summary.delta, days, lang, t) : null;

    return (
        <HomeBlock title={t('home.sales.title')} status={status} onRetry={state.retry} skeletonClassName="h-96" staleError={Boolean(loaded && state.error)} actions={selector} className={className}>
            {loaded && delta && (
                <div className="flex flex-col gap-4">
                    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                        <StatCard
                            label={t('home.sales.today')}
                            value={formatMoney(loaded.today.total, lang)}
                            hint={t('home.sales.ordersCount', { count: loaded.today.orders })}
                        />
                        <StatCard
                            label={currentLabel}
                            value={formatMoney(loaded.summary.current, lang)}
                            hint={delta.text}
                            hintTone={delta.tone}
                        />
                        <StatCard
                            label={previousLabel}
                            value={formatMoney(loaded.summary.previous, lang)}
                            hint={t('home.sales.ordersCount', { count: loaded.previousOrders })}
                        />
                        <StatCard
                            label={t(`home.sales.period.${days}.orders`)}
                            value={formatInt(loaded.currentOrders, lang)}
                            hint={t('home.sales.ordersPrevious', { n: formatInt(loaded.previousOrders, lang) })}
                        />
                    </div>
                    <SalesChart points={loaded.points} days={days} currentLabel={currentLabel} previousLabel={previousLabel} />
                </div>
            )}
        </HomeBlock>
    );
};
