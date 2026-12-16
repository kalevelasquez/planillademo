import React from 'react';
import { useTranslation } from 'react-i18next';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { SalesTrendPoint } from '../../../../services/reportService';
import { formatMoney } from '../../../../utils/numberFormat';
import { chartDayLabel, chartTicks } from './chartLabels';
import type { SalesPeriod } from './useSalesPanel';

export interface SalesChartProps {
    points: SalesTrendPoint[];
    days: SalesPeriod;
    /** Etiquetas del periodo ya traducidas (leyenda): "Esta semana" / "Semana anterior". */
    currentLabel: string;
    previousLabel: string;
}

const CURRENT_STROKE = 'var(--color-primary)';
const PREVIOUS_STROKE = 'var(--color-text-tertiary)';
const PREVIOUS_DASH = '6 4';
const AXIS_TICK = { fontSize: 11, fill: 'var(--color-text-tertiary)' };

/**
 * Grafico del panel de Ventas (recharts, cargado de forma diferida por `SalesChart`): periodo actual en linea
 * solida y periodo anterior punteado, alineados por dia. Sin relleno; Y en dolares.
 */
const SalesChartImpl: React.FC<SalesChartProps> = ({ points, days, currentLabel, previousLabel }) => {
    const { t, i18n } = useTranslation();
    const lang = i18n.language;

    if (points.length === 0) {
        return (
            <div className="flex h-72 items-center justify-center rounded-lg border border-dashed border-border text-sm text-text-secondary">
                {t('home.sales.chart.empty')}
            </div>
        );
    }

    const compact = new Intl.NumberFormat(lang, { notation: 'compact', maximumFractionDigits: 1 });
    const ticks = chartTicks(points.map(p => p.fullDate), days);
    const todayDate = points[points.length - 1].fullDate;

    return (
        <div className="flex flex-col gap-3">
            <div className="h-72 w-full" role="img" aria-label={t('home.sales.chart.aria')}>
                <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                    <LineChart data={points} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-border)" />
                        <XAxis
                            dataKey="fullDate"
                            axisLine={false}
                            tickLine={false}
                            tick={AXIS_TICK}
                            ticks={ticks}
                            interval={0}
                            tickFormatter={(value: string) => (value === todayDate ? t('home.sales.chart.today') : chartDayLabel(value, lang))}
                        />
                        <YAxis axisLine={false} tickLine={false} tick={AXIS_TICK} tickFormatter={(v: number) => `$${compact.format(v)}`} />
                        <Tooltip
                            formatter={value => formatMoney(Number(value), lang)}
                            labelFormatter={label => chartDayLabel(String(label), lang)}
                        />
                        <Line type="monotone" dataKey="previous" name={previousLabel} stroke={PREVIOUS_STROKE} strokeWidth={2} strokeDasharray={PREVIOUS_DASH} dot={false} />
                        <Line type="monotone" dataKey="current" name={currentLabel} stroke={CURRENT_STROKE} strokeWidth={2.5} dot={false} />
                    </LineChart>
                </ResponsiveContainer>
            </div>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-text-secondary">
                <span className="inline-flex items-center gap-2">
                    <span aria-hidden="true" className="inline-block h-0.5 w-5 bg-primary" />
                    {currentLabel}
                </span>
                <span className="inline-flex items-center gap-2">
                    <span aria-hidden="true" className="inline-block w-5 border-t-2 border-dashed border-text-tertiary" />
                    {previousLabel}
                </span>
                <span className="sm:ml-auto">{t('home.sales.chart.usd')}</span>
            </div>
        </div>
    );
};

export default SalesChartImpl;
