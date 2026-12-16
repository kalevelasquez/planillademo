import React from 'react';
import { useTranslation } from 'react-i18next';
import { StatCard } from '../../../components/StatCard';
import { formatMoney } from '../../../../utils/numberFormat';
import type { CustomerKpis } from './customerKpis';
import { formatSvShortDate, weekdayName } from './profileFormat';

/** Tres KPIs del perfil (ACP-04..06). Todos neutrales: "sin comprar desde" nunca usa tono de alerta. */
export const ProfileKpis: React.FC<{ kpis: CustomerKpis }> = ({ kpis }) => {
    const { t, i18n } = useTranslation();
    const lang = i18n.language;

    const cadenceValue = kpis.cadence
        ? (kpis.cadence.days === 7
            ? t('customerProfile.cadence.everyWeek')
            : t('customerProfile.cadence.everyDays', { count: kpis.cadence.days }))
        : t('customerProfile.kpi.cadence.insufficient');
    const cadenceHint = kpis.cadence && kpis.cadence.weekday !== null
        ? t('customerProfile.cadence.onWeekday', { weekday: weekdayName(kpis.cadence.weekday, lang) })
        : undefined;

    const lastValue = kpis.lastSale
        ? (kpis.lastSale.daysAgo === 0
            ? t('customerProfile.kpi.lastSale.today')
            : t('customerProfile.kpi.lastSale.daysAgo', { count: kpis.lastSale.daysAgo }))
        : '—';
    const lastHint = kpis.lastSale
        ? t('customerProfile.kpi.lastSale.on', { date: formatSvShortDate(kpis.lastSale.iso, lang) })
        : undefined;

    return (
        <div className="flex flex-col gap-sm">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-md">
                <StatCard
                    label={t('customerProfile.kpi.total.label')}
                    value={formatMoney(kpis.totalAmount, lang)}
                    hint={kpis.saleCount > 0 ? t('customerProfile.kpi.total.hint', { count: kpis.saleCount }) : undefined}
                />
                <StatCard label={t('customerProfile.kpi.cadence.label')} value={cadenceValue} hint={cadenceHint} />
                <StatCard label={t('customerProfile.kpi.lastSale.label')} value={lastValue} hint={lastHint} />
            </div>
            {kpis.saleCount === 0 && (
                <p className="text-caption text-text-secondary">{t('customerProfile.kpi.noSales')}</p>
            )}
        </div>
    );
};
